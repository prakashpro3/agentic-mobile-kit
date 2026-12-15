// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync, spawn } = require('child_process');
const tmpDir = require('./tmp');

const KIT = path.join(__dirname, '../stacks/react-native/template/scripts/amk');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const commit = (dir, msg) => { git(dir, 'add', '-A'); git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', msg); };
const check = dir => {
  const r = spawnSync(process.execPath, ['scripts/amk/rn-check.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: '' } });
  return { out: r.stdout + r.stderr, status: r.status };
};

// an app on main with old mistakes in it, then a branch: files of its own, and the kit's scripts beside them
function app(pkg = { dependencies: { react: '19.2.3', 'react-native': '0.87.1' } }, files = {}) {
  const dir = tmpDir('amk-rn-check-');
  git(dir, 'init', '-q');
  git(dir, 'checkout', '-q', '-b', 'main');
  write(dir, 'package.json', JSON.stringify(pkg));
  write(dir, 'src/old.tsx', "import { InteractionManager, SafeAreaView } from 'react-native';\nconst w = Dimensions.get('window');\n");
  write(dir, 'src/list.tsx', "import {\n  SafeAreaView,\n  View,\n} from 'react-native';\n");
  for (const f of ['rn-check.js', 'baseline.js', 'specs.js']) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(KIT, f), 'utf8'));
  for (const [f, text] of Object.entries(files)) write(dir, f, text);
  commit(dir, 'app');
  git(dir, 'checkout', '-q', '-b', 'feature');
  return dir;
}

// a GitHub token's shape, made here so the kit's own repository holds none
const TOKEN = `gh${'p'}_${'a1B2'.repeat(9)}`;
// the local date n days ago, as amk-ok comments carry it
const day = n => new Date(Date.now() - n * 864e5 - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

test('rn-check: problems and warnings in the lines a branch changes, and nothing in code it left alone', () => {
  const dir = app();
  // a line added to an old file: only it counts. A name added to an old import over several lines doesn't bring up
  // the names already in it
  fs.appendFileSync(path.join(dir, 'src/old.tsx'), 'console.log(w);\n');
  fs.writeFileSync(path.join(dir, 'src/list.tsx'), fs.readFileSync(path.join(dir, 'src/list.tsx'), 'utf8').replace('  View,\n', '  View,\n  ScrollView,\n'));
  write(dir, 'src/screens/login.tsx', `import {
  View,
  SafeAreaView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import codegen from 'react-native/Libraries/Utilities/codegenNativeComponent';
// InteractionManager.runAfterInteractions(go) is only in this comment
export async function save(token: string) {
  await AsyncStorage.setItem('auth_token', token);
  await AsyncStorage.setItem('theme', 'dark');
}
const key = '${TOKEN}';
export function Login({ items }: { items: Item[] }) {
  useEffect(() => {
    const t = setTimeout(() => go(), 1000);
  }, []);
  try { go(); } catch (e) {}
  try { go(); } catch (e) { /* offline: the next sync retries */ }
  const w = Dimensions.get('window'); // amk-ok: read once for the splash, which never turns
  return (
    <SafeAreaView>
      <Pressable onPress={go}>
        <Text>Don't Allow: any change waits</Text>
        {/* InteractionManager, after JSX text with a quote in it, is still only a comment */}
      </Pressable>
      <Pressable onPress={go} accessibilityRole="button" accessibilityLabel="Save" />
      {items.map((it, index) => <Row key={index} />)}
      <StatusBar backgroundColor="red" />
    </SafeAreaView>
  );
}
`);
  const r = check(dir);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /^rn-check: 5 problems, 5 warnings in the lines changed since main$/m);
  const at = (line, re) => assert.match(r.out, new RegExp(`^ {2}${re.source.startsWith('!') ? '!' : '✗'} src/screens/login\\.tsx:${line} {2}${re.source.replace(/^!/, '')}`, 'm'));
  at(3, /SafeAreaView from 'react-native' is deprecated/); // in an import over several lines, at the name
  at(6, /'react-native\/Libraries\/Utilities\/codegenNativeComponent' is React Native's private code/);
  at(9, /a token or password saved to AsyncStorage/);
  at(12, /a GitHub token in code/);
  at(28, /StatusBar's backgroundColor was removed in React Native 0\.87/);
  at(15, /!a setTimeout in an effect with nothing clearing it/); // at the timer, not the effect
  at(17, /!an empty catch/);
  at(22, /!<Pressable> without accessibilityLabel and accessibilityRole/);
  at(27, /!a list key from the index/);
  assert.match(r.out, /^ {2}! src\/old\.tsx:3 {2}console\.log left in/m);
  assert.match(r.out, /✗ src\/screens\/login\.tsx:3 [^\n]*\n {2}✗ src\/screens\/login\.tsx:6 [^\n]*\n {2}✗ src\/screens\/login\.tsx:9 /, 'by file and line');
  assert.doesNotMatch(r.out, /[✗!] src\/screens\/login\.tsx:(7|10|18|19|23|24|26) /, 'a comment, the theme, an explained catch, an amk-ok line, JSX text, a labelled button');
  assert.doesNotMatch(r.out, /[✗!] src\/(old\.tsx:[12]|list\.tsx:\d+) /, 'the old code stays out');
  assert.ok(!r.out.includes(TOKEN), 'the secret itself is never printed');
  assert.match(r.out, /^ {2}kept with amk-ok: src\/screens\/login\.tsx:19: read once for the splash, which never turns \(\d{4}-\d{2}-\d{2}\)$/m);
  assert.match(r.out, /^ {2}! the app has no error boundary/m);
  assert.match(r.out, /Ask the user, for each one: fix it, or keep the line with `\/\/ amk-ok \d{4}-\d{2}-\d{2}: <their reason>` on it \(# in a flow\)\.\n {2}Never add an amk-ok without the user's reason\. One kept over two weeks ago comes back when its file changes/);

  // the user keeps one with a reason, and fixes the rest: warnings alone don't fail
  write(dir, 'src/screens/login.tsx', `import { SafeAreaView } from 'react-native-safe-area-context';
// amk-ok ${day(0)}: a push token, not a credential
AsyncStorage.setItem('push_token', t);
export function Boundary() { return <ErrorBoundary><App /></ErrorBoundary>; }
console.log('x');
`);
  const fixed = check(dir);
  assert.strictEqual(fixed.status, 0, fixed.out);
  assert.match(fixed.out, /^rn-check: 0 problems, 2 warnings/m);
  assert.match(fixed.out, new RegExp(`kept with amk-ok: src/screens/login\\.tsx:3: a push token, not a credential \\(${day(0)}\\)`));
  assert.doesNotMatch(fixed.out, /error boundary/);
  assert.match(fixed.out, /Fix each ! in the code this task changed, or tell the user why it stays\./);

  // nothing changed since main
  commit(dir, 'login');
  git(dir, 'checkout', '-q', 'main');
  assert.match(check(dir).out, /^rn-check: no changed code or flows since main$/m);
});

test('rn-check: the rest of the removed and deprecated APIs, React 19, and an Expo app on SDK 56', () => {
  const bare = app();
  write(bare, 'src/a.tsx', `const s = StyleSheet.absoluteFillObject;
InteractionManager.runAfterInteractions(go);
<Modal animated visible />;
<ScrollView keyboardShouldPersistTaps />;
const Field = forwardRef((props, ref) => null);
<ThemeContext.Provider value={dark}><App /></ThemeContext.Provider>;
let x: any = (y as any).z;
// @ts-ignore
z();
const img = 'data:image/png;base64,${'A'.repeat(9000)}';
`);
  // an image of several MB, which a regular expression's repetition can't measure
  write(bare, 'src/big.tsx', `export const big = 'data:image/png;base64,${'A'.repeat(7e6)}';
`);
  const r = check(bare);
  for (const [line, re] of [[1, /✗ src\/a\.tsx:1 {2}StyleSheet\.absoluteFillObject was removed/], [2, /✗ src\/a\.tsx:2 {2}InteractionManager was removed/],
    [3, /✗ src\/a\.tsx:3 {2}Modal's animated was removed/], [4, /✗ src\/a\.tsx:4 {2}ScrollView's boolean keyboardShouldPersistTaps was removed/],
    [5, /! src\/a\.tsx:5 {2}forwardRef isn't needed in React 19/], [6, /! src\/a\.tsx:6 {2}React 19 renders a context directly/],
    [7, /! src\/a\.tsx:7 {2}any turns off type checking/], [8, /! src\/a\.tsx:8 {2}@ts-ignore hides a type error/], [10, /✗ src\/a\.tsx:10 {2}a 7 KB base64 image in code/], [11, /✗ src\/big\.tsx:1 {2}a 5127 KB base64 image in code/]]) {
    assert.match(r.out, re, `line ${line}\n${r.out}`);
  }

  const expo = app({ dependencies: { expo: '~56.0.0', 'expo-router': '~6.0.0', react: '19.2.3', 'react-native': '0.85.2' } });
  write(expo, 'app/index.tsx', `import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
await AsyncStorage.setItem('refresh-token', t);
`);
  const e = check(expo);
  assert.match(e.out, /✗ app\/index\.tsx:1 {2}'@react-navigation\/native' doesn't work alongside Expo Router from SDK 56/);
  assert.match(e.out, /! app\/index\.tsx:2 {2}@expo\/vector-icons is deprecated from SDK 56/);
  assert.match(e.out, /✗ app\/index\.tsx:3 {2}a token or password saved to AsyncStorage, which isn't encrypted: use expo-secure-store/);
});

test('rn-check: platform guidelines (text, back, screen readers, tap areas, permissions, motion) warn, and the right way stays quiet', () => {
  const dir = app();
  write(dir, 'src/settings.tsx', `export function Settings({ on, setOn }: Props) {
  useEffect(() => {
    Notifications.requestPermissionsAsync();
  }, []);
  BackHandler.addEventListener('hardwareBackPress', () => true);
  BackHandler.exitApp();
  Vibration.vibrate(50);
  Text.defaultProps = { allowFontScaling: false };
  const pulse = Animated.loop(Animated.timing(v, { toValue: 1, useNativeDriver: true }));
  return (
    <View>
      <Text style={{ fontSize: 9 }} maxFontSizeMultiplier={1.3}>Fine print</Text>
      <Text style={{ fontSize: 0.1 }}>hidden title</Text>
      <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close button" style={{ width: 24, height: 24 }} />
      <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" style={{ width: 24, height: 24 }} hitSlop={12} />
      <Pressable onPress={toggle} accessibilityRole="switch" accessibilityLabel="Dark mode" />
      <Pressable onPress={toggle} accessibilityRole="switch" accessibilityLabel="Sync" accessibilityState={{ checked: on }} />
      <RoleBadge role="admin" />
      <Row onLongPress={remove} />
      <Row onLongPress={remove} accessibilityActions={[{ name: 'delete' }]} />
      <Modal visible={open}><Text>Hi</Text></Modal>
      <Modal visible={open} onRequestClose={hide}><Text>Hi</Text></Modal>
      <Stack.Screen options={{ gestureEnabled: false }} />
    </View>
  );
}
`);
  // asked from a button, with a way to Settings once blocked, and Reduce Motion read: nothing to say
  write(dir, 'src/camera.tsx', `export async function openCamera() {
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
  if (r === 'never_ask_again') Linking.openSettings();
}
export const still = AccessibilityInfo.isReduceMotionEnabled();
const spin = Animated.loop(x);
`);
  const r = check(dir);
  assert.strictEqual(r.status, 0, 'warnings only');
  const at = (line, re) => assert.match(r.out, new RegExp(`^ {2}! src/settings\\.tsx:${line} {2}${re.source}`, 'm'), `line ${line}\n${r.out}`);
  at(3, /requestPermissionsAsync in an effect asks when the screen opens/);
  at(3, /a permission request with nothing for when it's blocked/);
  at(5, /a back handler that always returns true traps Android's back button/);
  at(6, /BackHandler\.exitApp: Android apps don't quit themselves/);
  at(7, /Vibration\.vibrate buzzes/);
  at(8, /allowFontScaling false ignores the user's text size/);
  at(9, /a looping animation that ignores Reduce Motion/);
  at(12, /fontSize 9 is under 11/);
  at(12, /maxFontSizeMultiplier 1\.3 caps the user's text size/);
  at(14, /the label "Close button" names the role or the gesture/);
  at(14, /a <Pressable> 24 points wide or high: tap areas are at least 44×44/);
  at(16, /a switch without accessibilityState/);
  at(19, /a long-press action screen readers can't reach/);
  at(21, /a Modal without onRequestClose/);
  at(23, /gestureEnabled false turns off swipe back/);
  assert.doesNotMatch(r.out, /settings\.tsx:(13|15|17|18|20|22) /, 'the hidden title, hitSlop, a switch with state, a role prop, an action, a modal that closes');
  assert.doesNotMatch(r.out, /camera\.tsx/, 'asked in context, blocked handled, Reduce Motion read');
});

test('rn-check: the generated look (marketing copy, filler, emoji for icons) warns; the app\'s own words and names stay quiet', () => {
  const dir = app();
  write(dir, 'src/home.tsx', `export function Home() {
  const seamlessScroll = useScroll(); // seamless in a comment is nobody's copy
  return (
    <View>
      <Text>Seamlessly track every fill-up</Text>
      <Text>{'Unlock your full potential'}</Text>
      <Text>Unlock your account</Text>
      <Button title="🚀 Get started" onPress={start} />
      <Text>Jane Doe</Text>
      <Text>Lorem ipsum dolor sit amet</Text>
      <Text>© 2026 Fuel Co.</Text>
      <Text>👍🏽🎉 Done</Text>
    </View>
  );
}
`);
  // a translation file's emoji is part of a message, but its copy is still checked
  write(dir, 'src/i18n/en.js', `export default {\n  welcome: 'Welcome, {{name}} 👋',\n  tagline: 'Effortlessly log every trip',\n};\n`);
  const r = check(dir);
  assert.strictEqual(r.status, 0, 'warnings only');
  const at = (line, re) => assert.match(r.out, new RegExp(`^ {2}! src/home\\.tsx:${line} {2}${re.source}`, 'm'), `line ${line}\n${r.out}`);
  at(5, /"Seamlessly" reads as generated copy: say what it does, in the app's words/);
  at(6, /"Unlock your full potential" reads as generated copy/);
  at(8, /an emoji in the app: an icon from its icon set/);
  at(9, /"Jane Doe" is filler: the real text, or a placeholder the PR lists/);
  at(10, /"Lorem ipsum" is filler/);
  at(12, /an emoji in the app/);
  assert.strictEqual((r.out.match(/home\.tsx:12 {2}an emoji/g) || []).length, 1, 'a run of emoji is one finding');
  assert.doesNotMatch(r.out, /home\.tsx:(2|7|11) /, 'a name in code, a comment, an account to unlock, the copyright sign');
  assert.doesNotMatch(r.out, /i18n\/en\.js:2 /, 'an emoji in a translation');
  assert.match(r.out, /^ {2}! src\/i18n\/en\.js:3 {2}"Effortlessly" reads as generated copy/m, 'but its copy is checked');
});

test('rn-check: a line kept over two weeks ago comes back when its file changes again, for the user to decide again', () => {
  const dir = app({ dependencies: { react: '19.2.3', 'react-native': '0.87.1' } }, {
    'src/settings.tsx': `import { SafeAreaView } from 'react-native'; // amk-ok ${day(30)}: a screen only iOS shows
// amk-ok ${day(3)}: read once at start
const w = Dimensions.get('window');
export const a = 1;
`,
    // no date in the comment: the day git has for the line
    'src/profile.tsx': "await AsyncStorage.setItem('token', t); // amk-ok: the server rotates it hourly\nexport const b = 1;\n",
  });
  git(dir, 'checkout', '-q', 'main');
  fs.appendFileSync(path.join(dir, 'src/profile.tsx'), '');
  git(dir, 'add', '-A');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--amend', '--no-edit'], { cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: `${day(20)}T12:00:00` } });
  git(dir, 'checkout', '-q', '-B', 'feature');
  assert.match(check(dir).out, /^rn-check: no changed code or flows since main$/m, 'files nobody changed stay quiet');

  // the files change again, on other lines
  fs.writeFileSync(path.join(dir, 'src/settings.tsx'), fs.readFileSync(path.join(dir, 'src/settings.tsx'), 'utf8').replace('a = 1', 'a = 2'));
  fs.writeFileSync(path.join(dir, 'src/profile.tsx'), fs.readFileSync(path.join(dir, 'src/profile.tsx'), 'utf8').replace('b = 1', 'b = 2'));
  const r = check(dir);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`✗ src/settings\\.tsx:1 {2}kept with amk-ok since ${day(30)}, over two weeks, and its file changed again: SafeAreaView from 'react-native' is deprecated[^\\n]*\\. The user's reason then: a screen only iOS shows`));
  assert.match(r.out, new RegExp(`✗ src/profile\\.tsx:1 {2}kept with amk-ok since ${day(20)}, over two weeks`));
  assert.doesNotMatch(r.out, /settings\.tsx:3/, 'kept three days ago: still kept');

  // the user keeps one again (today's date) and fixes the other
  fs.writeFileSync(path.join(dir, 'src/settings.tsx'), fs.readFileSync(path.join(dir, 'src/settings.tsx'), 'utf8').replace(day(30), day(0)));
  fs.writeFileSync(path.join(dir, 'src/profile.tsx'), "await SecureStore.setItemAsync('token', t);\nexport const b = 2;\n");
  const again = check(dir);
  assert.strictEqual(again.status, 0, again.out);
  assert.match(again.out, new RegExp(`kept with amk-ok: src/settings\\.tsx:1: a screen only iOS shows \\(${day(0)}\\)`));
});

test('rn-check: Maestro flows (syntax, missing files, taps by text, apostrophes, typed passwords, no assertion) and each scenario of a touched spec', () => {
  const dir = app(undefined, {
    // on main: a flow tapping by text, and a subflow, which aren't the branch's
    '.maestro/old.yaml': 'appId: ${APP_ID}\n---\n- launchApp\n- tapOn: "Old button"\n- assertVisible:\n    id: "home"\n',
    '.maestro/subflows/log-in.yaml': '- tapOn:\n    id: "login-email"\n- inputText: ${MAESTRO_EMAIL}\n',
  });
  // a stand-in for maestro check-syntax: a flow with tapOnn is invalid
  write(dir, 'fake-maestro', '#!/bin/sh\nif grep -q tapOnn "$2"; then echo "Invalid Command: tapOnn at /syntax-checker:4:9"; exit 1; fi\necho OK\n');
  fs.chmodSync(path.join(dir, 'fake-maestro'), 0o755);
  write(dir, 'specs/x2-login/requirements.md', `## ADDED Requirements: Login

### Requirement: Log in
People SHALL log in with their email.

#### Scenario: Log in with the test account
- WHEN they enter the test account
- THEN the home screen shows

#### Scenario: Wrong password
- WHEN the password is wrong
- THEN an error shows

#### Scenario: Offline
- WHEN there's no network
- THEN it says so
`);
  write(dir, '.maestro/x2-login.yaml', `appId: com.example.app
---
- launchApp
- runFlow: subflows/log-in.yaml
- runFlow: subflows/missing.yaml
# Scenario 1: Log in with the test account
- tapOn: "Log in"
- tapOn: "Allow"
- tapOn:
    id: "login-password"
- inputText: "hunter2"
- inputText: \${MAESTRO_PASSWORD}
- tapOn: { id: "submit" }
- assertVisible:
    id: "home"
- takeScreenshot: x2-1-home
# Scenario 2: Wrong password
- assertVisible: "You're offline"
- tapOn: "Retry" # amk-ok ${day(0)}: the retry button comes from a library without a testID
# amk-ok ${day(0)}: the library's sheet has no testIDs
- tapOn: "Share"
`);
  write(dir, '.maestro/x3-broken.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n- tapOnn:\n    id: "x"\n');
  write(dir, '.maestro/x4-nothing.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n- tapOn:\n    id: "x"\n- takeScreenshot: x4-1\n');
  // a copy verify.sh runs for a moment on Android, with view-tree steps: not the team's flow
  write(dir, '.maestro/.amk-android-x4-nothing.yaml', 'appId: com.other\n---\n- tapOn: "Copy"\n');
  const run = env => { const r = spawnSync(process.execPath, ['scripts/amk/rn-check.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: '', ...env } }); return { out: r.stdout + r.stderr, status: r.status }; };
  const r = run({ AMK_MAESTRO: path.join(dir, 'fake-maestro') });
  assert.strictEqual(r.status, 1, r.out);
  // Windows can't run the shell-script stand-in, so there the flows go unchecked by it, and it says so
  const sh = process.platform !== 'win32';
  for (const re of [
    /✗ \.maestro\/x2-login\.yaml:5 {2}runFlow subflows\/missing\.yaml: no such file next to this flow \(\.maestro\/\)/,
    sh ? /✗ \.maestro\/x3-broken\.yaml:4 {2}maestro check-syntax: Invalid Command: tapOnn/ : /flows not syntax-checked/,
    /! \.maestro\/x2-login\.yaml:1 {2}appId com\.example\.app: verify\.sh sets APP_ID/,
    /! \.maestro\/x2-login\.yaml:7 {2}tapOn "Log in" taps by text/,
    /! \.maestro\/x2-login\.yaml:11 {2}a password typed into the flow/,
    /! \.maestro\/x2-login\.yaml:18 {2}"You're offline" has an apostrophe/,
    /! \.maestro\/x4-nothing\.yaml:1 {2}this flow checks nothing/,
    /! specs\/x2-login\/requirements\.md:\d+ {2}scenario 2 "Wrong password" has no screenshot in \.maestro\/x2-login\.yaml/,
    /! specs\/x2-login\/requirements\.md:\d+ {2}scenario 3 "Offline" has no block in \.maestro\/x2-login\.yaml, and no Jest test is named after it: add "# Scenario 3: Offline" above its steps/,
    /kept with amk-ok: \.maestro\/x2-login\.yaml:19: the retry button comes from a library without a testID[^\n]*\.maestro\/x2-login\.yaml:21: the library's sheet has no testIDs/,
  ]) assert.match(r.out, re, `${re}\n${r.out}`);
  assert.doesNotMatch(r.out, /x2-login\.yaml:(4|8|9|12|13|14) /, 'an existing subflow, a system dialog button, taps by id, a password from a variable');
  assert.doesNotMatch(r.out, /old\.yaml|log-in\.yaml/, 'flows the branch didn\'t change');
  assert.doesNotMatch(r.out, /\.amk-android/, 'verify.sh\'s copies');
  assert.doesNotMatch(r.out, /scenario 1 /, 'scenario 1 has its steps, an assertion and a screenshot');
  // without Maestro on the machine: the rest still runs, and it says the syntax wasn't checked
  const none = run({ AMK_MAESTRO: path.join(dir, 'no-such-maestro') });
  assert.match(none.out, /flows not syntax-checked: Maestro isn't installed here/);
  assert.doesNotMatch(none.out, /check-syntax/);
  // Maestro there but unable to start (Codex's sandbox keeps it out of ~/.maestro): not a broken flow
  if (sh) {
    write(dir, 'crashing-maestro', '#!/bin/sh\necho \'Exception in thread "main" java.lang.ExceptionInInitializerError\' >&2\nexit 1\n');
    fs.chmodSync(path.join(dir, 'crashing-maestro'), 0o755);
    const crash = run({ AMK_MAESTRO: path.join(dir, 'crashing-maestro') });
    assert.match(crash.out, /flows not syntax-checked: Maestro couldn't start here \(Exception in thread "main" java\.lang\.ExceptionInInitializerError\)/);
    assert.doesNotMatch(crash.out, /✗ [^\n]*check-syntax/);
  }
});

// n lines of source
const lines = (n, from = 0) => Array.from({ length: n }, (_, i) => `export const v${from + i} = ${i};`).join('\n') + '\n';
// a stand-in for the app's ESLint: "function <name>(…) { // complexity <n>" is a function with that complexity, which runs
// to the next line starting with "}". It answers only a setup whose files patterns take .tsx, as ESLint 9 does
const ESLINT = String.raw`class Linter {
  static get version() { return '9.0.0'; }
  verify(text, config) {
    if (!config[0].files.some(f => /tsx/.test(f))) return [{ ruleId: null, message: 'No matching configuration found' }];
    const lines = text.split('\n');
    const out = [];
    lines.forEach((l, i) => {
      const m = /function (\w+)\(.*complexity (\d+)/.exec(l);
      if (!m) return;
      let end = i;
      while (end < lines.length && !/^}/.test(lines[end])) end++;
      out.push({ ruleId: 'amk/fns', line: i + 1, column: 1, endLine: end + 1, endColumn: 1, message: 'function' },
        { ruleId: 'complexity', line: i + 1, column: 8, message: "Function '" + m[1] + "' has a complexity of " + m[2] + '. Maximum allowed is 0.' });
    });
    return out;
  }
}
module.exports = { Linter };
`;
const fn = (name, n) => `export function ${name}(x) { // complexity ${n}\n  return x;\n}\n`;

test('rn-check: a source file over the size limit that\'s new or grows, or past its cap; caps that can come down; complexity that\'s new or grew', () => {
  const dir = app(undefined, {
    'src/big.js': lines(450), 'src/big2.js': lines(450), 'src/capped.js': lines(500), 'src/shrinks.js': lines(480), 'src/small.js': lines(300),
    'src/logic.js': fn('grows', 25) + fn('stays', 30),
    '.amk-size-caps': '# the team\'s caps\nlimit 400\ncomplexity 20\nsrc/capped.js 500\nsrc/shrinks.js 480\nsrc/small.js 420\nsrc/gone.js 410\n',
    'node_modules/eslint/package.json': '{"name":"eslint","main":"index.js"}', 'node_modules/eslint/index.js': ESLINT, '.gitignore': 'node_modules/\n',
  });
  write(dir, 'src/new.js', lines(401));
  write(dir, 'src/big.js', lines(452));
  write(dir, 'src/big2.js', lines(450, 1000)); // every line changed, none added
  write(dir, 'src/capped.js', lines(505));
  write(dir, 'src/shrinks.js', lines(470));
  write(dir, 'src/__generated__/schema.js', lines(900));
  write(dir, 'src/gen.js', `// @generated by the API client generator\n${lines(900)}`);
  write(dir, 'src/__tests__/huge.test.js', lines(900));
  // two lines above the functions: grows is found where it was, one branch more; stays is as it was
  write(dir, 'src/logic.js', `// a\n// b\n${fn('grows', 26)}${fn('stays', 30)}${fn('fresh', 21)}${fn('fine', 5)}`);
  write(dir, 'src/Screen.tsx', 'export const Screen = () => null;\n');
  const r = check(dir);
  assert.strictEqual(r.status, 0, r.out);
  for (const re of [
    /! src\/new\.js:1 {2}a new file of 401 lines, over the 400-line limit: split it/,
    /! src\/big\.js:1 {2}452 lines, over the 400-line limit, and this branch made it longer \(it had 450\)/,
    /! src\/capped\.js:1 {2}505 lines, past its cap of 500 in \.amk-size-caps/,
    /! src\/logic\.js:3 {2}Function 'grows' went from a complexity of 25 to 26, over 20/,
    /! src\/logic\.js:9 {2}Function 'fresh' has a complexity of 21, over 20: split it/,
    /size caps that can come down: src\/shrinks\.js \(480 → 470\), src\/small\.js \(now 300 lines\), src\/gone\.js \(gone\)\. node scripts\/amk\/rn-check\.js --write-caps lowers them/,
    /complexity not counted in TypeScript files: rn-check can't find the app's @typescript-eslint\/parser/,
  ]) assert.match(r.out, re, `${re}\n${r.out}`);
  assert.doesNotMatch(r.out, /big2|shrinks\.js:|schema|gen\.js|huge|'stays'|'fine'/, 'not grown, within its cap, generated, a test, unchanged, under the limit');
  // without ESLint: said once
  fs.rmSync(path.join(dir, 'node_modules'), { recursive: true });
  assert.match(check(dir).out, /complexity not counted: ESLint isn't installed here/);
});

test('rn-check --write-caps: the files over the limit at their size, then caps only come down', () => {
  const dir = app(undefined, { 'src/a.js': lines(450), 'src/b.js': lines(300), 'src/a.test.js': lines(900) });
  const caps = () => fs.readFileSync(path.join(dir, '.amk-size-caps'), 'utf8');
  const writeCaps = () => spawnSync(process.execPath, ['scripts/amk/rn-check.js', '--write-caps'], { cwd: dir, encoding: 'utf8' }).stdout;
  assert.match(writeCaps(), /^\.amk-size-caps: 1 file\(s\) over 400 lines, each capped at its size now\. Commit it\.$/m);
  assert.match(caps(), /^limit 400\ncomplexity 20\nsrc\/a\.js 450\n$/m);
  write(dir, '.amk-size-caps', `${caps()}# ours\nsrc/gone.js 500\n`);
  write(dir, 'src/a.js', lines(420));
  write(dir, 'src/c.js', lines(900));
  assert.match(writeCaps(), /^\.amk-size-caps: 1 cap\(s\) lowered, 1 removed/m);
  assert.match(caps(), /# ours\nsrc\/a\.js 420\n$/);
  assert.doesNotMatch(caps(), /c\.js|gone/, 'a new big file isn\'t capped by it');
  write(dir, 'src/a.js', lines(460));
  writeCaps();
  assert.match(caps(), /src\/a\.js 420\n$/, 'never raised');
});

test('rn-check: a scenario checked another way (a Jest test named after it, its block in another spec\'s flow, a flavor\'s flow in a subfolder) has its check; only gaps the branch made; the code\'s findings first', () => {
  const spec = names => `## ADDED Requirements: Notes\n\n### Requirement: Notes\nPeople SHALL keep notes.\n\n${names.map(n => `#### Scenario: ${n}\n- WHEN they act\n- THEN it shows\n`).join('\n')}`;
  const block = (n, name) => `# Scenario ${n}: ${name}\n- assertVisible:\n    id: "x"\n- takeScreenshot: s${n}\n`;
  const dir = app(undefined, {
    // on main: a spec whose second scenario never had its steps
    'specs/x5-old/requirements.md': spec(['Old one', 'Never had steps']),
    '.maestro/x5-old.yaml': `appId: \${APP_ID}\n---\n- launchApp\n${block(1, 'Old one')}`,
  });
  // the branch touches the old spec's flow, and adds a spec whose scenarios are checked in four ways, or not at all
  write(dir, '.maestro/x5-old.yaml', `appId: \${APP_ID}\n---\n- launchApp\n${block(1, 'Old one')}- back\n`);
  write(dir, 'specs/x6-new/requirements.md', spec(['Saves the note', 'Old one', 'Shows on the tablet', 'Nobody checks this']));
  write(dir, '.maestro/manager/x6-new.yaml', `appId: \${APP_ID}\n---\n- launchApp\n${block(3, 'Shows on the tablet')}`);
  write(dir, '__tests__/note.test.js', "it('Saves the note', () => expect(1).toBe(1));\n");
  write(dir, 'src/note.tsx', "export const n = 1;\nconsole.log(n);\n");
  const r = spawnSync(process.execPath, ['scripts/amk/rn-check.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: '', AMK_MAESTRO: path.join(dir, 'no-such-maestro') } });
  const out = r.stdout + r.stderr;
  const scenarioLines = out.split('\n').filter(l => /scenario \d/.test(l));
  assert.strictEqual(scenarioLines.length, 1, out);
  assert.match(scenarioLines[0], /specs\/x6-new\/requirements\.md:\d+ {2}scenario 4 "Nobody checks this" has no block in \.maestro\/manager\/x6-new\.yaml, and no Jest test is named after it/);
  const warnings = out.split('\n').filter(l => /^ {2}! /.test(l));
  const code = warnings.findIndex(l => /src\/note\.tsx/.test(l));
  assert.ok(code >= 0 && code < warnings.findIndex(l => /scenario 4/.test(l)), `the code's findings first:\n${out}`);
});

test('rn-check: helper scripts beside the flows (.maestro/mock/) aren\'t the app\'s code', () => {
  const dir = app();
  write(dir, '.maestro/mock/server.js', 'console.log("mock API on 8080");\n');
  write(dir, 'src/b.js', 'console.log(1);\n');
  const out = spawnSync(process.execPath, ['scripts/amk/rn-check.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: '', AMK_MAESTRO: path.join(dir, 'no-such-maestro') } }).stdout;
  assert.match(out, /src\/b\.js:1 {2}console\.log left in/);
  assert.doesNotMatch(out, /\.maestro\/mock\/server\.js/);
});

test('rn-check: Maestro\'s back in a flow is a warning in an app with iOS (no back key there), not in an Android-only app', () => {
  const flow = 'appId: ${APP_ID}\n---\n- launchApp\n- tapOn:\n    id: "open-detail"\n- back\n- assertVisible:\n    id: "list"\n';
  const run = dir => spawnSync(process.execPath, ['scripts/amk/rn-check.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: '', AMK_MAESTRO: path.join(dir, 'no-such-maestro') } }).stdout;
  const withIos = app(undefined, { 'ios/App.xcodeproj/project.pbxproj': '// x\n' });
  write(withIos, '.maestro/detail.yaml', flow);
  assert.match(run(withIos), /! \.maestro\/detail\.yaml:6 {2}- back presses Android's back key; iOS has none/);
  // run on Android only: the fix it suggests
  write(withIos, '.maestro/detail.yaml', `${flow}- runFlow:\n    when:\n      platform: Android\n    commands:\n      - back\n- back\n`);
  const twice = run(withIos);
  assert.deepStrictEqual([...twice.matchAll(/detail\.yaml:(\d+) {2}- back presses/g)].map(m => m[1]), ['6', '14'], twice);
  const androidOnly = app();
  write(androidOnly, '.maestro/detail.yaml', flow);
  assert.doesNotMatch(run(androidOnly), /back presses Android's back key/);
});

test('verify.sh quick in a git worktree without node_modules: links the main checkout\'s, and says so', { skip: process.platform === 'win32' && 'verify.sh needs sh' }, () => {
  const dir = app({ scripts: { lint: 'node -e ""', typecheck: 'node -e ""', test: 'node -e ""' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } });
  for (const f of fs.readdirSync(KIT)) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(KIT, f), 'utf8'));
  write(dir, '.gitignore', 'node_modules\n.amk/\n.claude/\n');
  commit(dir, 'kit');
  write(dir, 'node_modules/.bin/tool', '');
  spawnSync('git', ['worktree', 'add', '-q', '-b', 'wt', '.claude/worktrees/wt'], { cwd: dir });
  const wt = path.join(dir, '.claude/worktrees/wt');
  const r = spawnSync('sh', ['scripts/amk/verify.sh', 'quick'], { cwd: wt, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: tmpDir('amk-rncheck-tmp-') } });
  assert.match(r.stdout, /^quick: this git worktree had no node_modules: linked the main checkout's \(\S+\/node_modules\)\. For its own: rm node_modules, then sh scripts\/amk\/install-deps\.sh$/m, r.stdout + r.stderr);
  assert.strictEqual(fs.realpathSync(path.join(wt, 'node_modules')), fs.realpathSync(path.join(dir, 'node_modules')));
  const again = spawnSync('sh', ['scripts/amk/verify.sh', 'quick'], { cwd: wt, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: tmpDir('amk-rncheck-tmp-') } });
  assert.doesNotMatch(again.stdout, /had no node_modules/);
});

test('verify.sh quick in a git worktree whose dependencies differ from the main checkout\'s (a library change): no link, install its own', { skip: process.platform === 'win32' && 'verify.sh needs sh' }, () => {
  const dir = app({ scripts: { lint: 'node -e ""', typecheck: 'node -e ""', test: 'node -e ""' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } });
  for (const f of fs.readdirSync(KIT)) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(KIT, f), 'utf8'));
  write(dir, '.gitignore', 'node_modules\n.amk/\n.claude/\n');
  commit(dir, 'kit');
  write(dir, 'node_modules/.bin/tool', '');
  spawnSync('git', ['worktree', 'add', '-q', '-b', 'wt', '.claude/worktrees/wt'], { cwd: dir });
  const wt = path.join(dir, '.claude/worktrees/wt');
  write(wt, 'package.json', JSON.stringify({ scripts: { lint: 'node -e ""', typecheck: 'node -e ""', test: 'node -e ""' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1', 'react-native-new-sdk': '1.0.0' } }));
  const r = spawnSync('sh', ['scripts/amk/verify.sh', 'quick'], { cwd: wt, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: tmpDir('amk-rncheck-tmp-') } });
  assert.match(r.stdout, /^quick: this git worktree has no node_modules, and its dependencies differ from the main checkout's: install its own \(sh scripts\/amk\/install-deps\.sh\)$/m, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(path.join(wt, 'node_modules')));
});

test('verify.sh quick: a failing lint doesn\'t stop typecheck and tests, which run too', { skip: process.platform === 'win32' && 'verify.sh needs sh' }, () => {
  const dir = app({ scripts: { lint: 'node -e "process.exit(1)"', typecheck: 'node -e ""', test: 'node -e ""' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } });
  for (const f of fs.readdirSync(KIT)) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(KIT, f), 'utf8'));
  commit(dir, 'kit');
  const r = spawnSync('sh', ['scripts/amk/verify.sh', 'quick'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: tmpDir('amk-rncheck-tmp-') } });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout, /^quick: FAILED/m);
  for (const log of ['lint.log', 'typecheck.log', 'test.log']) assert.ok(fs.existsSync(path.join(dir, '.amk/evidence/no-spec', log)), log);
});

test('verify.sh quick: rn-check runs after lint, typecheck and tests, and its problems fail quick', { skip: process.platform === 'win32' && 'verify.sh needs sh' }, () => {
  const dir = app({ scripts: { lint: 'node -e ""', typecheck: 'node -e ""', test: 'node -e ""' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } });
  for (const f of fs.readdirSync(KIT)) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(KIT, f), 'utf8'));
  commit(dir, 'kit');
  // the base's cache in a temp folder of the test's, not the machine's (baseline.js keeps one per project)
  const temp = tmpDir('amk-rncheck-tmp-');
  const quick = () => spawnSync('sh', ['scripts/amk/verify.sh', 'quick'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: temp } });
  write(dir, 'src/b.tsx', "import { SafeAreaView } from 'react-native';\nconsole.log(1);\n");
  const failed = quick();
  assert.match(failed.stdout, /^quick: lint, typecheck and tests passed\nrn-check: 1 problem, 1 warning in the lines changed since main\n {2}✗ src\/b\.tsx:1 {2}SafeAreaView/m);
  assert.notStrictEqual(failed.status, 0);
  write(dir, 'src/b.tsx', "import { SafeAreaView } from 'react-native'; // amk-ok: a screen only iOS shows\nconsole.log(1);\n");
  assert.match(failed.stdout, /\nquick: FAILED, see above\nEvidence: [^\n]*\n$/, 'the verdict at the end, after the warnings');
  const passed = quick();
  assert.match(passed.stdout, /^rn-check: 0 problems, 1 warning/m);
  assert.match(passed.stdout, /\nquick: passed\nEvidence: [^\n]*\n$/);
  assert.strictEqual(passed.status, 0, passed.stdout + passed.stderr);
  // the status line's record of the run is gone once it ends; a run that passed is the guide for the next one's length
  const kept = path.join(dir, '.amk/progress');
  assert.deepStrictEqual(fs.readdirSync(kept), ['history.json']);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(kept, 'history.json'), 'utf8'))), ['quick-0'], 'the failed run first isn\'t');
  // --related asks for the tests of the changed files; a test script that isn't Jest runs them all, and says so
  const related = spawnSync('sh', ['scripts/amk/verify.sh', 'quick', '--related'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: temp } });
  assert.match(related.stdout, /^quick: lint, typecheck and the tests related to this branch's changes passed\n {2}test: every test ran, as the test script isn't Jest$/m);
  // lint failing stops quick there: an earlier run's typecheck log isn't shown as this one's
  write(dir, '.amk/evidence/no-spec/typecheck.log', 'typecheck: 3 new compared with main (abc1234):\n  src/x.ts: TS2322 old\n');
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  write(dir, 'package.json', JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, lint: 'node -e "process.exit(1)"' } }));
  const lintFails = quick();
  assert.match(lintFails.stdout, /^quick: FAILED/m, lintFails.stdout);
  assert.doesNotMatch(lintFails.stdout, /typecheck: 3 new/);
});

test('rn-check: an API a React Native version removed is a problem from that version on, and a warning in an app still below it', () => {
  const code = `InteractionManager.runAfterInteractions(go);
const s = StyleSheet.absoluteFillObject;
<StatusBar backgroundColor="#fff" />;
StatusBar.setTranslucent(true);
`;
  const old = app({ dependencies: { react: '19.2.3', 'react-native': '^0.84.1' } });
  write(old, 'src/a.tsx', code);
  const r = check(old);
  assert.strictEqual(r.status, 0, `nothing fails on 0.84, where these still work\n${r.out}`);
  for (const [line, re] of [[1, /! src\/a\.tsx:1 {2}InteractionManager was removed in React Native 0\.87: use requestIdleCallback \(this app is on 0\.84: change it before upgrading\)/],
    [2, /! src\/a\.tsx:2 {2}StyleSheet\.absoluteFillObject was removed in React Native 0\.85: use StyleSheet\.absoluteFill \(this app is on 0\.84/],
    [3, /! src\/a\.tsx:3 {2}StatusBar's backgroundColor was removed in React Native 0\.87: edge to edge, it did nothing \(this app is on 0\.84/],
    [4, /! src\/a\.tsx:4 {2}StatusBar\.setTranslucent was removed in React Native 0\.87 \(edge to edge, it did nothing\) \(this app is on 0\.84/]]) {
    assert.match(r.out, re, `line ${line}\n${r.out}`);
  }
  const mid = app({ dependencies: { react: '19.2.3', 'react-native': '0.85.2' } });
  write(mid, 'src/a.tsx', code);
  const m = check(mid);
  assert.strictEqual(m.status, 1, `on 0.85, absoluteFillObject is gone\n${m.out}`);
  assert.match(m.out, /✗ src\/a\.tsx:2 {2}StyleSheet\.absoluteFillObject was removed in React Native 0\.85: use StyleSheet\.absoluteFill$/m);
  assert.match(m.out, /! src\/a\.tsx:1 {2}InteractionManager was removed in React Native 0\.87: use requestIdleCallback \(this app is on 0\.85/);
});

test('rn-check: a key one language file has and its sibling lacks, when the branch made the gap', () => {
  const dir = app(undefined, {
    'src/i18n/en.json': JSON.stringify({ home: { title: 'Home' }, old: 'Only English, from before' }, null, 2),
    'src/i18n/de.json': JSON.stringify({ home: { title: 'Start' } }, null, 2),
    'locales/en/common.json': '{ "save": "Save" }', 'locales/de/common.json': '{ "save": "Speichern" }',
  });
  write(dir, 'src/i18n/en.json', JSON.stringify({ home: { title: 'Home', greeting: 'Hello' }, old: 'Only English, from before' }, null, 2));
  write(dir, 'locales/en/common.json', '{ "save": "Save", "cancel": "Cancel" }');
  const { out } = check(dir);
  assert.match(out, /! src\/i18n\/de\.json:1  no text for a key its other languages have: home\.greeting\./);
  assert.doesNotMatch(out, /old/, 'a gap from before the branch');
  assert.match(out, /! locales\/de\/common\.json:1  no text for a key its other languages have: cancel\./, 'one folder per language');
  write(dir, 'src/i18n/de.json', JSON.stringify({ home: { title: 'Start', greeting: 'Hallo' } }, null, 2));
  write(dir, 'locales/de/common.json', '{ "save": "Speichern", "cancel": "Abbrechen" }');
  assert.doesNotMatch(check(dir).out, /no text for/);
});


test('rn-check: flow steps that break for reasons other than the change: a tap at a point with tablet screens, optional scenario steps, fixed dates and days, other apps\' ids (issue #21)', () => {
  const dir = app(undefined, {
    'ios/App.xcodeproj/project.pbxproj': 'INFOPLIST_FILE = App/Info.plist;\nTARGETED_DEVICE_FAMILY = "1,2";\n',
    'ios/App/Info.plist': '<key>UISupportedInterfaceOrientations</key>\n<array>\n<string>UIInterfaceOrientationPortrait</string>\n</array>\n',
    'scripts/amk/screens.js': fs.readFileSync(path.join(KIT, 'screens.js'), 'utf8'),
  });
  write(dir, 'ok-maestro', '#!/bin/sh\necho OK\n');
  fs.chmodSync(path.join(dir, 'ok-maestro'), 0o755);
  write(dir, '.maestro/orders.yaml', `appId: \${APP_ID}
---
- launchApp
- tapOn:
    point: "50%,90%"
- tapOn:
    id: "com.google.android.dialer:id/call_button"
    optional: true
- tapOn:
    id: "com.android.permissioncontroller:id/permission_allow_button"
    optional: true
# Scenario 1: an order
- tapOn:
    id: "order-row"
    optional: true
- assertVisible: "2026-12-04"
- assertVisible: "Dec 4, 2026"
- assertVisible: "Today"
- assertVisible: "Order \${output.date}"
- takeScreenshot: order
`);
  const r = spawnSync(process.execPath, ['scripts/amk/rn-check.js'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: '', AMK_MAESTRO: path.join(dir, 'ok-maestro') } });
  const out = r.stdout + r.stderr;
  assert.match(out, /! \.maestro\/orders\.yaml:5 {2}a tap at a point lands elsewhere on the app's other screens \(tablet-portrait\): tap by testID/);
  assert.match(out, /! \.maestro\/orders\.yaml:7 {2}id com\.google\.android\.dialer:id\/call_button is another app's \(com\.google\.android\.dialer\)/);
  assert.doesNotMatch(out, /permissioncontroller:id\/permission_allow_button is another app's/, 'the permission prompt');
  assert.doesNotMatch(out, /orders\.yaml:(8|11) .*optional/, 'setup steps may be optional');
  assert.match(out, /! \.maestro\/orders\.yaml:15 {2}optional: true on a scenario's tapOn: the flow passes when it can't be done/);
  assert.match(out, /! \.maestro\/orders\.yaml:16 {2}"2026-12-04" is a fixed date/);
  assert.match(out, /! \.maestro\/orders\.yaml:17 {2}"Dec 4, 2026" is a fixed date/);
  assert.match(out, /! \.maestro\/orders\.yaml:18 {2}"Today" depends on the day the flow runs/);
  assert.doesNotMatch(out, /orders\.yaml:19 /, 'a date the flow works out');
});

test('rn-check: native code the branch adds or changes is a warning (a maintained library first, the user\'s approval); not the pods, nor Info.plist or JavaScript', () => {
  const dir = app(undefined, { 'android/app/src/main/java/com/app/MainApplication.kt': 'class MainApplication\n', 'ios/App/AppDelegate.swift': '// app\n' });
  write(dir, 'android/app/src/main/java/com/app/HapticsModule.kt', 'class HapticsModule\n');
  write(dir, 'ios/App/AppDelegate.swift', '// app\n// changed\n');
  write(dir, 'ios/Pods/Lib/Lib.m', '// a pod\n');
  write(dir, 'ios/App/Info.plist', '<plist/>\n');
  write(dir, 'modules/haptics/ios/HapticsModule.swift', '// an Expo module\n');
  write(dir, 'src/ok.ts', 'export const ok = 1;\n');
  const { out } = check(dir);
  assert.match(out, /! android\/app\/src\/main\/java\/com\/app\/HapticsModule\.kt:1 {2}native code changed: only when React Native and no maintained library can do it \(node scripts\/amk\/libraries\.js search <a word or two>\), and once the user approved it \(docs\/amk\/react-native\.md, Libraries and native code\)/);
  assert.match(out, /! ios\/App\/AppDelegate\.swift:2 {2}native code changed/, 'at its first changed line');
  assert.match(out, /! modules\/haptics\/ios\/HapticsModule\.swift:1 {2}native code changed/);
  assert.doesNotMatch(out, /Pods\/Lib|Info\.plist|MainApplication|src\/ok\.ts/);
});

test('verify.sh quick: a dependency the branch adds that isn\'t maintained is a warning, not a failure; nothing looked up when no dependency changed', { skip: process.platform === 'win32' && 'verify.sh needs sh' }, async t => {
  const child = spawn(process.execPath, [path.join(__dirname, 'fake-directory.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.stdin.end());
  const port = await new Promise(resolve => child.stdout.once('data', d => resolve(String(d).trim())));
  const pkg = { scripts: { lint: 'node -e ""', typecheck: 'node -e ""', test: 'node -e ""' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } };
  const dir = app(pkg);
  for (const f of fs.readdirSync(KIT)) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(KIT, f), 'utf8'));
  commit(dir, 'kit');
  const temp = tmpDir('amk-rncheck-tmp-');
  const quick = env => spawnSync('sh', ['scripts/amk/verify.sh', 'quick'], { cwd: dir, encoding: 'utf8', env: { ...process.env, AMK_BASE: 'main', TMPDIR: temp, ...env } });
  const same = quick({ AMK_RN_DIRECTORY: 'http://127.0.0.1:9' });
  assert.strictEqual(same.status, 0, same.stdout + same.stderr);
  assert.doesNotMatch(same.stdout, /libraries|React Native Directory/);
  write(dir, 'package.json', JSON.stringify({ ...pkg, dependencies: { ...pkg.dependencies, 'react-native-camera': '4.2.1' } }));
  const added = quick({ AMK_RN_DIRECTORY: `http://127.0.0.1:${port}`, AMK_NPM_REGISTRY: `http://127.0.0.1:${port}/npm` });
  assert.strictEqual(added.status, 0, added.stdout + added.stderr);
  assert.match(added.stdout, /^ {2}✗ react-native-camera \(React Native Directory\): unmaintained\n {2}1 of 1 don't fit a maintained library/m);
  assert.match(added.stdout, /\nquick: passed\nEvidence: [^\n]*\n$/);
});
