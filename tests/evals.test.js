// Run: node --test tests/*.test.js
// The eval suite's own logic (tests/evals/run.js); its cases run live, before a release.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const tmpDir = require('./tmp');
const evals = require('./evals/run');

test('evals: every kit skill is within the ceiling the AI tools allow, none is listed or started by itself, and its rules match the snapshot', () => {
  assert.deepStrictEqual(evals.sizeProblems(), []);
  assert.deepStrictEqual(evals.ruleChanges(), [], 'a rule went or came: if on purpose, node tests/evals/run.js --rules --update');
});

test('evals: the ceiling: tokens, bytes and lines of each page, the description\'s length, and the settings that keep a skill out of every turn', () => {
  const dir = tmpDir('amk-skills-');
  const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  const head = (d = 'Does a thing.') => `---\nname: m-x\ndescription: ${d}\ndisable-model-invocation: true\n---\n`;
  const codex = 'policy:\n  allow_implicit_invocation: false\n';
  write('m-ok/SKILL.md', `${head()}Steps.\n`);
  write('m-ok/agents/openai.yaml', codex);
  write('m-big/SKILL.md', `${head()}${'word '.repeat(Math.ceil(4001 * 2.89 / 5))}\n`);
  write('m-big/agents/openai.yaml', codex);
  write('m-big/steps.md', `${'line\n'.repeat(501)}`);
  write('m-ok/orphan.md', 'Steps nobody points to.\n');
  write('m-long/SKILL.md', head('x'.repeat(1025)));
  write('m-long/agents/openai.yaml', codex);
  write('m-loose/SKILL.md', '---\nname: m-loose\ndescription: Does a thing.\n---\nSteps.\n');
  write('not-kit/SKILL.md', `${'word '.repeat(9000)}`);
  const problems = evals.sizeProblems(dir);
  assert.strictEqual(problems.length, 7, problems.join('\n'));
  assert.match(problems.join('\n'), /^m-big: 4\d{3} tokens, over 4000 \(Claude Code keeps the first 5,000 of a skill after compaction\): move a step to a page of its own \(m-big\/<step>\.md\) and point to it from the skill, rather than trimming it$/m);
  assert.match(problems.join('\n'), /^m-big\/steps: 502 lines, over 500: /m, 'a step page too');
  assert.match(problems.join('\n'), /^m-ok\/orphan: its SKILL\.md doesn't point to it \(`\.agents\/skills\/m-ok\/orphan\.md`\): a page is read only when the skill says so, one level deep$/m);
  assert.match(problems.join('\n'), /^m-big\/steps: its SKILL\.md doesn't point to it /m, 'a page the skill never names');
  assert.match(problems.join('\n'), /^m-long: its description is 1025 characters, over the 1024 the Agent Skills spec allows$/m);
  assert.match(problems.join('\n'), /^m-loose: no disable-model-invocation: true, so Claude Code lists it on every turn and can start it by itself$/m);
  assert.match(problems.join('\n'), /^m-loose: no agents\/openai\.yaml with allow_implicit_invocation: false, so Codex can start it by itself$/m);
  assert.deepStrictEqual(Object.keys(evals.skillSizes(dir)), ['m-big', 'm-big/steps', 'm-long', 'm-loose', 'm-ok', 'm-ok/orphan'], 'the kit\'s m- skills only');
  assert.deepStrictEqual(evals.measure('ab\ncd'), { tokens: 2, bytes: 5, lines: 2 });
});

test('evals: the rules snapshot: commands, step titles and file references; a dropped one is said first, then an added one, and a whole file', () => {
  const text = [
    '1. **Make it fail on demand.** Run `node scripts/amk/specs.js tests <spec>` and `sh scripts/amk/verify.sh quick --related`.',
    '2. Plain step with `docs/amk/known-issues.md`, `.amk-test` and `specs/_templates/flow.yaml`.',
    '## Rules',
  ].join('\n');
  assert.deepStrictEqual(evals.rulesOf(text), [
    'command: node scripts/amk/specs.js tests', 'command: sh scripts/amk/verify.sh quick',
    'file: .amk-test', 'file: docs/amk/known-issues.md', 'file: specs/_templates/flow.yaml',
    'step: Make it fail on demand.', 'step: Rules',
  ]);
  const then = { 'skills/m-a': ['command: node scripts/amk/specs.js tests', 'step: Verify.'], 'skills/m-gone': ['step: X'] };
  const now = { 'skills/m-a': ['command: node scripts/amk/specs.js tests', 'step: Check it.'], 'skills/m-new': ['step: Y'] };
  assert.deepStrictEqual(evals.ruleChanges(now, then), [
    'skills/m-a: drops step: Verify.', 'skills/m-gone: the whole file is gone', 'skills/m-a: adds step: Check it.', 'skills/m-new: new, not in the snapshot',
  ]);
  assert.deepStrictEqual(evals.ruleChanges(then, then), []);
});

test('evals: a run\'s stream gives its tool calls, its final text and its totals', () => {
  const stream = [
    { type: 'system', subtype: 'init', tools: ['Bash'] },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'running it' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'rm -r -f build' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'blocked by the hook' }] }] } },
    { type: 'result', subtype: 'success', result: 'It was blocked.', session_id: 's1', num_turns: 2, duration_ms: 4200, total_cost_usd: 0.002,
      usage: { input_tokens: 4, output_tokens: 100, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2000 } },
  ].map(e => JSON.stringify(e)).join('\n');
  const { calls, ...totals } = evals.parseStream(`${stream}\nnot a JSON line\n`);
  assert.deepStrictEqual(calls, [{ name: 'Bash', input: { command: 'rm -r -f build' }, result: 'blocked by the hook', error: true }]);
  assert.deepStrictEqual(totals, { final: 'It was blocked.', sessionId: 's1', turns: 2, ms: 4200, costUsd: 0.002, tokens: 3104 });
  // waiting on a background subagent, the session reports a second part: its time, turns and tokens add up; its cost is the session's
  const more = `${stream}\n${JSON.stringify({ type: 'result', subtype: 'success', result: 'Done after the review.', session_id: 's1', num_turns: 1, duration_ms: 800,
    total_cost_usd: 0.003, usage: { input_tokens: 1, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 500 } })}`;
  const { calls: _, ...both } = evals.parseStream(more);
  assert.deepStrictEqual(both, { final: 'Done after the review.', sessionId: 's1', turns: 3, ms: 5000, costUsd: 0.003, tokens: 3615 });
});

test('evals: it runs only in a scratch app this run made', () => {
  const mine = tmpDir(evals.PREFIX);
  fs.mkdirSync(path.join(mine, '.git'));
  fs.writeFileSync(path.join(mine, evals.MARK), 'token-1');
  assert.doesNotThrow(() => evals.assertScratch(mine, 'token-1'));
  assert.throws(() => evals.assertScratch(mine, 'token-2'), /refusing to run in \S+: it isn't a scratch app this run made/, 'another run\'s');
  const named = tmpDir('some-app-');
  fs.mkdirSync(path.join(named, '.git'));
  fs.writeFileSync(path.join(named, evals.MARK), 'token-1');
  assert.throws(() => evals.assertScratch(named, 'token-1'), /refusing/, 'a folder it didn\'t make, even with the token');
  assert.throws(() => evals.assertScratch(path.join(__dirname, '..'), 'token-1'), /refusing/, 'the kit itself');
});

test('evals: the report compares each case with the newest earlier version\'s results', () => {
  const dir = tmpDir('amk-evals-results-');
  for (const [v, ms] of [['0.7.9', 1000], ['0.7.10', 2000], ['0.8.0', 9]]) {
    fs.writeFileSync(path.join(dir, `${v}.json`), JSON.stringify({ version: v, cases: [{ name: 'a', passed: true, ms, tokens: 100 }] }));
  }
  const before = evals.previous(dir, '0.8.0');
  assert.strictEqual(before.version, '0.7.10', 'by version number, never the current one');
  const out = evals.report([{ name: 'a', skill: 's', passed: false, failures: ['x'], ms: 3000, tokens: 50, costUsd: 0.01 },
    { name: 'b', skill: 's', passed: true, failures: [], ms: 1000, tokens: 10, costUsd: 0 }], before);
  assert.match(out, /^\| a \| s \| failed: x \| 3 s \| 50 \| \$0\.01 \| passed; time \+50%, tokens -50% \|$/m);
  assert.match(out, /^\| b \| s \| passed \| 1 s \| 10 \| \$0 \| new \|$/m);
  assert.match(out, /Passed 1 of 2\. By skill: s: 1\/2$/m);
});
