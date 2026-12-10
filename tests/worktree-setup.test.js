// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const tmpDir = require('./tmp');

const AMK = path.join(__dirname, '../stacks/react-native/template/scripts/amk');
const skip = process.platform === 'win32' && 'needs sh and symbolic links';
const write = (dir, f, text, mode) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text, mode ? { mode } : undefined); };
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, stdio: 'ignore' });
const run = (dir, script, ...args) => spawnSync('sh', [`scripts/amk/${script}`, ...args], { cwd: dir, encoding: 'utf8' });
// an app in git with the kit's two scripts; install-deps.sh and pod-install.sh are stand-ins that say they ran
function repo() {
  const dir = tmpDir('amk-worktree-');
  for (const f of ['worktree-setup.sh', 'ios-build.sh']) write(dir, `scripts/amk/${f}`, fs.readFileSync(path.join(AMK, f)));
  write(dir, 'scripts/amk/install-deps.sh', 'mkdir -p node_modules && echo installed > node_modules/.installed && echo "install-deps ran"\n');
  write(dir, 'scripts/amk/pod-install.sh', 'cp ios/Podfile.lock ios/Pods/Manifest.lock 2> /dev/null || { mkdir -p ios/Pods && cp ios/Podfile.lock ios/Pods/Manifest.lock; }\necho "pod-install ran"\n');
  write(dir, 'package.json', '{"name":"app","dependencies":{"react-native":"0.88.2"}}\n');
  write(dir, 'yarn.lock', 'react-native@0.88.2\n');
  write(dir, '.gitignore', 'node_modules/\n.amk/\nios/Pods/\n');
  write(dir, 'node_modules/react-native/package.json', '{}');
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'app');
  return dir;
}

test('worktree-setup.sh: a worktree\'s node_modules linked to the main checkout\'s becomes its own copy (the same dependencies), else its own install; never half-made (issue #20)', { skip }, () => {
  const main = repo();
  git(main, 'worktree', 'add', '-q', '-b', 'wt', '.claude/worktrees/wt');
  const wt = path.join(main, '.claude/worktrees/wt');
  fs.symlinkSync(path.join(main, 'node_modules'), path.join(wt, 'node_modules'));
  let r = run(wt, 'worktree-setup.sh');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /node_modules: a copy of the main checkout's \(the same dependencies\)/);
  assert.ok(!fs.lstatSync(path.join(wt, 'node_modules')).isSymbolicLink(), 'a folder of its own');
  assert.ok(fs.existsSync(path.join(wt, 'node_modules/react-native/package.json')), 'with what the main checkout\'s has');
  assert.ok(!fs.existsSync(path.join(wt, '.amk/node_modules-copy')), 'no copy left half-made');
  assert.match(run(wt, 'worktree-setup.sh').stdout, /node_modules is this folder's own already/, 'run again: left as it is');
  // a library change: the dependencies differ, so it installs its own
  fs.rmSync(path.join(wt, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.join(main, 'node_modules'), path.join(wt, 'node_modules'));
  write(wt, 'yarn.lock', 'react-native@0.88.2\nreact-native-camera@5.0.0\n');
  r = run(wt, 'worktree-setup.sh');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /installing this folder's dependencies, which differ from the main checkout's\ninstall-deps ran/);
  assert.ok(!fs.lstatSync(path.join(wt, 'node_modules')).isSymbolicLink());
});

test('worktree-setup.sh pods: installed when there are none, when they don\'t match Podfile.lock or point outside the folder, never against a linked node_modules; ios-build.sh says so before building (issue #20)', { skip: process.platform !== 'darwin' && 'the pods are for iOS, on a Mac' }, () => {
  const dir = repo();
  write(dir, 'ios/Podfile', "platform :ios, '15.1'\n");
  write(dir, 'ios/Podfile.lock', 'PODFILE CHECKSUM: a\n');
  // none yet
  let r = run(dir, 'worktree-setup.sh', 'pods');
  assert.match(r.stdout, /installing the iOS pods: there are none yet\npod-install ran/);
  // in step: nothing to do
  r = run(dir, 'worktree-setup.sh', 'pods');
  assert.strictEqual(r.stdout, '');
  // out of step with Podfile.lock (CocoaPods' own check, which would fail the build minutes in)
  write(dir, 'ios/Pods/Manifest.lock', 'PODFILE CHECKSUM: b\n');
  assert.match(run(dir, 'worktree-setup.sh', 'pods').stdout, /installing the iOS pods: they don't match ios\/Podfile\.lock/);
  // made while node_modules was a link: its sources outside this folder
  write(dir, 'ios/Pods/Pods.xcodeproj/project.pbxproj', 'path = ../../node_modules/react-native-screens; sourceTree = "<group>";\n');
  assert.strictEqual(run(dir, 'worktree-setup.sh', 'pods').stdout, '', 'inside the folder: in step');
  write(dir, 'ios/Pods/Pods.xcodeproj/project.pbxproj', 'path = ../../../../../node_modules/react-native-screens; sourceTree = "<group>";\n');
  assert.match(run(dir, 'worktree-setup.sh', 'pods').stdout, /installing the iOS pods: they point outside this folder \(made while node_modules was a link\)/);
  // never against a link, which would point them outside again
  write(dir, 'ios/Pods/Manifest.lock', 'PODFILE CHECKSUM: b\n');
  const elsewhere = tmpDir.track(`${dir}-deps`);
  fs.renameSync(path.join(dir, 'node_modules'), elsewhere);
  fs.symlinkSync(elsewhere, path.join(dir, 'node_modules'));
  r = run(dir, 'worktree-setup.sh', 'pods');
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /node_modules is a link, which pods mustn't be made against: run sh scripts\/amk\/worktree-setup\.sh/);
  // the iOS build says so before it starts, rather than minutes in
  r = run(dir, 'ios-build.sh');
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /^ios-build: node_modules is a link \(.*-deps\), which Xcode's JavaScript bundle step can't build from: run sh scripts\/amk\/worktree-setup\.sh/m);
});
