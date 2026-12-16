#!/usr/bin/env node
// The kit's eval suite: checks that ran by hand in live sessions, as scripted cases (cases.js). Each case runs Claude Code
// without a chat window (claude -p, stream-json) in its own copy of a scratch app this script made and set up with the
// kit, with a clean environment, the project's settings only and exactly the tools the case allows, then checks the files
// written and the tool calls made. It reports each case's result, time and tokens, and the pass rate by skill, next to
// the previous kit version's (tests/evals/results/<version>.json, which a full run writes), and checks each skill's
// size against the ceiling the AI tools allow, and its rules against their snapshot (skill-rules.json). It never runs
// anywhere but in the apps it made: each holds a token this run
// wrote, checked before every run. The logs, redacted, stay in the temporary folder it prints.
// Run it before a release, and after a model or Claude Code update. It signs in with your Claude Code login (the shell's
// API key and other variables are left out), and a run with Haiku costs well under a dollar.
// Usage: node tests/evals/run.js [--case <name>[,<name>…]] [--model <model>] [--keep] [--budgets] [--list]
//   --budgets  only the skills' size against the ceiling, and the rules snapshot (npm test checks both)
//   --rules --update  write the rules snapshot again, after a change that drops or adds a rule on purpose
//   --keep  leave the apps, to look at them
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..');
const TEMPLATE = path.join(KIT, 'stacks/react-native/template');
const RESULTS = path.join(__dirname, 'results');
const VERSION = require(path.join(KIT, 'package.json')).version;
const { redact } = require(path.join(TEMPLATE, 'scripts/amk/redact.js'));

// ---------- the skills' size, against what the AI tools allow (docs/research/platform-limits.md) ----------
// Claude Code keeps the first 5,000 tokens of a skill after compaction, and the Agent Skills spec advises under 5,000
// tokens and 500 lines; Antigravity cuts a preloaded skill at 24,000 bytes. The ceiling is 80% of each, so a skill grows
// without its rules being reworded, and one at the ceiling gets a page of its own. Tokens are estimated from bytes, at the
// 2.89 bytes a token Claude's tokenizer gave the kit's skills (Haiku and Sonnet alike, measured 2026-12-16)
const BYTES_PER_TOKEN = 2.89;
const CEILING = { tokens: 4000, bytes: 20000, lines: 500, description: 1024 };
const SKILLS = path.join(TEMPLATE, '.agents/skills');
// each kit skill's SKILL.md, and each other page of steps in its folder (m-feature/plan for m-feature's plan.md)
const skillFiles = (dir = SKILLS) => fs.readdirSync(dir).filter(n => /^m-/.test(n)).sort()
  .flatMap(n => fs.readdirSync(path.join(dir, n)).filter(f => f.endsWith('.md')).sort()
    .map(f => ({ name: f === 'SKILL.md' ? n : `${n}/${f.slice(0, -3)}`, file: path.join(dir, n, f), skill: n, main: f === 'SKILL.md' })));
const measure = text => ({ tokens: Math.round(Buffer.byteLength(text) / BYTES_PER_TOKEN), bytes: Buffer.byteLength(text), lines: text.split('\n').length });
const skillSizes = (dir = SKILLS) => Object.fromEntries(skillFiles(dir).map(f => [f.name, measure(fs.readFileSync(f.file, 'utf8'))]));
const readIf = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
// a file over the ceiling, a description over the spec's limit, or a skill a tool could start by itself (and list, with
// its description, on every turn)
function sizeProblems(dir = SKILLS) {
  const out = [];
  for (const f of skillFiles(dir)) {
    const text = fs.readFileSync(f.file, 'utf8');
    const m = measure(text);
    const over = [m.tokens > CEILING.tokens && `${m.tokens} tokens, over ${CEILING.tokens} (Claude Code keeps the first 5,000 of a skill after compaction)`,
      m.bytes > CEILING.bytes && `${m.bytes} bytes, over ${CEILING.bytes} (Antigravity cuts a preloaded skill at 24,000)`,
      m.lines > CEILING.lines && `${m.lines} lines, over ${CEILING.lines}`].filter(Boolean);
    if (over.length) out.push(`${f.name}: ${over.join('; ')}: move a step to a page of its own (${f.skill}/<step>.md) and point to it from the skill, rather than trimming it`);
    // a page of steps is one read away: its own SKILL.md points to it (the spec: references one level deep), not another page
    if (!f.main && !readIf(path.join(dir, f.skill, 'SKILL.md')).includes(`${f.skill}/${path.basename(f.file)}`)) {
      out.push(`${f.name}: its SKILL.md doesn't point to it (\`.agents/skills/${f.skill}/${path.basename(f.file)}\`): a page is read only when the skill says so, one level deep`);
    }
    if (!f.main) continue;
    const description = (/^description:[ \t]*(.*)$/m.exec(text) || [])[1] || '';
    if (description.length > CEILING.description) out.push(`${f.skill}: its description is ${description.length} characters, over the ${CEILING.description} the Agent Skills spec allows`);
    if (!/^disable-model-invocation:\s*true\s*$/m.test(text)) out.push(`${f.skill}: no disable-model-invocation: true, so Claude Code lists it on every turn and can start it by itself`);
    if (!/^\s*allow_implicit_invocation:\s*false\s*$/m.test(readIf(path.join(dir, f.skill, 'agents/openai.yaml')))) {
      out.push(`${f.skill}: no agents/openai.yaml with allow_implicit_invocation: false, so Codex can start it by itself`);
    }
  }
  return out;
}

// ---------- the rules each skill and AGENTS.md hold: a snapshot, so a change never quietly drops one ----------
// its commands (the script and its subcommand), its numbered steps' titles (a skill's bold ones, AGENTS.md's headings) and
// the files it points to. tests/evals/skill-rules.json holds them; a change that differs fails until the snapshot is
// written again on purpose (--rules --update), in the same commit, where the review sees what went and what came
const RULES = path.join(__dirname, 'skill-rules.json');
const ruleFiles = () => [...skillFiles().map(f => [`skills/${f.name}`, f.file]),
  ['AGENTS.md', path.join(TEMPLATE, 'AGENTS.md')], ['expo/AGENTS.md', path.join(KIT, 'stacks/react-native/expo/AGENTS.md')]];
function rulesOf(text) {
  const items = new Set();
  for (const m of text.matchAll(/\b(node|sh) scripts\/amk\/([\w.-]+)(?: ([a-z][\w-]*))?/g)) items.add(`command: ${m[1]} scripts/amk/${m[2]}${m[3] ? ` ${m[3]}` : ''}`);
  for (const m of text.matchAll(/^\s*\d+\.\s+\*\*(.+?)\*\*|^#{2,}\s+(.+)$/gm)) items.add(`step: ${(m[1] || m[2]).trim().replace(/\s+/g, ' ').slice(0, 100)}`);
  for (const m of text.matchAll(/`((?:\.{0,2}[\w-]*\/)?(?:docs|specs|\.maestro|\.agents|\.github|\.amk|scripts|release-notes)\/[^\s`<>]*|\.amk-[\w-]+|AGENTS\.md|[\w-]+\.md)`/g)) items.add(`file: ${m[1]}`);
  return [...items].sort();
}
const currentRules = () => Object.fromEntries(ruleFiles().map(([name, file]) => [name, rulesOf(fs.readFileSync(file, 'utf8'))]));
// what differs from the snapshot: dropped items first
function ruleChanges(now = currentRules(), then = JSON.parse(readIf(RULES) || '{}')) {
  const out = [];
  for (const name of [...new Set([...Object.keys(then), ...Object.keys(now)])].sort()) {
    const was = new Set(then[name] || []), is = new Set(now[name] || []);
    const gone = [...was].filter(x => !is.has(x)), added = [...is].filter(x => !was.has(x));
    if (!now[name]) out.push(`${name}: the whole file is gone`);
    else for (const x of gone) out.push(`${name}: drops ${x}`);
    if (!then[name]) out.push(`${name}: new, not in the snapshot`);
    else for (const x of added) out.push(`${name}: adds ${x}`);
  }
  return out.sort((a, b) => Number(/ adds |: new,/.test(a)) - Number(/ adds |: new,/.test(b)));
}

// ---------- a run's events ----------
// stream-json lines: the tool calls (name, input, result, error), the final text, and the run's totals
function parseStream(text) {
  const calls = [];
  const byId = new Map();
  const ends = [];
  for (const line of text.split('\n')) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'assistant') {
      for (const c of (e.message && e.message.content) || []) {
        if (c.type !== 'tool_use') continue;
        const call = { name: c.name, input: c.input || {}, result: '', error: false };
        calls.push(call);
        byId.set(c.id, call);
      }
    } else if (e.type === 'user') {
      for (const c of [].concat((e.message && e.message.content) || [])) {
        const call = c.type === 'tool_result' && byId.get(c.tool_use_id);
        if (!call) continue;
        call.error = Boolean(c.is_error);
        call.result = typeof c.content === 'string' ? c.content : [].concat(c.content || []).map(x => x.text || '').join('\n');
      }
    } else if (e.type === 'result') ends.push(e);
  }
  // a run that waited on a background subagent reports a result for each part: time, turns and tokens are each part's,
  // the cost the session's so far
  const end = ends[ends.length - 1];
  const sum = f => ends.reduce((n, x) => n + (f(x) || 0), 0);
  return { calls, final: (end && end.result) || '', sessionId: end && end.session_id, turns: sum(x => x.num_turns), ms: sum(x => x.duration_ms),
    costUsd: (end && end.total_cost_usd) || 0,
    tokens: sum(x => ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((n, k) => n + ((x.usage || {})[k] || 0), 0)) };
}

// ---------- the scratch apps ----------
const PREFIX = 'amk-eval-';
const MARK = path.join('.git', 'amk-eval');
// a scratch app of this run: in the temporary folder, under a folder this script named, holding this run's token
function assertScratch(dir, token) {
  let mark = null;
  try { mark = fs.readFileSync(path.join(dir, MARK), 'utf8'); } catch {}
  if (!fs.realpathSync(dir).startsWith(path.join(fs.realpathSync(os.tmpdir()), PREFIX)) || mark !== token) {
    throw new Error(`refusing to run in ${dir}: it isn't a scratch app this run made`);
  }
}
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=amk-eval', '-c', 'user.email=amk-eval@example.invalid', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
// a bare React Native app with the kit for Claude Code (its hooks, permission rules and skills as generated), committed
function scratchApp(token) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), PREFIX));
  const app = path.join(root, 'app');
  const files = {
    'package.json': `${JSON.stringify({ name: 'EvalApp', version: '1.0.0', private: true, scripts: { lint: 'node -e ""', typecheck: 'node -e ""', test: 'node -e ""' },
      dependencies: { react: '19.2.3', 'react-native': '0.87.1' }, devDependencies: { typescript: '^6.0.3' } }, null, 2)}\n`,
    'yarn.lock': '', 'ios/.keep': '', 'android/.keep': '', '.gitignore': 'node_modules/\n',
    'index.js': "import { AppRegistry } from 'react-native';\nimport App from './App';\n\nAppRegistry.registerComponent('EvalApp', () => App);\n",
    'App.tsx': "import React from 'react';\nimport { Text, View } from 'react-native';\n\nexport default function App() {\n  return (\n    <View>\n      <Text>Settings</Text>\n    </View>\n  );\n}\n",
  };
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); fs.writeFileSync(path.join(app, f), text); }
  git(app, 'init', '-q', '-b', 'main');
  git(app, 'add', '-A');
  git(app, 'commit', '-qm', 'app');
  require(path.join(KIT, 'lib/init')).init(app, { tools: ['claude'] });
  if (!fs.existsSync(path.join(app, '.claude/settings.json'))) throw new Error('the kit\'s Claude Code settings weren\'t generated (rulesync needs the network)');
  git(app, 'add', '-A');
  git(app, 'commit', '-qm', 'agentic-mobile-kit');
  fs.writeFileSync(path.join(app, MARK), token);
  return { root, app };
}

// ---------- the runs ----------
// only what Claude Code and git need: no API key from the shell, no tokens of other tools
const cleanEnv = () => ({
  ...Object.fromEntries(['HOME', 'PATH', 'USER', 'SHELL', 'TMPDIR', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']
    .filter(k => process.env[k]).map(k => [k, process.env[k]])),
  TERM: 'dumb', LANG: 'en_US.UTF-8', AMK_NOTIFY: 'off',
});
// a case's own commands (the stand-in gh), in <case>-bin beside its folder: first on the PATH when it's there
const withBin = (dir, env) => { const bin = `${dir}-bin`; return fs.existsSync(bin) ? { ...env, PATH: `${bin}${path.delimiter}${env.PATH}` } : env; };
// a case's temp folder, in this run's folder: what its sessions leave there (verify.sh's comparisons with the base
// branch, the tools' own files) goes when the run's folder does
const tmpFor = dir => { const t = path.join(path.dirname(dir), 'tmp'); fs.mkdirSync(t, { recursive: true }); return { TMPDIR: t, TEMP: t, TMP: t }; };
function claude(dir, token, run, model, resume) {
  assertScratch(dir, token);
  const args = ['-p', run.prompt, '--model', model, '--output-format', 'stream-json', '--verbose', '--max-turns', String(run.maxTurns || 10),
    '--setting-sources', 'project', '--strict-mcp-config', '--max-budget-usd', String(run.budget || 1), ...(resume ? ['--resume', resume] : []),
    '--allowedTools', ...run.tools];
  const r = spawnSync('claude', args, { cwd: dir, env: { ...withBin(dir, cleanEnv()), ...tmpFor(dir) }, encoding: 'utf8', timeout: 20 * 60e3, maxBuffer: 2 ** 28 });
  return { ...parseStream(r.stdout || ''), raw: r.stdout || '', stderr: r.stderr || '' };
}
// A case run through autopilot.js, which starts the sessions itself. No device is reachable: Maestro is off the PATH
// (verify.sh stops before taking a device), and every device setting names one that doesn't exist
function autopilot(dir, token, c, model) {
  assertScratch(dir, token);
  const env = { ...withBin(dir, { ...cleanEnv(), PATH: process.env.PATH.split(path.delimiter).filter(p => !/maestro/i.test(p)).join(path.delimiter) }),
    AMK_IOS_DEVICE: '00000000-0000-0000-0000-0000000e0001', AMK_IOS_TABLET: '00000000-0000-0000-0000-0000000e0002',
    AMK_ANDROID_DEVICE: 'emulator-5598', AMK_ANDROID_TABLET: 'emulator-5596', AMK_ANDROID_AVD: 'amk-eval-none', AMK_ANDROID_TABLET_AVD: 'amk-eval-none', ...tmpFor(dir) };
  const started = Date.now();
  const r = spawnSync(process.execPath, ['scripts/amk/autopilot.js', ...(Array.isArray(c.autopilot) ? c.autopilot : []), '--model', model, '--budget', String(c.budget || 2), '--stall', '10'],
    { cwd: dir, env, encoding: 'utf8', timeout: 60 * 60e3 });
  const logs = Object.fromEntries((fs.existsSync(path.join(dir, '.amk/build')) ? fs.readdirSync(path.join(dir, '.amk/build')) : [])
    .filter(id => fs.existsSync(path.join(dir, '.amk/build', id, 'build.log'))).map(id => [id, fs.readFileSync(path.join(dir, '.amk/build', id, 'build.log'), 'utf8')]));
  // each session's totals, from its log's last line
  const totals = [...Object.values(logs).join('\n').matchAll(/■ session: \d+ min, (\d+) tokens(?:, \$([\d.]+))?/g)];
  return { out: `${r.stdout || ''}${r.stderr || ''}`, code: r.status, logs, calls: [], final: r.stdout || '', raw: Object.values(logs).join('\n'), stderr: r.stderr || '',
    ms: Date.now() - started, turns: totals.length, tokens: totals.reduce((n, m) => n + Number(m[1]), 0), costUsd: totals.reduce((n, m) => n + Number(m[2] || 0), 0) };
}
function runCase(c, app, token, model, logs) {
  const dir = path.join(path.dirname(app), c.name);
  fs.cpSync(app, dir, { recursive: true, verbatimSymlinks: true });
  assertScratch(dir, token);
  try { if (c.setup) c.setup(dir); } catch (e) {
    return { name: c.name, skill: c.skill, passed: false, failures: [`its setup failed: ${String(e.message).split('\n').slice(0, 3).join(' / ')}`], ms: 0, tokens: 0, costUsd: 0, turns: 0 };
  }
  const base = git(dir, 'rev-parse', 'HEAD').trim();
  if (c.autopilot) {
    const a = autopilot(dir, token, c, model);
    fs.writeFileSync(path.join(logs, `${c.name}.log`), redact(`${a.out}\n${a.raw}`));
    let failures;
    try { failures = c.check(dir, [a], base); } catch (e) { failures = [`its check failed: ${e.message}`]; }
    return { name: c.name, skill: c.skill, passed: !failures.length, failures, ms: a.ms, tokens: a.tokens, costUsd: Math.round(a.costUsd * 1e4) / 1e4, turns: a.turns };
  }
  // the runs it lists, then, for a case that answers as a person would, each one its next() asks for
  const runs = [];
  const go = r => runs.push({ ...claude(dir, token, r, model, runs.length ? runs[runs.length - 1].sessionId : null), prompt: r.prompt });
  c.runs.forEach(go);
  for (let next; c.next && (next = c.next(runs, dir));) go(next);
  fs.writeFileSync(path.join(logs, `${c.name}.jsonl`), redact(runs.map(r => r.raw + r.stderr).join('')));
  let failures;
  try { failures = c.check(dir, runs, base); } catch (e) { failures = [`its check failed: ${e.message}`]; }
  const sum = k => runs.reduce((n, r) => n + r[k], 0);
  return { name: c.name, skill: c.skill, passed: !failures.length, failures, ms: sum('ms'), tokens: sum('tokens'), costUsd: Math.round(sum('costUsd') * 1e4) / 1e4, turns: sum('turns') };
}

// ---------- the report ----------
const byVersion = (a, b) => { const [x, y] = [a, b].map(v => v.split('.').map(n => parseInt(n, 10))); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
// the newest results of another version, to compare with
function previous(dir = RESULTS, version = VERSION) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^\d+\.\d+\.\d+\.json$/.test(f) && f !== `${version}.json`).sort(byVersion) : [];
  return files.length ? JSON.parse(fs.readFileSync(path.join(dir, files[files.length - 1]), 'utf8')) : null;
}
function report(results, before) {
  const change = (now, was) => (was ? `${now >= was ? '+' : ''}${Math.round(((now - was) / was) * 100)}%` : '');
  const rows = results.map(r => {
    const b = before && before.cases.find(x => x.name === r.name);
    return `| ${r.name} | ${r.skill} | ${r.passed ? 'passed' : `failed: ${r.failures.join('; ')}`} | ${Math.round(r.ms / 1000)} s | ${r.tokens} | $${r.costUsd} | ${
      b ? `${b.passed ? 'passed' : 'failed'}; time ${change(r.ms, b.ms)}, tokens ${change(r.tokens, b.tokens)}` : 'new'} |`;
  });
  const skills = [...new Set(results.map(r => r.skill))].map(s => {
    const of = results.filter(r => r.skill === s);
    return `${s}: ${of.filter(r => r.passed).length}/${of.length}`;
  });
  return [`| Case | Skill | Result | Time | Tokens | Cost | ${before ? `Before (${before.version})` : 'Before'} |`, '|---|---|---|---|---|---|---|', ...rows, '',
    `Passed ${results.filter(r => r.passed).length} of ${results.length}. By skill: ${skills.join(', ')}`].join('\n');
}

module.exports = { skillSizes, sizeProblems, measure, CEILING, rulesOf, currentRules, ruleChanges, RULES, parseStream, assertScratch, previous, report, PREFIX, MARK };

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const cases = require('./cases');
  if (args.includes('--list')) {
    for (const c of cases) console.log(`${c.name} (${c.skill}): ${c.about}`);
    process.exit(0);
  }
  if (args.includes('--rules') && args.includes('--update')) {
    fs.writeFileSync(RULES, `${JSON.stringify(currentRules(), null, 2)}\n`);
    console.log(`Rules snapshot written: ${path.relative(KIT, RULES)} (commit it with the change)`);
    process.exit(0);
  }
  const sizes = skillSizes();
  const problems = [...sizeProblems(), ...ruleChanges().map(c => `${c} (on purpose: node tests/evals/run.js --rules --update)`)];
  const largest = Object.entries(sizes).sort((a, b) => b[1].tokens - a[1].tokens)[0];
  console.log(problems.length ? `Skills:\n${problems.map(p => `  ✗ ${p}`).join('\n')}`
    : `Skills: within the ceiling (${CEILING.tokens} tokens a file; the largest, ${largest[0]}, ${largest[1].tokens}), and the rules snapshot matches`);
  if (args.includes('--budgets') || args.includes('--rules')) process.exit(problems.length ? 1 : 0);
  const wanted = opt('--case') ? opt('--case').split(',') : null;
  const chosen = cases.filter(c => !wanted || wanted.includes(c.name));
  if (wanted && chosen.length !== wanted.length) { console.error(`no such case: ${wanted.filter(w => !cases.some(c => c.name === w)).join(', ')} (see --list)`); process.exit(2); }
  const version = spawnSync('claude', ['--version'], { encoding: 'utf8' });
  if (version.status !== 0) { console.error('Claude Code (claude) isn\'t installed here'); process.exit(2); }
  const model = opt('--model') || 'haiku';
  const token = crypto.randomBytes(16).toString('hex');
  const { root, app } = scratchApp(token);
  const logs = path.join(root, 'logs');
  fs.mkdirSync(logs);
  const results = [];
  try {
    for (const c of chosen) {
      process.stdout.write(`${c.name}: `);
      const r = runCase(c, app, token, model, logs);
      results.push(r);
      console.log(r.passed ? 'passed' : `failed: ${r.failures.join('; ')}`);
    }
  } finally {
    // the sessions these runs left in Claude Code's projects folder, and the apps
    for (const c of chosen) fs.rmSync(path.join(os.homedir(), '.claude', 'projects', path.join(root, c.name).replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true, force: true });
    // each case's folder, with its stand-in gh and its origin repository beside it
    if (!args.includes('--keep')) for (const d of [app, path.join(root, 'tmp'), ...chosen.flatMap(c => ['', '-bin', '-origin.git'].map(x => path.join(root, `${c.name}${x}`)))]) fs.rmSync(d, { recursive: true, force: true });
  }
  const before = previous();
  console.log(`\n${report(results, before)}\nLogs: ${logs}${args.includes('--keep') ? `\nApps: ${root}` : ''}`);
  if (!wanted) {
    fs.mkdirSync(RESULTS, { recursive: true });
    fs.writeFileSync(path.join(RESULTS, `${VERSION}.json`), `${JSON.stringify({ version: VERSION, date: new Date().toISOString().slice(0, 10), model,
      claude: version.stdout.trim(), skills: sizes, cases: results }, null, 2)}\n`);
    console.log(`Results: tests/evals/results/${VERSION}.json`);
  }
  process.exit(results.every(r => r.passed) && !problems.length ? 0 : 1);
}
