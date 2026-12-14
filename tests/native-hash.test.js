// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const tmpDir = require('./tmp');

const { nativeHash, appHash } = require(path.join(__dirname, '../stacks/react-native/template/scripts/amk/native-hash.js'));
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };

test('native-hash: the same after a JavaScript change, a version bump or a script; not after a dependency, native file or app config change', () => {
  const dir = tmpDir('amk-native-hash-');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  write(dir, '.gitignore', 'android/app/build/\n');
  write(dir, 'package.json', JSON.stringify({ name: 'a', version: '1.0.0', scripts: { test: 'jest' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } }));
  write(dir, 'android/app/build.gradle', 'android {}\n');
  write(dir, 'ios/App/AppDelegate.swift', '// app\n');
  write(dir, 'src/App.tsx', 'export {};\n');
  const first = nativeHash(dir);
  write(dir, 'src/App.tsx', 'export const changed = 1;\n');
  write(dir, 'package.json', JSON.stringify({ name: 'a', version: '1.0.1', scripts: { test: 'jest --ci' }, dependencies: { react: '19.2.3', 'react-native': '0.87.1' } }));
  write(dir, 'android/app/build/outputs/x.apk', 'build output, ignored');
  assert.strictEqual(nativeHash(dir), first, 'JavaScript, the version, a script and build output');
  for (const [f, text] of [['package.json', JSON.stringify({ name: 'a', dependencies: { react: '19.2.3', 'react-native': '0.87.1', 'react-native-camera': '1.0.0' } })],
    ['android/app/src/main/java/Main.kt', '// new\n'], ['ios/App/AppDelegate.swift', '// changed\n'], ['app.json', '{"expo":{"plugins":["x"]}}\n'], ['patches/lib+1.0.0.patch', 'diff\n']]) {
    const before = nativeHash(dir);
    write(dir, f, text);
    assert.notStrictEqual(nativeHash(dir), before, f);
  }
});

test('native-hash app: the same after a change to flows, specs, docs or tests; not after one to the app\'s code, its assets or an .env file (issue #21)', () => {
  const dir = tmpDir('amk-app-hash-');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  write(dir, '.gitignore', '.env\n');
  write(dir, 'package.json', JSON.stringify({ name: 'a', version: '1.0.0' }));
  write(dir, 'src/App.tsx', 'export {};\n');
  write(dir, '.env', 'API_URL=https://qa.example.com\n');
  // a linked folder (the kit links .claude/skills to .agents/skills) counts by where it points
  fs.mkdirSync(path.join(dir, '.agents/skills'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.symlinkSync('../.agents/skills', path.join(dir, '.claude/skills'));
  assert.strictEqual(nativeHash(dir), nativeHash(dir));
  const first = appHash(dir);
  for (const [f, text] of [['.maestro/home.yaml', '- launchApp\n'], ['.maestro/.amk-known-failures', 'home\tx\n'], ['specs/a/spec.md', '# a\n'], ['docs/amk/tech.md', 'x\n'], ['README.md', 'x\n'],
    ['src/__tests__/App.test.tsx', 'test()\n'], ['src/home.spec.ts', 'x\n'], ['.amk/evidence/run/.flows', 'x\n'], ['release-notes/1.0.md', 'x\n']]) write(dir, f, text);
  assert.strictEqual(appHash(dir), first, 'nothing a build reads');
  for (const [f, text] of [['src/App.tsx', 'export const changed = 1;\n'], ['src/assets/logo.png', 'png'], ['.env', 'API_URL=https://staging.example.com\n'], ['package.json', JSON.stringify({ name: 'a', version: '1.0.1' })]]) {
    const before = appHash(dir);
    write(dir, f, text);
    assert.notStrictEqual(appHash(dir), before, f);
  }
});
