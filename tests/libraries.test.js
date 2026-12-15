// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');
const tmpDir = require('./tmp');

const KIT = path.join(__dirname, '../stacks/react-native/template/scripts/amk');
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };

// the stand-in directory and npm registry, in a process of its own
async function directory(t) {
  const child = spawn(process.execPath, [path.join(__dirname, 'fake-directory.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => child.stdin.end());
  const port = await new Promise(resolve => child.stdout.once('data', d => resolve(String(d).trim())));
  return { AMK_RN_DIRECTORY: `http://127.0.0.1:${port}`, AMK_NPM_REGISTRY: `http://127.0.0.1:${port}/npm` };
}
const run = (cwd, env, ...args) => {
  const r = spawnSync(process.execPath, [path.join(KIT, 'libraries.js'), ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const app = (pkg = {}, folders = ['ios', 'android']) => {
  const dir = tmpDir('amk-libraries-');
  write(dir, 'package.json', JSON.stringify({ name: 'app', dependencies: { 'react-native': '0.87.1', ...pkg } }));
  for (const f of folders) fs.mkdirSync(path.join(dir, f));
  return dir;
};

test('libraries.js search: the ones that fit first, in the directory\'s order, each miss said; Expo\'s own first in an Expo app; the app\'s platforms only', async t => {
  const env = await directory(t);
  const bare = run(app(), env, 'search', 'haptic');
  assert.strictEqual(bare.code, 0, bare.out);
  const lines = bare.out.split('\n').filter(l => /^[✓✗] /.test(l)).map(l => l.split(' (')[0]);
  assert.deepStrictEqual(lines, ['✓ react-native-haptic-feedback', '✓ expo-haptics', '✓ haptic-js', '✗ react-native-old-haptics', '✗ react-native-ios-haptics', '✗ react-native-archived-haptics']);
  assert.match(bare.out, /^✗ react-native-old-haptics \(.*\): no New Architecture, no change since \d{4}-\d\d-\d\d$/m);
  assert.match(bare.out, /^✗ react-native-ios-haptics \(iOS, .*\): no Android$/m);
  assert.match(bare.out, /^✗ react-native-archived-haptics \(.*\): archived$/m);
  assert.match(bare.out, /^✓ haptic-js \(iOS and Android, JavaScript only, /m, 'no New Architecture needed without native code');
  assert.match(bare.out, /^✓ react-native-haptic-feedback \(iOS and Android, New Architecture, changed \d{4}-\d\d-\d\d, 3\.5M downloads a month, score 40, MIT\)$/m);
  const expo = run(app({ expo: '~56.0.0' }, []), env, 'search', 'haptic');
  assert.match(expo.out, /^✓ expo-haptics \(.*, config plugin\)\n✓ react-native-haptic-feedback/m, 'Expo\'s own module first, its config plugin said');
  const iosOnly = run(app({}, ['ios']), env, 'search', 'haptic');
  assert.match(iosOnly.out, /^✓ react-native-ios-haptics /m, 'an app without Android needs no Android');
  assert.match(iosOnly.out, /for iOS:$/m);
  const none = run(app(), env, 'search', 'old');
  assert.match(none.out, /^None fits: tell the user before writing native code, and write it only once they approve/m);
  assert.strictEqual(run(app(), env, 'search').code, 2);
  assert.match(run(app({ expo: '~56.0.0' }, []), env, 'search', 'old').out, /\(docs\/amk\/expo\.md, Libraries and native code\)$/m, 'the guide of an Expo app');
});

test('libraries.js check: unmaintained, without the New Architecture or unchanged for a year don\'t fit; one the directory doesn\'t list is judged by npm (deprecated, old, missing); exit 1', async t => {
  const env = await directory(t);
  const r = run(app(), env, 'check', 'react-native-camera', 'react-native-haptic-feedback', 'react-native-old-haptics', 'left-pad', 'tiny-old', '@scope/fresh', 'no-such-package');
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /^✗ react-native-camera \(React Native Directory\): unmaintained$/m);
  assert.match(r.out, /^✓ react-native-haptic-feedback \(iOS and Android, New Architecture, /m);
  assert.match(r.out, /^✗ react-native-old-haptics \(.*\): no New Architecture, no change since /m);
  assert.match(r.out, /^✗ left-pad \(not in React Native Directory, released \d{4}-\d\d-\d\d\): deprecated: use String\.prototype\.padStart\(\)$/m);
  assert.match(r.out, /^✗ tiny-old \(not in React Native Directory, released \d{4}-\d\d-\d\d\): no release since /m);
  assert.match(r.out, /^✓ @scope\/fresh \(not in React Native Directory, released /m, 'a scoped name');
  assert.match(r.out, /^✗ no-such-package \(not in React Native Directory\): not on npm$/m);
  assert.match(r.out, /^5 of 7 don't fit a maintained library \(docs\/amk\/react-native\.md, Libraries and native code\): replace them, or tell the user why one stays$/m);
  assert.strictEqual(run(app(), env, 'check', 'react-native-haptic-feedback').code, 0);
});

test('libraries.js check with no names: the dependencies added or upgraded since the base, nothing looked up when none; offline is exit 3 with what to do', async t => {
  const env = await directory(t);
  const dir = app({ 'react-native-haptic-feedback': '2.0.0' });
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'app');
  git('switch', '-q', '-c', 'feature');
  const unreachable = { AMK_RN_DIRECTORY: 'http://127.0.0.1:9', AMK_NPM_REGISTRY: 'http://127.0.0.1:9', AMK_BASE: 'main' };
  const same = run(dir, unreachable, 'check');
  assert.deepStrictEqual(same, { code: 0, out: 'libraries: no dependency added or upgraded since the base\n' }, 'nothing looked up');
  write(dir, 'package.json', JSON.stringify({ name: 'app', dependencies: { 'react-native': '0.87.1', 'react-native-haptic-feedback': '3.0.0', 'react-native-camera': '4.2.1' } }));
  const changed = run(dir, { ...env, AMK_BASE: 'main' }, 'check');
  assert.strictEqual(changed.code, 1, changed.out);
  assert.match(changed.out, /^✓ react-native-haptic-feedback /m, 'upgraded');
  assert.match(changed.out, /^✗ react-native-camera \(React Native Directory\): unmaintained$/m, 'added');
  assert.doesNotMatch(changed.out, /^. react-native /m, 'unchanged ones aren\'t looked up');
  const off = run(dir, unreachable, 'check');
  assert.strictEqual(off.code, 3);
  assert.match(off.out, /^libraries: React Native Directory didn't answer \(.+\): check the libraries on https:\/\/reactnative\.directory by hand$/m);
});
