#!/usr/bin/env node
// A fingerprint of what makes an app's native side: ios/ and android/ (the files git sees, not their build output), the
// dependencies (package.json's, the lockfile, patches/), Expo's app config and local modules. The same fingerprint as
// a debug build's means only JavaScript changed since, which that build loads from Metro without being built again
// (verify.sh --debug). Changes that only might be native (a version bump, a JS-only library) count, as a rebuild is
// the safe side.
// Usage: node scripts/amk/native-hash.js (in the app's folder)
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const NATIVE = ['ios', 'android', 'package.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'patches',
  'app.json', 'app.config.js', 'app.config.ts', 'modules', 'react-native.config.js'];

function nativeHash(root = process.cwd()) {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...NATIVE], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 })
    .split('\n').filter(f => f && fs.existsSync(`${root}/${f}`)).sort();
  const h = crypto.createHash('sha1');
  for (const f of [...new Set(files)]) {
    let text = fs.readFileSync(`${root}/${f}`);
    // package.json: its dependencies, not its scripts or version
    if (f === 'package.json') {
      try { const p = JSON.parse(text); text = JSON.stringify([p.dependencies, p.devDependencies, p.resolutions, p.overrides, p.expo]); } catch {}
    }
    h.update(`${f}\0`).update(text).update('\0');
  }
  return h.digest('hex');
}

if (require.main === module) console.log(nativeHash());
module.exports = { nativeHash };
