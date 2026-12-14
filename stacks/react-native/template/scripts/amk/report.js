#!/usr/bin/env node
// A device check's report, from its evidence folder (.amk/evidence/<label>/): report.md for people (each screen, its
// flows, passed or failed and why, and their screenshots) and junit.xml for CI. --summary prints a short Markdown
// table instead, for a CI job's summary. verify.sh runs it after each device check, and builds it from what's on disk,
// so devices and parts checked at the same time all end up in it: each screen's flows are in <screen>/.flows (or
// <screen>/part-<k>/.flows), a line each: name, passed, failed or flaky (it passed when run again), why it failed, its
// screenshots, the screen when it failed, a flaky one's first log, and where a failure was (flow-cause.js): at a scenario
// step, at its setup (the data, the test account or the device), the device, the flow itself, or known (the base branch
// fails it too, which doesn't fail the check). A flow that didn't run is "blocked": its test data, or the setup step
// the flows before it failed at.
// --issue <run URL> (the nightly e2e run, in CI): an issue for the flows that failed twice (flaky ones passed the second
// time), or a comment on the one still open, with what failed and the run's link (its screenshots are an artifact
// there): no agent, no paths on the machine or device IDs. --issue-text prints that issue instead of opening it.
// Usage: node scripts/amk/report.js <evidence folder> [--summary | --issue <run URL> | --issue-text <run URL>]
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [dir, mode, runUrl] = process.argv.slice(2);
const ISSUE = 'Nightly e2e: flows fail';
// the nightly issue: its text, then opened, or a comment on the one already open
function issue(lines) {
  const { redact } = require('./redact.js');
  const body = redact([...lines, '', runUrl ? `The run, with each flow's screenshots and logs as an artifact: ${runUrl}` : '',
    '', 'A flow that failed once and then passed is flaky: it\'s in the run\'s summary, not here.'].join('\n'))
    .replace(/(?:\/(?:Users|home|private|var|tmp|opt)\/|[A-Za-z]:\\)[^\s'"`)]*/g, '<path>').replace(/\bemulator-\d+\b|\b[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\b/gi, '<device>');
  if (mode === '--issue-text') { console.log(`${ISSUE}\n\n${body}`); process.exit(0); }
  const gh = (...a) => spawnSync('gh', a, { encoding: 'utf8' });
  let open = [];
  try { open = JSON.parse(gh('issue', 'list', '--state', 'open', '--search', `"${ISSUE}" in:title`, '--json', 'number,title').stdout).filter(i => i.title === ISSUE); } catch {}
  const r = open.length ? gh('issue', 'comment', String(open[0].number), '--body', body) : gh('issue', 'create', '--title', ISSUE, '--body', body);
  console.log(r.status === 0 ? `${open.length ? 'commented on' : 'opened'} the issue "${ISSUE}"` : `couldn't open the issue: ${(r.stderr || '').trim()}`);
  process.exit(r.status === 0 ? 0 : 1);
}
if (/^--issue/.test(mode || '') && (!dir || !fs.existsSync(dir))) issue(['The nightly e2e run failed before any flow ran: the build, or the emulator. Its log says why.']);
if (!dir || !fs.existsSync(dir)) {
  console.error('usage: node scripts/amk/report.js <evidence folder> [--summary]');
  process.exit(2);
}
const label = path.basename(path.resolve(dir));
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

// the screens: <screen>/.flows, and <screen>/part-<k>/.flows for a device's flows split in parts
const screens = [];
for (const s of fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort()) {
  for (const sub of ['', ...(fs.readdirSync(path.join(dir, s)).filter(p => /^part-\d+$/.test(p)).sort())]) {
    const text = read(path.join(dir, s, sub, '.flows'));
    if (text === null) continue;
    // what the view trees showed on Android: flow, screenshot, problem, element (a11y.js)
    const a11y = (read(path.join(dir, s, sub, '.a11y')) || '').split('\n').filter(Boolean).map(l => l.split('\t'));
    const flows = text.split('\n').filter(Boolean).map(l => {
      const [name, result, why, shots, shot, log, cause] = l.split('\t');
      const passed = result === 'passed' || result === 'flaky';
      return { name, passed, flaky: result === 'flaky', blocked: result === 'blocked', known: !passed && cause === 'known', cause: passed ? '' : cause || 'scenario',
        why: why || '', shots: (shots || '').split(',').filter(Boolean), shot: shot || '', log: log || '',
        a11y: a11y.filter(x => x[0] === name).map(([, at, problem, element]) => ({ at, problem, element })) };
    });
    screens.push({ name: sub ? `${s} (${sub.replace('-', ' ')})` : s, dir: sub ? `${s}/${sub}` : s, flows });
  }
}
const all = screens.flatMap(s => s.flows);
// what fails the check: a failed or blocked flow, not a known one (the base branch fails it too)
const failed = all.filter(f => !f.passed && !f.known);
const flaky = all.filter(f => f.flaky);
const counts = s => `${s.flows.filter(f => f.passed).length}/${s.flows.length}`;
// what didn't pass, by where it failed: the change's most likely first
const CAUSES = [
  ['scenario', 'failed at a scenario step', 'the change\'s, most likely: fix it, or the flow if the change was meant'],
  ['setup', 'couldn\'t set up (data, account or device)', 'a step before its scenarios failed: the test data, the test account or the device, not the change. Reset the data (.amk-test), or check the device'],
  ['data', 'not run (test data)', '.amk-test\'s preflight or the flow\'s reset failed: set the test data up, then run them again'],
  ['device', 'lost the device', 'the device went offline or away: check again with fewer devices open'],
  ['flow', 'not a valid flow', 'Maestro can\'t read it: fix the flow'],
  ['known', 'known on the base branch', 'the base branch fails it at the same step too (.maestro/.amk-known-failures): not this change\'s, and not counted as a failure'],
];
const causeOf = f => (f.blocked && f.cause !== 'data' ? 'setup' : f.cause);
const byCause = CAUSES.map(([key, label, what]) => ({ key, label, what, flows: all.filter(f => !f.passed && causeOf(f) === key) })).filter(c => c.flows.length);
const table = ['| Screen | Flows passed | Screenshots |', '|---|---|---|',
  ...screens.map(s => `| ${s.name} | ${counts(s)}${s.flows.every(f => f.passed || f.known) ? '' : ' ✗'}${s.flows.some(f => f.flaky) ? ` (${s.flows.filter(f => f.flaky).length} flaky)` : ''} | ${s.flows.reduce((n, f) => n + f.shots.length, 0)} |`)];
const warned = all.reduce((n, f) => n + f.a11y.length, 0);
const headline = `${all.filter(f => f.passed).length} of ${all.length} flows passed on ${screens.length} screen${screens.length === 1 ? '' : 's'}${byCause.length ? `; ${byCause.map(c => `${c.flows.length} ${c.label}`).join(', ')}` : ''}${flaky.length ? `, ${flaky.length} flaky` : ''}${warned ? `, ${warned} accessibility warning${warned === 1 ? '' : 's'}` : ''}`;
const screenOf = f => screens.find(s => s.flows.includes(f));
const flakyLine = f => `it failed${f.why ? ` ${f.why}` : ''} the first time, then passed`;

if (/^--issue/.test(mode || '')) {
  issue([`${headline}. These failed twice:`, '', ...failed.map(f => `- ${screenOf(f).name}: ${f.name}${f.why ? `, failed ${f.why}` : ''}`)]);
}
if (mode === '--summary') {
  console.log([`### Device checks: ${label}`, '', headline, '', ...table, '',
    ...failed.map(f => `- ✗ ${screenOf(f).name}: ${f.name}${f.why ? `, failed ${f.why}` : ''}`),
    ...flaky.map(f => `- ⚠ ${screenOf(f).name}: ${f.name} is flaky: ${flakyLine(f)}`)].join('\n'));
  process.exit(0);
}

// a path inside the evidence folder, for a link from report.md, which sits in it
const link = p => p.split('/').map(encodeURIComponent).join('/');
// the screenshots that differ from the approved ones (shots.js compare): screen, name, changed or new, how, path
const looks = (read(path.join(dir, '.shots')) || '').split('\n').filter(Boolean).map(l => l.split('\t')).filter(r => r[2] !== 'same');
const lookLine = looks.length ? [`Screenshots to look at, as they differ from the approved ones: ${looks.map(r => `${r[4]} (${r[2]}${r[3] ? `, ${r[3]}` : ''})`).join(', ')}`, ''] : [];
// a run with verify.sh --mock: the app's mock API answered, not the backend
// the test backend and account the flows ran against (.amk-test's env command), per platform
const envs = fs.readdirSync(dir).filter(n => /^\.env-/.test(n)).map(n => [n.slice(5), (read(path.join(dir, n)) || '').trim()]).filter(([, e]) => e);
const envLine = envs.length ? [`Test environment: ${[...new Set(envs.map(([, e]) => e))].length === 1 ? envs[0][1] : envs.map(([p, e]) => `${p}: ${e}`).join('; ')}.`, ''] : [];
const causeLines = byCause.length ? ['## What didn\'t pass, by cause', '', ...byCause.flatMap(c => [`**${c.flows.length} ${c.label}:** ${c.what}.`, '',
  ...c.flows.map(f => `- ${screenOf(f).name}: ${f.name}${f.why ? `, ${f.blocked ? f.why : `failed ${f.why}`}` : ''}`), ''])] : [];
const apiLine = fs.existsSync(path.join(dir, '.mock')) ? ['API: mock. The app\'s mock mode answered (.amk-mock), not the backend: a pass here is "passed (mock API)".', ''] : [];
const md = [`# Device checks: ${label}`, '', `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · ${headline}`, '', ...envLine, ...apiLine, ...lookLine, ...causeLines, ...table];
for (const s of screens) {
  md.push('', `## ${s.name}`);
  for (const f of s.flows) {
    md.push('', `### ${f.flaky ? '⚠' : f.passed ? '✓' : f.known ? '○' : '✗'} ${f.name}${f.flaky ? ' (flaky)' : f.known ? ' (known on the base branch)' : f.blocked ? ' (not run)' : ''}`);
    if (f.flaky) {
      md.push('', `Flaky: ${flakyLine(f)}. Not a failure, but fix it (a race, or a wait too short). The first try's log: [${f.log}](${link(f.log)})${f.shot ? ` · [the screen when it failed](${link(f.shot)})` : ''}`);
    }
    if (f.blocked) md.push('', `Not run: ${f.why}.`);
    else if (!f.passed) {
      md.push('', `${f.known ? 'Fails on the base branch too, ' : ''}Failed${f.why ? ` ${f.why}` : ''}. Log: [${s.dir}/${f.name}.log](${link(`${s.dir}/${f.name}.log`)})${f.shot ? ` · [the screen when it failed](${link(f.shot)})` : ''}`);
    }
    if (f.shots.length) md.push('', f.shots.map(p => `<img src="${link(p)}" width="180" alt="${path.basename(p, '.png')}" title="${path.basename(p, '.png')}">`).join(' '));
    if (f.a11y.length) md.push('', 'Accessibility, from the screen\'s view tree:', '', ...f.a11y.map(x => `- ${x.at}: ${x.element}: ${x.problem}`));
  }
}
fs.writeFileSync(path.join(dir, 'report.md'), `${md.join('\n')}\n`);

const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
fs.writeFileSync(path.join(dir, 'junit.xml'), [
  '<?xml version="1.0" encoding="UTF-8"?>',
  `<testsuites name="${xml(label)}" tests="${all.length}" failures="${failed.length}">`,
  ...screens.flatMap(s => [
    `  <testsuite name="${xml(s.name)}" tests="${s.flows.length}" failures="${s.flows.filter(f => !f.passed && !f.known).length}">`,
    ...s.flows.map(f => (f.flaky ? `    <testcase classname="${xml(s.name)}" name="${xml(f.name)}"><system-out>${xml(`flaky: ${flakyLine(f)}`)}</system-out></testcase>`
      : f.passed ? `    <testcase classname="${xml(s.name)}" name="${xml(f.name)}"/>`
      : f.known ? `    <testcase classname="${xml(s.name)}" name="${xml(f.name)}"><skipped message="${xml(`known: fails on the base branch too ${f.why}`)}"/></testcase>`
      : `    <testcase classname="${xml(s.name)}" name="${xml(f.name)}"><failure message="${xml(`${(CAUSES.find(c => c[0] === causeOf(f)) || [])[1] || 'failed'}: ${f.why || 'failed'}`)}"/></testcase>`)),
    '  </testsuite>',
  ]),
  '</testsuites>', '',
].join('\n'));
console.log(`${headline}: ${path.join(dir, 'report.md')}`);
