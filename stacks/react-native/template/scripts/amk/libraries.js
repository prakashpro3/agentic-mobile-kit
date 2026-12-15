#!/usr/bin/env node
// Libraries for what React Native doesn't do itself, judged by React Native Directory (reactnative.directory), never by
// memory. A library fits when it covers the app's platforms (iOS and Android), supports the New Architecture (one with
// native code), isn't marked unmaintained or archived, and changed in the last 12 months (its code or a release).
// docs/amk/react-native.md (Libraries and native code) says how to choose, and that the app's own native code comes only
// when none fits, once the user approves it.
// Usage: node scripts/amk/libraries.js search <a word or two>        candidates, the ones that fit first
//        node scripts/amk/libraries.js check [<package>…]          the dependencies this branch adds or upgrades (against
//            the base, as rn-check finds it), or those named. One the directory doesn't list (most JavaScript-only ones)
//            is judged by its npm release. Exit 1 when one doesn't fit, 3 when the directory didn't answer
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const DIRECTORY = (process.env.AMK_RN_DIRECTORY || 'https://reactnative.directory').replace(/\/$/, '');
const NPM = (process.env.AMK_NPM_REGISTRY || 'https://registry.npmjs.org').replace(/\/$/, '');
const MONTHS = 12;
const root = process.cwd();
const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return {}; } })();
const expo = Boolean((pkg.dependencies || {}).expo);
// the platforms the app has: its native folders (Expo makes both)
const PLATFORMS = { ios: 'iOS', android: 'Android' };
const GUIDE = expo ? 'docs/amk/expo.md' : 'docs/amk/react-native.md';
const platforms = expo ? ['ios', 'android'] : Object.keys(PLATFORMS).filter(p => fs.existsSync(path.join(root, p)));
if (!platforms.length) platforms.push('ios', 'android');

const offline = why => {
  console.log(`libraries: React Native Directory didn't answer (${why}): check the libraries on https://reactnative.directory by hand`);
  process.exit(3);
};
async function get(url, options = {}) {
  let res;
  try { res = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) }); } catch (e) { return offline(e.cause?.code || e.name || e.message); }
  if (res.status === 404) return null;
  if (!res.ok) return offline(`HTTP ${res.status}`);
  return res.json();
}
const recent = date => Boolean(date) && Date.now() - new Date(date).getTime() <= MONTHS * 30.44 * 864e5;
const day = date => String(date).slice(0, 10);
const many = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

// a directory entry: what it has, and what keeps it from fitting
function judge(x) {
  const g = x.github || {};
  const last = [g.stats?.pushedAt, x.npm?.latestReleaseDate].filter(Boolean).sort().pop();
  const newArch = x.newArchitecture === true || x.newArchitecture === 'supported' || g.newArchitecture === true;
  const misses = [];
  for (const p of platforms) if (!x[p]) misses.push(`no ${PLATFORMS[p]}`);
  if (!newArch && g.hasNativeCode !== false) misses.push('no New Architecture');
  if (x.unmaintained) misses.push('unmaintained');
  if (g.isArchived) misses.push('archived');
  if (!recent(last)) misses.push(last ? `no change since ${day(last)}` : 'no release date');
  const has = [platforms.filter(p => x[p]).map(p => PLATFORMS[p]).join(' and '), newArch && 'New Architecture',
    g.hasNativeCode === false && 'JavaScript only', last && `changed ${day(last)}`, x.npm?.downloads && `${many(x.npm.downloads)} downloads a month`,
    x.score !== undefined && `score ${x.score}`, g.license?.spdxId, expo && g.configPlugin && 'config plugin'].filter(Boolean);
  return { name: x.npmPkg, misses, has };
}
const say = f => console.log(`${f.misses.length ? '✗' : '✓'} ${f.name} (${f.has.join(', ')})${f.misses.length ? `: ${f.misses.join(', ')}` : ''}`);

async function search(words) {
  if (!words) { console.log('libraries: search what? node scripts/amk/libraries.js search <what it should do>'); process.exit(2); }
  const found = await get(`${DIRECTORY}/api/libraries?search=${encodeURIComponent(words)}&limit=20`);
  const all = ((found && found.libraries) || []).map(judge);
  // the ones that fit first, in an Expo app Expo's own modules first, each in the directory's order (how well it matches)
  const rank = f => (f.misses.length ? 2 : 0) + (expo && f.name.startsWith('expo-') ? 0 : 1);
  all.sort((a, b) => rank(a) - rank(b));
  console.log(`libraries for "${words}" on React Native Directory (unmaintained ones left out), for ${platforms.map(p => PLATFORMS[p]).join(' and ')}:`);
  if (!all.length) console.log('  none found: try a word or two for what it does (haptic, camera, biometric)');
  all.slice(0, 8).forEach(say);
  if (!all.some(f => !f.misses.length)) {
    console.log(`None fits: tell the user before writing native code, and write it only once they approve (${GUIDE}, Libraries and native code)`);
  }
}

// the dependencies added or upgraded since the base (rn-check's base: baseline.js), or since the last commit
function changedDeps() {
  const git = (...a) => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
  const found = spawnSync(process.execPath, [path.join(__dirname, 'baseline.js'), 'base'], { cwd: root, encoding: 'utf8' });
  const ref = found.status === 0 ? found.stdout.trim() : '';
  const sha = ((ref && git('merge-base', 'HEAD', ref)) || git('rev-parse', '--verify', '--quiet', 'HEAD')).trim();
  let before = {};
  try { before = JSON.parse(git('show', `${sha}:package.json`)).dependencies || {}; } catch {}
  const now = pkg.dependencies || {};
  return Object.keys(now).filter(n => before[n] !== now[n]);
}

async function check(names) {
  if (!names.length) { console.log('libraries: no dependency added or upgraded since the base'); return 0; }
  const listed = (await get(`${DIRECTORY}/api/libraries/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packages: names }) })) || {};
  let misses = 0;
  for (const name of names) {
    let f;
    if (listed[name]?.unmaintained) f = { name, has: ['React Native Directory'], misses: ['unmaintained'] };
    else if (listed[name]) {
      const found = await get(`${DIRECTORY}/api/libraries?search=${encodeURIComponent(name)}&limit=10`);
      const x = ((found && found.libraries) || []).find(l => l.npmPkg === name);
      f = x ? judge(x) : { name, has: ['React Native Directory'], misses: listed[name].newArchitecture === 'supported' ? [] : [`New Architecture ${listed[name].newArchitecture || 'unknown'}`] };
    } else {
      // not in the directory: its npm release (the short form of the registry's document)
      const meta = await get(`${NPM}/${name.replace('/', '%2F')}`, { headers: { Accept: 'application/vnd.npm.install-v1+json' } });
      const latest = meta && meta['dist-tags'] && meta['dist-tags'].latest;
      const deprecated = latest && meta.versions && meta.versions[latest] && meta.versions[latest].deprecated;
      f = { name, has: ['not in React Native Directory', meta && meta.modified && `released ${day(meta.modified)}`].filter(Boolean),
        misses: !meta ? ['not on npm'] : [deprecated && `deprecated: ${String(deprecated).slice(0, 120)}`, !recent(meta.modified) && `no release since ${day(meta.modified)}`].filter(Boolean) };
    }
    if (f.misses.length) misses++;
    say(f);
  }
  if (misses) console.log(`${misses} of ${names.length} don't fit a maintained library (${GUIDE}, Libraries and native code): replace them, or tell the user why one stays`);
  return misses ? 1 : 0;
}

if (require.main === module) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'search') search(rest.join(' ').trim());
  else if (cmd === 'check') check(rest.length ? rest : changedDeps()).then(code => process.exit(code));
  else { console.log('Usage: node scripts/amk/libraries.js search <what it should do> | check [<package>…]'); process.exit(2); }
}
module.exports = { judge };
