// A stand-in for React Native Directory's API and the npm registry, for tests of scripts/amk/libraries.js. It runs as a
// process of its own (a check run with spawnSync blocks the test's own event loop), prints its port, and ends when its
// input closes. Directory at http://127.0.0.1:<port>, npm at http://127.0.0.1:<port>/npm
'use strict';
const http = require('http');

const now = Date.now();
const ago = months => new Date(now - months * 30.44 * 864e5).toISOString();
const lib = (npmPkg, o = {}) => ({
  npmPkg, ios: o.ios ?? true, android: o.android ?? true, unmaintained: o.unmaintained,
  github: { newArchitecture: o.newArch ?? true, hasNativeCode: o.native ?? true, isArchived: o.archived ?? false, configPlugin: o.plugin ?? false,
    license: { spdxId: 'MIT' }, stats: { pushedAt: o.pushed ?? ago(1) } },
  npm: { downloads: o.downloads ?? 1000, latestReleaseDate: o.released ?? o.pushed ?? ago(1) }, score: o.score ?? 50,
});
// in the directory's own order (how well each matches)
const LIBRARIES = [
  lib('react-native-old-haptics', { newArch: false, pushed: ago(30), score: 70 }),
  lib('react-native-haptic-feedback', { downloads: 3500000, score: 40 }),
  lib('react-native-ios-haptics', { android: false, score: 30 }),
  lib('expo-haptics', { downloads: 36000000, score: 90, plugin: true }),
  lib('react-native-archived-haptics', { archived: true }),
  lib('haptic-js', { native: false, newArch: false }),
];
const LISTED = { 'react-native-camera': { unmaintained: true, newArchitecture: 'untested' }, 'react-native-haptic-feedback': { newArchitecture: 'supported' }, 'react-native-old-haptics': { newArchitecture: 'unsupported' } };
const NPM = {
  'left-pad': { 'dist-tags': { latest: '1.3.0' }, modified: ago(2), versions: { '1.3.0': { deprecated: 'use String.prototype.padStart()' } } },
  'tiny-old': { 'dist-tags': { latest: '0.1.0' }, modified: ago(40), versions: { '0.1.0': {} } },
  '@scope/fresh': { 'dist-tags': { latest: '2.0.0' }, modified: ago(1), versions: { '2.0.0': {} } },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/api/libraries') {
    const q = (url.searchParams.get('search') || '').toLowerCase();
    const found = LIBRARIES.filter(l => l.npmPkg.includes(q.split(' ')[0]) && !l.unmaintained);
    return send(200, { libraries: found, total: found.length });
  }
  if (url.pathname === '/api/libraries/check' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => send(200, Object.fromEntries(JSON.parse(body).packages.filter(p => LISTED[p]).map(p => [p, LISTED[p]]))));
    return undefined;
  }
  if (url.pathname.startsWith('/npm/')) {
    const name = decodeURIComponent(url.pathname.slice(5));
    return NPM[name] ? send(200, NPM[name]) : send(404, { error: 'Not found' });
  }
  return send(404, {});
});
server.listen(0, '127.0.0.1', () => process.stdout.write(`${server.address().port}\n`));
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
