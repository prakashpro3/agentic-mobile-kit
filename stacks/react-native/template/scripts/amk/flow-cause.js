#!/usr/bin/env node
// Where a device flow failed, so a check can tell the change's failures from the rest. The step Maestro says failed
// (verify.sh's why: 'at "<step>": <what Maestro said>') looks for something; where the flow has it:
//   setup     only in its steps before its first "# Scenario" comment, or only in subflows it runs there (logging in,
//             the test data, the device): the data, the test account or the device, not the change
//   scenario  in a scenario's steps, or nowhere this can tell (a flow without "# Scenario" comments, the app's launch)
//   known     .maestro/.amk-known-failures has this flow failing at this step, the flow as it is now: it fails on the
//             base branch too (m-test adds it once that's shown)
// Usage: node scripts/amk/flow-cause.js <flow file> "<why>"              prints <cause>\t<step>[\t<since>]
//        node scripts/amk/flow-cause.js known <flow file> "<why>" [note]  adds it to .maestro/.amk-known-failures
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const KNOWN = '.maestro/.amk-known-failures';
const read = f => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } };
const stepOf = why => ((/^at "(.*)"(?:: [\s\S]*)?$/.exec(why || '') || [])[1] || why || '').replace(/\s+/g, ' ').trim();
const hashOf = text => crypto.createHash('sha1').update(text || '').digest('hex').slice(0, 12);
// what a step looks for: its ids, else its quoted texts ("Tap on id: save", 'Assert that "Leads" is visible')
const keysOf = step => {
  const ids = [...step.matchAll(/\bid: "?([^\s",]+)"?/g)].map(m => m[1]);
  return ids.length ? ids : [...step.matchAll(/"([^"]+)"/g)].map(m => m[1]).filter(k => k.length > 1);
};
// the lines of a flow that are steps (no comments), with their numbers
const steps = text => text.split('\n').map((l, i) => [i, l]).filter(([, l]) => !/^\s*#/.test(l));
const subflowsOf = (file, text) => [...text.matchAll(/^(\s*)-?\s*(?:runFlow|file):\s*['"]?([^'"\s#{}]+\.ya?ml)/gm)]
  .map(m => ({ at: text.slice(0, m.index).split('\n').length - 1, file: path.resolve(path.dirname(file), m[2]) }));

function cause(file, why) {
  const step = stepOf(why);
  const text = read(file) || '';
  const known = (read(KNOWN) || '').split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split('\t'))
    .find(([name, s, hash]) => name === path.basename(file, path.extname(file)) && s === step && hash === hashOf(text));
  if (known) return ['known', step, `${known[3] || ''}${known[4] ? ` on ${known[4]}` : ''}`];
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^\s*#\s*scenario\b/i.test(l));
  const keys = keysOf(step);
  if (start < 0 || !keys.length) return ['scenario', step];
  const has = (body, k) => body.includes(k);
  const at = steps(text).filter(([, l]) => keys.some(k => has(l, k))).map(([i]) => i);
  if (at.some(i => i > start)) return ['scenario', step];
  if (at.length) return ['setup', step];
  // only in a subflow: one the flow runs before its first scenario is setup
  const subs = subflowsOf(file, text).filter(s => keys.some(k => has(read(s.file) || '', k)));
  if (subs.length && subs.every(s => s.at < start)) return ['setup', step];
  return ['scenario', step];
}

const [cmd, ...args] = process.argv.slice(2);
if (require.main !== module) {
  // required by a test
} else if (cmd === 'known') {
  const [file, why, note = ''] = args;
  const text = read(file);
  if (text === null || !why) { console.error('Usage: node scripts/amk/flow-cause.js known <flow file> "<why>" [note]'); process.exit(2); }
  let base = '';
  try {
    const ref = execFileSync(process.execPath, [path.join(__dirname, 'baseline.js'), 'base'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    base = `${ref} ${execFileSync('git', ['rev-parse', '--short', ref], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()}`;
  } catch {}
  const name = path.basename(file, path.extname(file));
  const step = stepOf(why);
  const kept = (read(KNOWN) || '# A flow that fails on the base branch too, at this step (verify.sh reports it as known, not as this change\'s):\n# flow, step, the flow\'s fingerprint, since, base, note. It stops counting once the flow changes\n')
    .split('\n').filter(l => l && !l.startsWith(`${name}\t${step}\t`));
  fs.mkdirSync(path.dirname(KNOWN), { recursive: true });
  fs.writeFileSync(KNOWN, `${[...kept, [name, step, hashOf(text), new Date().toISOString().slice(0, 10), base, note.replace(/[\t\n]/g, ' ')].join('\t')].join('\n')}\n`);
  console.log(`${KNOWN}: ${name} fails at "${step}" on ${base || 'the base branch'} too`);
} else if (cmd && args.length) {
  console.log(cause(cmd, args[0]).join('\t'));
} else {
  console.error('Usage: node scripts/amk/flow-cause.js <flow file> "<why>" | known <flow file> "<why>" [note]');
  process.exit(2);
}
module.exports = { cause, stepOf, keysOf };
