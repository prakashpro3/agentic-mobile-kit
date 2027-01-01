// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const tmpDir = require('./tmp');

const SCRIPT = path.join(__dirname, '../stacks/react-native/template/scripts/amk/handoff-check.js');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const IN_PROGRESS = 'Status: in progress\n';
// the stop hook's exit code: 2 asks the agent to update the handoff before stopping. It runs from the project's own
// scripts/amk, from the folder the agent is in (the project, or a subfolder it moved into)
const hook = (dir, from = '.') => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: path.join(dir, from), input: '{}', encoding: 'utf8' }).status;

function app() {
  const dir = tmpDir('amk-handoff-');
  git(dir, 'init', '-q');
  write(dir, 'src/App.tsx', 'export {};\n');
  write(dir, 'scripts/amk/handoff-check.js', fs.readFileSync(SCRIPT, 'utf8'));
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'app');
  return dir;
}

test('stop hook, in Claude Code: once a session, says when the kit\'s files kept out of git here aren\'t from the version AGENTS.md has', () => {
  const dir = app();
  write(dir, 'scripts/amk/stale-kit.js', fs.readFileSync(path.join(path.dirname(SCRIPT), 'stale-kit.js'), 'utf8'));
  write(dir, 'AGENTS.md', '<!-- KIT:START agentic-mobile-kit 0.17.5 -->\n');
  write(dir, '.gitignore', '.rulesync\n.amk/\n');
  const stop = (session, transcript = '/Users/x/.claude/projects/p/s.jsonl') => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], {
    cwd: dir, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: session, transcript_path: transcript, background_tasks: [] }) });
  const first = stop('s1');
  assert.strictEqual(first.status, 0, first.stderr);
  assert.match(JSON.parse(first.stdout).systemMessage, /^agentic-mobile-kit: this checkout's copies of the kit's files kept out of git \(.*\) aren't from kit 0\.17\.5, .*: run npx agentic-mobile-kit@latest sync in this folder$/);
  assert.strictEqual(stop('s1').stdout, '', 'once a session');
  assert.strictEqual(stop('s2', '/tmp/codex/sessions/rollout.jsonl').stdout, '', 'Claude Code only');
  write(dir, '.amk/kit-version', '0.17.5\n');
  assert.strictEqual(stop('s3').stdout, '', 'at the version AGENTS.md has');
  write(dir, '.amk/kit-version', '0.7.19\n');
  assert.match(JSON.parse(stop('s4').stdout).systemMessage, /\(they're from 0\.7\.19\)/);
  write(dir, '.gitignore', '.amk/\n');
  assert.strictEqual(stop('s5').stdout, '', 'the kit\'s files in git: nothing to say');
});

test('stop hook in a git worktree that has none of the kit\'s files kept out of git: the main checkout\'s version counts, as its sessions use those', () => {
  const dir = app();
  write(dir, 'scripts/amk/stale-kit.js', fs.readFileSync(path.join(path.dirname(SCRIPT), 'stale-kit.js'), 'utf8'));
  write(dir, 'AGENTS.md', '<!-- KIT:START agentic-mobile-kit 0.17.7 -->\n');
  write(dir, '.gitignore', '.rulesync\n.amk/\n.claude/\n');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'kit');
  write(dir, '.amk/kit-version', '0.17.7\n');
  git(dir, 'worktree', 'add', '-q', '-b', 'wt', '.claude/worktrees/wt');
  const wt = path.join(dir, '.claude/worktrees/wt');
  const stop = session => spawnSync('node', [path.join(wt, 'scripts/amk/handoff-check.js')], {
    cwd: wt, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'Stop', session_id: session, transcript_path: '/Users/x/.claude/projects/p/s.jsonl', background_tasks: [] }) });
  assert.strictEqual(stop('w1').stdout, '', 'the main checkout is at this version');
  write(dir, '.amk/kit-version', '0.17.4\n');
  assert.match(JSON.parse(stop('w2').stdout).systemMessage, /the main checkout's copies .* which sessions in this worktree use, aren't from kit 0\.17\.7 \(they're from 0\.17\.4\): run npx agentic-mobile-kit@latest sync in \S+/);
});

test('handoff check: a new spec folder that isn\'t in git yet counts its progress.md', () => {
  const dir = app();
  write(dir, 'specs/20261016-x/progress.md', IN_PROGRESS);
  write(dir, 'specs/20261016-x/requirements.md', '# x\n');
  write(dir, 'src/App.tsx', 'export const x = 1;\n');
  assert.strictEqual(hook(dir), 0, 'git lists the untracked folder as one line unless asked for each file');
});

test('handoff check: code changed (a new folder too) without the handoff asks for it', () => {
  const dir = app();
  write(dir, 'specs/20261016-x/progress.md', IN_PROGRESS);
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'spec');
  write(dir, 'src/vehicles/Form.tsx', 'export {};\n');
  assert.strictEqual(hook(dir), 2);
  assert.strictEqual(hook(dir, 'src/vehicles'), 2, 'also from a subfolder the agent moved into');
  write(dir, 'specs/20261016-x/progress.md', `${IN_PROGRESS}Next: the form\n`);
  assert.strictEqual(hook(dir), 0);
});

test('the hook commands find the project from any folder a tool starts them in: the project, a subfolder, .agents', () => {
  // Claude Code keeps the agent's cd, Antigravity runs hooks from .agents/, Codex from the project. A command that
  // isn't found exits 1: Claude Code then lets every command through, and Antigravity blocks every one
  const hooks = fs.readFileSync(path.join(__dirname, '../stacks/react-native/template/.rulesync/hooks.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const { preToolUse: [guard], stop: [handoff] } = JSON.parse(hooks).hooks;
  const dir = app();
  write(dir, 'scripts/amk/guard.js', fs.readFileSync(path.join(path.dirname(SCRIPT), 'guard.js'), 'utf8'));
  for (const from of ['.', 'android', '.agents']) {
    fs.mkdirSync(path.join(dir, from), { recursive: true });
    const run = (command, input) => spawnSync('sh', ['-c', command], { cwd: path.join(dir, from), input, encoding: 'utf8' });
    assert.strictEqual(run(guard.command, '{"tool_input":{"command":"rm -rf build"}}').status, 2, `the guard blocks, from ${from}`);
    assert.strictEqual(run(guard.command, '{"tool_input":{"command":"echo hello"}}').status, 0, `the guard allows, from ${from}`);
    const stop = run(handoff.command, '{}');
    assert.strictEqual(stop.status, 0, `the stop hook runs, from ${from}: ${stop.stderr}`);
  }
});

test('handoff check: a feature marked done whose requirements never reached the living spec is asked to merge them', () => {
  const dir = app();
  git(dir, 'switch', '-q', '-c', 'feature/EV-3');
  write(dir, 'specs/EV-3/requirements.md', '# EV-3\n\n## ADDED Requirements: home\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\n#### Scenario: Hello\n- THEN it says hello\n');
  write(dir, 'specs/EV-3/progress.md', 'Status:        done\nBlocked:       none\n');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'EV-3 done');
  const r = spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, input: '{}', encoding: 'utf8' });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /specs\/EV-3 says done, but its requirements aren't in the living spec[\s\S]*node scripts\/amk\/specs\.js merge EV-3/);
  assert.strictEqual(spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, input: '{"stop_hook_active":true}', encoding: 'utf8' }).status, 0, 'asked once');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\nSource: specs/EV-3\n\n#### Scenario: Hello\n- THEN it says hello\n');
  assert.strictEqual(hook(dir), 0, 'merged');
  write(dir, 'specs/EV-3/requirements.md', '# EV-3\n\n## REMOVED Requirements: home\n\n### Requirement: Old\nReason: gone\n');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n');
  assert.strictEqual(hook(dir), 0, 'only a removal: nothing to find in the living spec');
});


test('handoff check: a branch spelled in another case than its spec folder (feature/feat-1, specs/FEAT-1/) finds the folder, and its merge by the folder\'s name (issues #16, #17)', () => {
  const dir = app();
  git(dir, 'switch', '-q', '-c', 'feature/feat-1');
  write(dir, 'specs/FEAT-1/requirements.md', '# FEAT-1\n\n## ADDED Requirements: home\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\n#### Scenario: Hello\n- THEN it says hello\n');
  write(dir, 'specs/FEAT-1/progress.md', 'Status:        done\nBlocked:       none\n');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'FEAT-1 done');
  const run = () => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, input: '{}', encoding: 'utf8' });
  const notMerged = run();
  assert.strictEqual(notMerged.status, 2, 'found on any file system');
  assert.match(notMerged.stderr, /specs\/FEAT-1 says done[\s\S]*specs\.js merge FEAT-1/, 'named as the folder is');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\nSource: specs/FEAT-1\n\n#### Scenario: Hello\n- THEN it says hello\n');
  assert.strictEqual(run().status, 0, 'merged: Source: specs/FEAT-1');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\nSource: specs/feat-1\n\n#### Scenario: Hello\n- THEN it says hello\n');
  assert.strictEqual(run().status, 0, 'a merge an earlier specs.js wrote with the branch\'s spelling counts too');
});

test('handoff check: a link git doesn\'t ignore (the project\'s node_modules in a git worktree) isn\'t a code change', { skip: process.platform === 'win32' }, () => {
  const dir = app();
  write(dir, 'specs/20261016-x/progress.md', IN_PROGRESS);
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'spec');
  // node_modules/ in .gitignore matches a folder, not a link: git lists the link as a new file
  write(dir, '.gitignore', 'node_modules/\n');
  git(dir, 'add', '.gitignore');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'ignore');
  const shared = tmpDir('amk-handoff-modules-');
  fs.symlinkSync(shared, path.join(dir, 'node_modules'));
  assert.match(git(dir, 'status', '--porcelain'), /^\?\? node_modules$/m);
  assert.strictEqual(hook(dir), 0, 'only the link changed');
  write(dir, 'src/App.tsx', 'export const x = 1;\n');
  assert.strictEqual(hook(dir), 2, 'a real code change still asks');
});

test('handoff check: a change older than the handoff (the developer\'s own local setting) doesn\'t ask again once the handoff is committed; code changed after it does', () => {
  const dir = app();
  write(dir, 'specs/20261016-x/progress.md', IN_PROGRESS);
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'spec');
  const at = (f, secondsAgo) => { const t = new Date(Date.now() - secondsAgo * 1000); fs.utimesSync(path.join(dir, f), t, t); };
  // the developer's build setting, changed an hour ago and never committed
  write(dir, 'src/config.js', 'export const buildType = 1;\n');
  at('src/config.js', 3600);
  at('specs/20261016-x/progress.md', 7200);
  assert.strictEqual(hook(dir), 2, 'the handoff older than it: asked once');
  // the agent updates the handoff and commits it
  write(dir, 'specs/20261016-x/progress.md', `${IN_PROGRESS}Next: the form\n`);
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-am', 'handoff');
  at('specs/20261016-x/progress.md', 60);
  assert.strictEqual(hook(dir), 0, 'only the older setting is uncommitted: the handoff is current');
  // then it changes code
  write(dir, 'src/App.tsx', 'export const x = 2;\n');
  assert.strictEqual(hook(dir), 2, 'code changed after the handoff');
  // but it stops only to wait for a device run it started (Claude Code's background_tasks): asked when it really stops
  const stop = tasks => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, input: JSON.stringify({ hook_event_name: 'Stop', background_tasks: tasks }), encoding: 'utf8' }).status;
  assert.strictEqual(stop([{ id: 'b1', type: 'bash' }]), 0, 'something still runs: it comes back');
  assert.strictEqual(stop([]), 2, 'nothing runs: the real stop');
  // a screenshot a stopped device run left in .maestro/ isn't code
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-am', 'code');
  write(dir, 'specs/20261016-x/progress.md', `${IN_PROGRESS}Next: the list\n`);
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-am', 'handoff');
  write(dir, '.maestro/ORDERS-1-home.png', 'png');
  assert.strictEqual(hook(dir), 0, 'a stray screenshot');
  // nor the client's release note, written at the change's end
  write(dir, 'release-notes/next/client.md', '# App\n');
  write(dir, 'release-notes/next/screens/01-home.png', 'png');
  assert.strictEqual(hook(dir), 0, 'the client\'s release note');
});

test('handoff check: Claude Code\'s worktrees inside the project (.claude/worktrees/) aren\'t this session\'s code', () => {
  const dir = app();
  write(dir, 'specs/20261016-x/progress.md', IN_PROGRESS);
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'spec');
  // another session's worktree, as git lists it when .gitignore doesn't keep it out
  write(dir, '.claude/worktrees/agenda/src/Agenda.tsx', 'export {};\n');
  assert.strictEqual(hook(dir), 0);
  write(dir, 'src/App.tsx', 'export const x = 1;\n');
  assert.strictEqual(hook(dir), 2, 'this session\'s own change still asks');
});

test('handoff check: a reply that says the agent goes on, asks nothing and leaves nothing running is sent back once; waiting on a run, a question, or a second stop isn\'t', () => {
  const dir = app();
  fs.cpSync(path.dirname(SCRIPT), path.join(dir, 'scripts/amk'), { recursive: true });
  const stop = (said, more = {}) => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: said, background_tasks: [], ...more }) });
  const promise = 'Task 14 is committed, so tasks 1 to 14 of 18 are done.\n\nI’m continuing with task 15 on my own. Its fulfil actions write to the server.';
  const sent = stop(promise);
  assert.strictEqual(sent.status, 2, sent.stderr);
  assert.match(sent.stderr, /^You said you go on \("I'm continuing with task 15 on my own\. Its fulfil actions write to the server\.…"\), but this reply ends your turn, and nothing you started is running to bring you back/);
  assert.strictEqual(stop(promise, { stop_hook_active: true }).status, 0, 'once');
  assert.strictEqual(stop(promise, { background_tasks: [{ id: 'b1', type: 'bash' }] }).status, 0, 'something running brings it back');
  assert.strictEqual(stop("I'm waiting on the background run, and I'll go on by myself when it finishes.", { background_tasks: [{ id: 'b1' }] }).status, 0);
  assert.strictEqual(stop("Next I'll start task 15. Shall I push the branch first?").status, 0, 'a question: the user answers');
  assert.strictEqual(stop("Moving on to task 15 now.", { background_tasks: undefined }).status, 0, 'another tool: what runs is unknown');
  assert.strictEqual(stop('All 18 tasks are done and the pull request is open: https://github.com/o/r/pull/9').status, 0, 'a report, no promise');
  assert.strictEqual(stop('Moving on to task 15: the cart reducer first.').status, 2);
  assert.strictEqual(stop("Both look right to me. I'll continue with whichever of these you want.").status, 0, 'going on waits for the user\'s pick');
  assert.strictEqual(stop("I'll proceed once you confirm the copy.").status, 0);
});

test('handoff check: a feature whose tasks are all done is told, once, what is left of its finish (test report, living spec, review, a planned one marked done), and specs.js status lists it', () => {
  const dir = app();
  // the kit's scripts, as an app has them: the hook reads the feature through specs.js
  fs.cpSync(path.dirname(SCRIPT), path.join(dir, 'scripts/amk'), { recursive: true });
  git(dir, 'switch', '-q', '-c', 'feature/EV-3');
  write(dir, 'specs/EV-3/requirements.md', '# EV-3\n\nMode: plan-all\n\n## ADDED Requirements: home\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\n#### Scenario: Hello\n- THEN it says hello\n');
  write(dir, 'specs/EV-3/tasks.md', '# EV-3: tasks\n\n- [x] 1. The home screen says Hello\n');
  write(dir, 'specs/EV-3/progress.md', 'Status:        in progress\nBlocked:       none\n\n## Log\n');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'EV-3 built');
  const stop = input => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, input: JSON.stringify(input || {}), encoding: 'utf8' });
  const r = stop();
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /^specs\/EV-3's tasks are all done, but it isn't finished: its test report, with a verdict \(m-test\); its requirements in the living spec \(node scripts\/amk\/specs\.js merge EV-3, committed\); its review \(the m-reviewer subagent, or m-review\), logged in progress\.md: "review \(m-reviewer\): <its verdict>"; Status: done in progress\.md \(build\.md step 6\)\. Finish it as m-feature's finish/);
  assert.match(spawnSync('node', [path.join(dir, 'scripts/amk/specs.js'), 'status'], { cwd: dir, encoding: 'utf8' }).stdout, /^ {2}EV-3: its tasks are all done; to finish it: its test report, with a verdict \(m-test\); its requirements in the living spec/m);
  assert.strictEqual(stop({ stop_hook_active: true }).status, 0, 'asked once');
  assert.strictEqual(stop({ background_tasks: [{ id: 'b1' }] }).status, 0, 'not while something it started runs');
  write(dir, 'specs/EV-3/progress.md', 'Status:        in progress\nBlocked:       the look, which the user decides\n\n## Log\n');
  assert.strictEqual(stop().status, 0, 'blocked, and its handoff says by what');
  // finished: the test report's verdict, the merge, the review logged, marked done
  write(dir, 'specs/EV-3/test-report.md', '# EV-3: test report\n\n**Verdict:** Ready\n');
  write(dir, 'specs/current/home.md', '# Home\n\n## Requirements\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\nSource: specs/EV-3\n\n#### Scenario: Hello\n- THEN it says hello\n');
  write(dir, 'specs/EV-3/progress.md', 'Status:        done\nBlocked:       none\n\n## Log\n\n- 2026-12-16 10:00: review (m-reviewer): no problems\n');
  assert.strictEqual(stop().status, 0, stop().stderr);
  // a feature built feature by feature isn't marked done here (the user is asked before its push): not asked for it
  write(dir, 'specs/EV-3/requirements.md', '# EV-3\n\nMode: feature-by-feature\n\n## ADDED Requirements: home\n\n### Requirement: Says hello\nThe app SHALL say hello.\n\n#### Scenario: Hello\n- THEN it says hello\n');
  write(dir, 'specs/EV-3/progress.md', 'Status:        in progress\nBlocked:       none\n\n## Log\n\n- 2026-12-16 10:00: review (m-reviewer): no problems\n');
  assert.strictEqual(stop().status, 0, stop().stderr);
  // a task left: not at its end yet
  write(dir, 'specs/EV-3/test-report.md', '');
  write(dir, 'specs/EV-3/tasks.md', '# EV-3: tasks\n\n- [x] 1. The home screen says Hello\n- [ ] 2. And goodbye\n');
  assert.strictEqual(stop().status, 0, 'tasks left');
});

test('handoff check: "tell me when …, and I\'ll continue" and a "needs input:" line wait for the user; code another session changed before this turn isn\'t asked about', () => {
  const dir = app();
  fs.cpSync(path.dirname(SCRIPT), path.join(dir, 'scripts/amk'), { recursive: true });
  const stop = (said, more = {}) => spawnSync('node', [path.join(dir, 'scripts/amk/handoff-check.js')], { cwd: dir, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: said, background_tasks: [], ...more }) });
  assert.strictEqual(stop("Tell me when you're logged in and I'll continue from there.").status, 0);
  assert.strictEqual(stop("I'll continue with the flows.\nneeds input: log in on the emulator").status, 0);
  // another session's uncommitted code, older than this turn's first message: this turn changed none of it
  write(dir, 'specs/20261016-x/progress.md', IN_PROGRESS);
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'spec');
  write(dir, 'src/App.tsx', 'export const other = 1;\n');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(path.join(dir, 'src/App.tsx'), old, old);
  const log = path.join(tmpDir('amk-handoff-log-'), 'transcript.jsonl');
  fs.writeFileSync(log, `${JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'What does the report screen show?' } })}\n`);
  assert.strictEqual(stop('It shows the last 30 days.', { transcript_path: log }).status, 0, 'a question answered: not this turn\'s code');
  fs.utimesSync(path.join(dir, 'src/App.tsx'), new Date(), new Date());
  assert.strictEqual(stop('Done.', { transcript_path: log }).status, 2, 'changed in this turn: asked');
});
