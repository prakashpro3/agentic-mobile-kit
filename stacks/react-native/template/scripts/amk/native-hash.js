#!/usr/bin/env node
// A fingerprint of what makes an app's native side: ios/ and android/ (the files git sees, not their build output), the
// dependencies (package.json's, the lockfile, patches/), Expo's app config and local modules. The same fingerprint as
// a debug build's means only JavaScript changed since, which that build loads from Metro without being built again
// (verify.sh --debug). Changes that only might be native (a version bump, a JS-only library) count, as a rebuild is
// the safe side.
// With "app": what the whole app is built from, its JavaScript too: every file git sees but those no build reads
// (flows, specs, docs, tests), and the .env files git ignores (hashed with the rest, never shown). The same as the last
// check build's means nothing changed but flows, specs or tests, and verify.sh checks that build again
// Usage: node scripts/amk/native-hash.js [app] (in the app's folder)
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const NATIVE = ['ios', 'android', 'package.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'patches',
  'app.json', 'app.config.js', 'app.config.ts', 'modules', 'react-native.config.js'];

const NOT_BUILT = /^(\.maestro|\.amk|specs|docs|release-notes|\.github|e2e)\/|(^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$|\.md$/;

const listed = (root, paths) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...paths], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 })
  .split('\n').filter(f => f && fs.existsSync(`${root}/${f}`));

function nativeHash(root = process.cwd()) { return hashOf(root, listed(root, NATIVE), true); }

function appHash(root = process.cwd()) {
  const env = fs.readdirSync(root).filter(f => /^\.env/.test(f) && fs.statSync(`${root}/${f}`).isFile());
  return hashOf(root, [...listed(root, []).filter(f => !NOT_BUILT.test(f)), ...env], false);
}

function hashOf(root, files, depsOnly) {
  const h = crypto.createHash('sha1');
  for (const f of [...new Set(files)].sort()) {
    // a link counts by where it points (a linked folder, such as .claude/skills, isn't read), and only files count
    const st = fs.lstatSync(`${root}/${f}`);
    if (!st.isFile() && !st.isSymbolicLink()) continue;
    let text = st.isSymbolicLink() ? `-> ${fs.readlinkSync(`${root}/${f}`)}` : fs.readFileSync(`${root}/${f}`);
    // package.json: its dependencies, not its scripts or version
    if (depsOnly && f === 'package.json') {
      try { const p = JSON.parse(text); text = JSON.stringify([p.dependencies, p.devDependencies, p.resolutions, p.overrides, p.expo]); } catch {}
    }
    h.update(`${f}\0`).update(text).update('\0');
  }
  return h.digest('hex');
}

if (require.main === module) console.log(process.argv[2] === 'app' ? appHash() : nativeHash());
module.exports = { nativeHash, appHash };
