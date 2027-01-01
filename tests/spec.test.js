// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const tmpDir = require('./tmp');

const SCRIPT = path.join(__dirname, '../stacks/react-native/template/scripts/amk/specs.js');
const run = (dir, ...a) => { const r = spawnSync(process.execPath, [SCRIPT, ...a], { cwd: dir, encoding: 'utf8' }); return { out: r.stdout + r.stderr, code: r.status }; };
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');

const req = (name, sentence, scenario = `#### Scenario: ${name} works\n- GIVEN the app is open\n- WHEN it happens\n- THEN it works\n`) =>
  `### Requirement: ${name}\n${sentence}\n\n${scenario}`;
const feature = (sections, status = 'in progress — task 1 of 2') => ({
  requirements: `# F: feature\n\n## Goal\n\nSomething.\n\n${sections}\n## Out of scope\n`,
  progress: `# Progress\n\nStatus:        ${status}\n`,
});
function app(specs = {}) {
  const dir = tmpDir('amk-spec-');
  for (const [id, f] of Object.entries(specs)) {
    write(dir, `specs/${id}/requirements.md`, f.requirements);
    write(dir, `specs/${id}/progress.md`, f.progress);
    if (f.tasks) write(dir, `specs/${id}/tasks.md`, f.tasks);
  }
  return dir;
}

test('check: a well-formed spec passes; missing SHALL, scenario, THEN, area or section fail', () => {
  const good = app({ ok: feature(`## ADDED Requirements: home\n\n${req('Dark mode switch', 'The app SHALL offer a dark mode switch on the home screen.')}\n## REMOVED Requirements: home\n\n### Requirement: Old banner\nNo longer shown.\n`) });
  assert.strictEqual(run(good, 'check').code, 0);

  const bad = app({ bad: feature([
    '## ADDED Requirements: home\n',
    req('No keyword', 'The app shows a switch.'),
    '### Requirement: No scenario\nThe app SHALL do something.\n',
    req('No then', 'The app SHALL do more.', '#### Scenario: Half\n- WHEN it happens\n'),
    '## MODIFIED Requirements\n',
    req('Where', 'The app SHALL be somewhere.'),
  ].join('\n')) });
  write(bad, 'specs/stray/requirements.md', `# S\n\n${req('Loose', 'The app SHALL float.')}`);
  write(bad, 'specs/stray/progress.md', 'Status: done\n');
  const { out, code } = run(bad, 'check');
  assert.strictEqual(code, 1);
  assert.match(out, /"No keyword": needs a sentence with SHALL or MUST/);
  assert.match(out, /"No scenario": needs at least one "#### Scenario:"/);
  assert.match(out, /scenario "Half" needs WHEN and THEN/);
  assert.match(out, /name the area, e\.g\. "## MODIFIED Requirements: login"/);
  assert.match(out, /"Loose" isn't under an "## ADDED\/MODIFIED\/REMOVED Requirements: <area>" heading/);
});

test('check --skip-drafts leaves out specs whose work hasn\'t started; the living spec is always checked', () => {
  const dir = app({ draft: feature('## ADDED Requirements: home\n\n### Requirement: <name>\n<sentence>\n', 'not started') });
  write(dir, 'specs/current/home.md', `# Home\n\n## Requirements\n\n${req('Dup', 'The app SHALL a.')}\n${req('Dup', 'The app SHALL b.')}`);
  const { out, code } = run(dir, 'check', '--skip-drafts', 'specs/draft/requirements.md', 'specs/current/home.md');
  assert.strictEqual(code, 1);
  assert.doesNotMatch(out, /draft/);
  assert.match(out, /specs\/current\/home\.md:\d+ "Dup": appears twice/);
});

test('merge: ADDED creates the area with sources; later MODIFIED, REMOVED and ADDED apply by name; re-running changes nothing', () => {
  const dir = app({
    one: feature(`## ADDED Requirements: home\n\n${req('Dark mode switch', 'The app SHALL offer a dark mode switch.')}\n${req('Banner', 'The app SHALL show a welcome banner.')}`),
    two: feature(`## MODIFIED Requirements: home\n\n${req('Dark mode switch', 'The app SHALL offer a dark mode switch that follows the system setting.')}\n## REMOVED Requirements: home\n\n### Requirement: Banner\nReplaced by onboarding.\n\n## ADDED Requirements: settings\n\n${req('Language', 'The app SHALL let the user pick a language.')}`),
  });
  assert.match(run(dir, 'merge', 'one').out, /specs\/current\/home\.md: 2 added, 0 changed, 0 removed/);
  const home = read(dir, 'specs/current/home.md');
  assert.match(home, /^# Home\n\n## Requirements\n\n### Requirement: Dark mode switch\nThe app SHALL offer a dark mode switch\.\n\nSource: specs\/one\n\n#### Scenario:/);

  const r = run(dir, 'merge', 'two');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /home\.md: 0 added, 1 changed, 1 removed/);
  assert.match(r.out, /settings\.md: 1 added/);
  const after = read(dir, 'specs/current/home.md');
  assert.match(after, /follows the system setting\.\n\nSource: specs\/two/);
  assert.doesNotMatch(after, /Banner/);
  assert.match(read(dir, 'specs/current/settings.md'), /^# Settings\n/);

  const again = run(dir, 'merge', 'two');
  assert.strictEqual(again.code, 0);
  assert.match(again.out, /"Banner" isn't in specs\/current\/home\.md/);
  assert.strictEqual(read(dir, 'specs/current/home.md'), after, 'unchanged');
  assert.strictEqual(run(dir, 'check').code, 0, 'the merged living spec is well-formed');
});

test('merge given another case of a spec folder\'s name (a lower-case branch) writes the folder\'s own spelling in Source (issues #16, #17)', () => {
  const dir = app({ 'ORDERS-MOBILE': feature(`## ADDED Requirements: orders\n\n${req('Create order', 'The app SHALL create an order.')}`) });
  const r = run(dir, 'merge', 'orders-mobile');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(read(dir, 'specs/current/orders.md'), /^Source: specs\/ORDERS-MOBILE$/m);
  assert.doesNotMatch(read(dir, 'specs/current/orders.md'), /Source: specs\/orders-mobile/);
});

test('merge refuses a wrong change type and changes nothing; removing the last requirement deletes the area file', () => {
  const dir = app({
    one: feature(`## ADDED Requirements: home\n\n${req('Switch', 'The app SHALL show a switch.')}`),
    clash: feature(`## ADDED Requirements: home\n\n${req('Switch', 'The app SHALL show a different switch.')}\n## MODIFIED Requirements: home\n\n${req('Missing', 'The app SHALL exist.')}`),
    gone: feature('## REMOVED Requirements: home\n\n### Requirement: Switch\nNot needed.\n'),
  });
  run(dir, 'merge', 'one');
  const before = read(dir, 'specs/current/home.md');
  const { out, code } = run(dir, 'merge', 'clash');
  assert.strictEqual(code, 1);
  assert.match(out, /"Switch" already exists in specs\/current\/home\.md: list it under MODIFIED instead/);
  assert.match(out, /no requirement "Missing" in specs\/current\/home\.md to modify: list it under ADDED instead/);
  assert.strictEqual(read(dir, 'specs/current/home.md'), before);

  assert.match(run(dir, 'merge', 'gone').out, /last requirement was removed, so the file was deleted/);
  assert.ok(!fs.existsSync(path.join(dir, 'specs/current/home.md')));
});

test('status lists each spec\'s state and task progress, and counts the living spec', () => {
  const dir = app({
    'DM-1': { ...feature('', 'done'), tasks: '- [x] 1. a\n- [x] 2. b\n' },
    'DM-2': { ...feature('', 'in progress — task 2 of 3'), tasks: '- [x] 1. a\n- [ ] 2. b\n- [ ] 3. c\n' },
  });
  write(dir, 'specs/current/home.md', `# Home\n\n${req('One', 'The app SHALL a.')}`);
  const { out } = run(dir, 'status');
  assert.match(out, /DM-1\s+done\s+tasks 2\/2/);
  assert.match(out, /DM-2\s+in progress — task 2 of 3\s+tasks 1\/3/);
  assert.match(out, /Living spec: 1 area\(s\), 1 requirement\(s\)/);
});

test('check: user stories and use cases, when a spec has them, name its requirements and scenarios; an old spec without them passes', () => {
  const good = app({ ok: feature(`## User stories

### US-1: Dark mode
As a night reader, I want a dark mode switch, so that reading at night is easier.
- Requirements: Dark mode switch, "Follows the system, on start"

## Use cases

### UC-1: Read at night
- Actors: night reader
- Stories: US-1
- Main flow: 1. Opens settings 2. Turns dark mode on
- Alternative flows: 2a. The system is already dark → Scenario: Follows the system. 2b. Turned on by hand → Scenario: Dark mode switch works; 2c. Again → Scenario: Dark mode switch works
- Exceptions: none
<!-- the template's guidance, in comments: "3a. <offline, denied permission> → Scenario: <name>" -->

## ADDED Requirements: home

${req('Dark mode switch', 'The app SHALL offer a dark mode switch.')}
${req('Follows the system, on start', 'The app SHALL start dark when the system is dark.', '#### Scenario: Follows the system\n- WHEN the system is dark\n- THEN the app starts dark\n')}`) });
  const ok = run(good, 'check');
  assert.strictEqual(ok.code, 0, ok.out);

  // a plan approves stories before their requirements exist: empty links pass
  const early = app({ early: feature('## User stories\n\n### US-1: Dark mode\nAs a reader, I want dark mode, so that my eyes rest.\n- Requirements:\n\n## Use cases\n\n### UC-1: Read\n- Stories: US-1\n- Alternative flows: none\n') });
  assert.strictEqual(run(early, 'check').code, 0);

  const bad = app({ bad: feature(`## User stories

### US-1: Dark mode
As a night reader, I want a dark mode switch.
- Requirements: Dark mode switch, Missing one

### US-2: Later
As a user, I want more, so that it's better.
- Requirements:

## Use cases

### UC-1: Read at night
- Stories: US-1, US-3
- Exceptions: 3a. Offline → Scenario: No network

## ADDED Requirements: home

${req('Dark mode switch', 'The app SHALL offer a dark mode switch.')}
${req('Orphan', 'The app SHALL do something no story asked for.')}`) });
  const { out, code } = run(bad, 'check');
  assert.strictEqual(code, 1);
  assert.match(out, /line 9: US-1 needs its sentence: "As a <user>, I want <capability>, so that <benefit>\."/);
  assert.match(out, /US-1 names "Missing one", which isn't a requirement in this spec/);
  assert.match(out, /"Orphan" is in no user story/);
  assert.doesNotMatch(out, /"Dark mode switch" is in no user story|US-2/);
  assert.match(out, /UC-1 names US-3, which isn't a story in this spec/);
  assert.match(out, /UC-1 names the scenario "No network", which isn't in this spec/);

  // a spec from before stories, use cases and tests: as it was
  const old = app({ old: feature(`## ADDED Requirements: home\n\n${req('Banner', 'The app SHALL show a banner.')}`, 'done') });
  assert.strictEqual(run(old, 'check').code, 0);
});

// an app with a living spec: what the areas' specs check, a change that modifies one of them, and flows of every kind
function testedApp() {
  const dir = app({
    'HOME-1': feature(`## ADDED Requirements: home\n\n${req('Dark mode switch', 'The app SHALL offer a dark mode switch.', '#### Scenario: Switch turns dark mode on\n- WHEN the user turns it on\n- THEN the screen is dark\n\n#### Scenario: Follows the system\n- WHEN the system is dark\n- THEN the app is dark\n')}`, 'done'),
    'HOME-2': feature(`## ADDED Requirements: home\n\n${req('Banner', 'The app SHALL show a banner.', '#### Scenario: Banner shows\n- WHEN the home screen opens\n- THEN the banner shows\n\n#### Scenario: Banner hides on scroll\n- WHEN the user scrolls\n- THEN the banner hides\n')}`, 'done'),
    'LOGIN-1': feature(`## ADDED Requirements: login\n\n${req('Sign in', 'The app SHALL sign the user in.', '#### Scenario: Correct code\n- WHEN the code is right\n- THEN the home screen shows\n')}`, 'done'),
    'NEW-1': feature(`## MODIFIED Requirements: home\n\n${req('Banner', 'The app SHALL show a banner with the date.', '#### Scenario: Banner shows the date\n- WHEN the home screen opens\n- THEN the banner shows the date\n')}\n## ADDED Requirements: home\n\n${req('Greeting', 'The app SHALL greet the user.', '#### Scenario: Says hello\n- GIVEN a signed-in user\n- WHEN the home screen opens\n- THEN it says hello\n')}`),
  });
  for (const id of ['HOME-1', 'HOME-2', 'LOGIN-1']) run(dir, 'merge', id);
  write(dir, '.maestro/HOME-1.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n# Scenario 1: Switch turns dark mode on\n- tapOn:\n    id: "dark"\n- assertVisible:\n    id: "dark-screen"\n- takeScreenshot: home-1-1\n# Scenario 3: Old toggle\n- assertVisible:\n    id: "toggle"\n');
  write(dir, '.maestro/HOME-2.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n# Scenario 1: Banner shows\n- assertVisible:\n    id: "banner"\n');
  // a block with only its number, as the flow template's "# Scenario 2: …"
  write(dir, '.maestro/LOGIN-1.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n# Scenario 1: …\n- assertVisible:\n    id: "home"\n');
  write(dir, '.maestro/offline-start-sync-1.yaml', 'appId: ${APP_ID}\ntags: [smoke]\n---\n- launchApp\n');
  // "Follows the system" is checked by a Jest test named after it
  write(dir, 'src/__tests__/theme.test.ts', "describe('theme', () => {\n  it('follows the system', () => {});\n});\n");
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

test('tests <id>: the specs and flows behind its areas, what to change or retire, scenarios with no check, flows no spec links to, and the command', () => {
  const dir = testedApp();
  const { out, code } = run(dir, 'tests', 'NEW-1');
  assert.strictEqual(code, 0, out);
  assert.match(out, /^Tests for NEW-1: the area home$/m);
  assert.match(out, /NEW-1 \(this change\): no flow\n {2}HOME-1: \.maestro\/HOME-1\.yaml\n {2}HOME-2: \.maestro\/HOME-2\.yaml/);
  assert.doesNotMatch(out, /LOGIN-1:/, 'another area\'s spec');
  assert.match(out, /MODIFIED "Banner" \(home, from specs\/HOME-2\): \.maestro\/HOME-2\.yaml:4 \(scenario "Banner shows"\)/);
  assert.match(out, /home: "Greeting", scenario "Says hello" \(this change\)/);
  assert.match(out, /home: "Banner", scenario "Banner shows the date" \(this change\)/);
  assert.doesNotMatch(out, /scenario "Follows the system"|scenario "Switch turns dark mode on"|scenario "Banner hides on scroll"/, 'checked by Jest, a flow block, or replaced by this change');
  assert.match(out, /To retire[^\n]*\n {2}\.maestro\/HOME-1\.yaml:10 # Scenario 3: Old toggle/);
  assert.match(out, /Flows no spec links to[^\n]*\n {2}\.maestro\/offline-start-sync-1\.yaml \(tags: smoke\)/);
  assert.match(out, /Run them: sh scripts\/amk\/verify\.sh all --spec NEW-1,HOME-1,HOME-2 --label NEW-1$/m);

  // a release: every area, and every flow. A spec not merged yet keeps its flow's blocks
  write(dir, '.maestro/NEW-1.yaml', 'appId: ${APP_ID}\n---\n- launchApp\n# Scenario 2: Says hello\n- assertVisible:\n    id: "hello"\n');
  // a spec whose id starts others' (HOME, HOME-1): their flows are its flows too, and each block is listed once
  write(dir, 'specs/HOME/progress.md', 'Status: done\n');
  const all = run(dir, 'tests');
  assert.strictEqual((all.out.match(/HOME-1\.yaml:10 # Scenario 3: Old toggle/g) || []).length, 1, all.out);
  assert.match(all.out, /^Tests for a release: every area of the living spec \(2\)$/m);
  assert.match(all.out, /LOGIN-1: \.maestro\/LOGIN-1\.yaml/);
  assert.match(all.out, /home: "Banner", scenario "Banner hides on scroll" \(specs\/HOME-2\)/);
  assert.doesNotMatch(all.out, /scenario "Correct code"|LOGIN-1\.yaml:4|NEW-1\.yaml/, 'a block found by its number, and an unmerged spec\'s');
  assert.match(all.out, /Run them: sh scripts\/amk\/verify\.sh all --label release$/m);
  assert.strictEqual(run(dir, 'tests', 'NOPE').code, 1);
});

test('flow <id> writes a block for each scenario, never over a flow that\'s there, and lists the blocks it\'s missing', () => {
  const dir = testedApp();
  write(dir, 'specs/_templates/flow.yaml', fs.readFileSync(path.join(__dirname, '../stacks/react-native/template/specs/_templates/flow.yaml'), 'utf8'));
  assert.match(run(dir, 'flow', 'NEW-1').out, /\.maestro\/NEW-1\.yaml: a block for each of the 2 scenarios/);
  const text = read(dir, '.maestro/NEW-1.yaml');
  assert.match(text, /^appId: \$\{APP_ID\}[^\n]*\n[\s\S]*- extendedWaitUntil:/m, 'the template\'s start');
  assert.match(text, /# Scenario 1: Banner shows the date\n# {3}WHEN the home screen opens\n# {3}THEN the banner shows the date\n/);
  assert.match(text, /# Scenario 2: Says hello\n# {3}GIVEN a signed-in user\n[\s\S]*- takeScreenshot: NEW-1-2-says-hello\n$/);
  assert.doesNotMatch(text, /^- assertVisible/m, 'the assertions are left to write');

  fs.appendFileSync(path.join(dir, 'specs/NEW-1/requirements.md'), '\n#### Scenario: Says goodbye\n- WHEN the user leaves\n- THEN it says goodbye\n');
  const again = run(dir, 'flow', 'NEW-1');
  assert.match(again.out, /\.maestro\/NEW-1\.yaml already there, so nothing was written\. Blocks missing[^\n]*\n {2}# Scenario 3: Says goodbye$/m);
  assert.strictEqual(read(dir, '.maestro/NEW-1.yaml'), text);
  assert.match(run(dir, 'flow', 'LOGIN-1').out, /Each of the 1 scenarios has a block/);
});

test('branch <id> --worktree: the feature in a folder beside the app, with the spec\'s draft and the kit\'s untracked files, local files listed not copied; an approved branch moves there; remove-worktree after merging', () => {
  const dir = tmpDir('amk-spec-wt-');
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (cwd, m) => { g(cwd, 'add', '-A'); g(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', m); };
  g(dir, 'init', '-q', '-b', 'main');
  write(dir, 'package.json', '{"name":"app"}\n');
  write(dir, '.gitignore', '.rulesync/\n.env\n.amk/\n');
  commit(dir, 'app');
  write(dir, '.rulesync/hooks.jsonc', '{}\n');
  write(dir, '.env', 'API_KEY=not-read\n');
  // a new feature, its draft not committed yet
  write(dir, 'specs/X-1/requirements.md', '# X-1: draft\n');
  const made = run(dir, 'branch', 'X-1', '--worktree');
  const wt = tmpDir.track(path.join(path.dirname(dir), `${path.basename(dir)}-X-1`));
  assert.strictEqual(made.code, 0, made.out);
  assert.strictEqual(g(wt, 'branch', '--show-current'), 'feature/X-1');
  assert.strictEqual(g(dir, 'branch', '--show-current'), 'main', 'this folder stays where it was');
  assert.ok(fs.existsSync(path.join(wt, 'specs/X-1/requirements.md')) && !fs.existsSync(path.join(dir, 'specs/X-1')), 'the draft moved');
  assert.match(fs.readFileSync(path.join(wt, 'specs/X-1/progress.md'), 'utf8'), /started from main/);
  assert.ok(fs.existsSync(path.join(wt, '.rulesync/hooks.jsonc')), 'the kit\'s untracked files');
  assert.ok(!fs.existsSync(path.join(wt, '.env')), 'a local file is never copied');
  // (as git writes the folders: their real paths, the long form on Windows, so by their names)
  const base = path.basename(dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(made.out, new RegExp(`! cp \\S*${base}[\\\\/]\\.env \\S*${base}-X-1[\\\\/]\\.env`), made.out);
  assert.match(made.out, /Open a session there \(.+\), then: sh scripts\/amk\/worktree-setup\.sh \(its node_modules, then the iOS pods\), and \/m-feature specs\/X-1\/requirements\.md\./);
  // a feature built here so far, approved: this folder goes back to main, the branch moves
  g(dir, 'switch', '-q', '-c', 'feature/X-2');
  write(dir, 'specs/X-2/progress.md', '## Log\n- 2026-12-07 10:00: started from main (its PR goes to main)\n');
  commit(dir, 'docs(spec): X-2 approved');
  const moved = run(dir, 'branch', 'X-2', '--worktree');
  const wt2 = path.join(path.dirname(dir), `${path.basename(dir)}-X-2`);
  assert.strictEqual(moved.code, 0, moved.out);
  assert.strictEqual(g(dir, 'branch', '--show-current'), 'main');
  assert.strictEqual(g(wt2, 'branch', '--show-current'), 'feature/X-2');
  assert.match(moved.out, /and \/m-continue X-2\./);
  // merged: status says its folder can go; remove-worktree removes it
  g(dir, 'merge', '-q', '--ff-only', 'feature/X-2');
  assert.match(run(dir, 'status').out, /feature\/X-2 is merged, and its folder beside the app can go \(its build output with it\): node scripts\/amk\/specs\.js remove-worktree X-2/);
  const removed = run(dir, 'remove-worktree', 'X-2');
  assert.strictEqual(removed.code, 0, removed.out);
  assert.ok(!fs.existsSync(wt2));
  assert.match(removed.out, /feature\/X-2 is merged: git branch -d feature\/X-2 deletes it too/);
  // one with work not committed stays
  write(wt, 'src/new.js', 'x\n');
  assert.strictEqual(run(dir, 'remove-worktree', 'X-1').code, 1);
  assert.ok(fs.existsSync(wt));
  fs.rmSync(wt, { recursive: true, force: true });
});

test('in a planning folder (the plan branch): start and status name the app\'s folder to build in', () => {
  const dir = tmpDir('amk-spec-planfolder-');
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  g(dir, 'init', '-q', '-b', 'main');
  write(dir, 'specs/plan.md', '# Plan\n');
  g(dir, 'add', '-A'); g(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'app');
  const planDir = `${dir}-plan`;
  g(dir, 'worktree', 'add', '-q', '-b', 'plan', planDir);
  const started = run(planDir, 'start');
  assert.strictEqual(started.code, 1);
  // (git writes the folder its own way: forward slashes on Windows too)
  const named = /This folder is on the plan branch, for planning: build in the app's folder, (.+): open a session there, then \/m-feature build \(or m-continue\)\./.exec(started.out);
  assert.ok(named, started.out);
  assert.strictEqual(path.basename(named[1].replace(/\\/g, '/')), path.basename(dir));
  assert.match(run(planDir, 'status').out, /This folder is for planning\. Features are built in the app's folder, \S+: open a session there/);
  fs.rmSync(planDir, { recursive: true, force: true });
});

test('flows of an app\'s other flavor, in .maestro/<flavor>/: tests lists them, flow finds one there, and flow --flavor writes there', () => {
  const dir = tmpDir('amk-spec-variant-');
  write(dir, 'specs/M-1/requirements.md', '# M-1\n\n## ADDED Requirements: team\n\n### Requirement: Reps\nThe app SHALL list reps.\n\n#### Scenario: A list\n- GIVEN reps\n- WHEN it opens\n- THEN they show\n');
  write(dir, 'specs/M-2/requirements.md', '# M-2\n\n## ADDED Requirements: team\n\n### Requirement: Stats\nThe app SHALL show stats.\n\n#### Scenario: Numbers\n- GIVEN calls\n- WHEN it opens\n- THEN numbers show\n');
  write(dir, '.maestro/manager/M-1.yaml', 'appId: x\n---\n# Scenario 1: A list\n- launchApp\n');
  assert.match(run(dir, 'tests', 'M-1').out, /M-1 \(this change\): \.maestro\/manager\/M-1\.yaml/);
  assert.match(run(dir, 'flow', 'M-1').out, /^\.maestro\/manager\/M-1\.yaml already there, so nothing was written/m);
  assert.match(run(dir, 'flow', 'M-2', '--flavor', 'manager').out, /^\.maestro\/manager\/M-2\.yaml: a block for each of the 1 scenarios/m);
  assert.ok(fs.existsSync(path.join(dir, '.maestro/manager/M-2.yaml')) && !fs.existsSync(path.join(dir, '.maestro/M-2.yaml')));
});

test('status: specs not done in another git worktree or on a local branch, with where; and kit files kept out of git that aren\'t AGENTS.md\'s version', () => {
  const dir = tmpDir('amk-spec-away-');
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const commitAll = m => { g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', m); };
  g('init', '-q', '-b', 'main');
  write(dir, 'specs/A-1/progress.md', 'Status: done\n');
  write(dir, '.gitignore', '.claude/\n');
  commitAll('a');
  g('worktree', 'add', '-q', '-b', 'worktree-b', '.claude/worktrees/b');
  write(path.join(dir, '.claude/worktrees/b'), 'specs/B-2/progress.md', 'Status: in progress — task 1 of 12\n');
  g('switch', '-q', '-c', 'feature/c');
  write(dir, 'specs/C-3/progress.md', 'Status: not started\n');
  write(dir, 'specs/D-4/progress.md', 'Status: done\n');
  commitAll('c');
  g('switch', '-q', 'main');
  const out = run(dir, 'status').out;
  assert.match(out, /^Not done, elsewhere in this repository \(m-continue works on one there\):\n {2}B-2 {2}in progress — task 1 of 12 {2}in the git worktree \S+\.claude\/worktrees\/b \(branch worktree-b\)\n {2}C-3 {2}not started {2}on the branch feature\/c \(git switch feature\/c\)\n/m);
  assert.doesNotMatch(out, /D-4|A-1 .*elsewhere/);
  assert.doesNotMatch(out, /^! /m);
  write(dir, 'AGENTS.md', '<!-- KIT:START agentic-mobile-kit 0.17.5 -->\n');
  write(dir, '.gitignore', '.claude/\n.rulesync\n');
  assert.match(run(dir, 'status').out, /^! This checkout's copies of the kit's files kept out of git .* run npx agentic-mobile-kit@latest sync in this folder\.$/m);
});

test('flow blocks: "# Scenario 3: …" and "# Scenario: …" start a block; a comment that only starts with the word (the flow template\'s) doesn\'t', () => {
  const { flowBlocks } = require(path.join(path.dirname(SCRIPT), 'specs.js'));
  const flow = 'appId: x\n---\n# - The app keeps its data: clear it only for a\n#   scenario that needs a fresh install: onboarding.\n- launchApp\n# Scenario 1: Home\n- assertVisible: "Home"\n# scenario: Settings\n- tapOn: { id: "s" }\n# Scenario 3 Profile\n- assertVisible: "Me"\n# Scenario Log out works\n- tapOn: { id: "out" }\n';
  assert.deepStrictEqual(flowBlocks(flow).map(b => [b.n, b.name]), [[1, 'Home'], [0, 'Settings'], [3, 'Profile'], [0, 'Log out works']]);
});

test('a spec\'s flows in a folder --spec doesn\'t look in get --flow; no flow at all says so; merge takes a spec\'s own requirement again', () => {
  const dir = tmpDir('amk-spec-nested-');
  write(dir, 'specs/R-1/requirements.md', '# R-1\n\n## ADDED Requirements: reports\n\n### Requirement: Retry\nThe app SHALL retry.\n\n#### Scenario: A retry\n- GIVEN a failure\n- WHEN it opens\n- THEN it retries\n');
  write(dir, 'specs/R-1/progress.md', 'Status: in progress — task 1 of 1\n');
  write(dir, 'specs/N-1/requirements.md', '# N-1\n\n## ADDED Requirements: notes\n\n### Requirement: Note\nThe app SHALL note.\n\n#### Scenario: A note\n- GIVEN x\n- WHEN y\n- THEN z\n');
  write(dir, '.maestro/mock/R-1-retry.yaml', 'appId: x\n---\n# Scenario 1: A retry\n- launchApp\n');
  const out = run(dir, 'tests', 'R-1').out;
  assert.doesNotMatch(out, /Flows no spec links to/, 'the flow is the spec\'s, by its file name');
  assert.doesNotMatch(out, /--spec R-1/);
  assert.match(out, /Run \.maestro\/mock\/R-1-retry\.yaml, in a folder --spec doesn't look in: sh scripts\/amk\/verify\.sh all --flow \.maestro\/mock\/R-1-retry\.yaml --label R-1/);
  assert.match(run(dir, 'tests', 'N-1').out, /No flow checks N-1 yet, so a device run would only open the app: write \.maestro\/N-1\.yaml/);
  // changed after its approval, and merged again: its own requirement is replaced, not refused
  assert.strictEqual(run(dir, 'merge', 'R-1').code, 0);
  write(dir, 'specs/R-1/requirements.md', read(dir, 'specs/R-1/requirements.md').replace('SHALL retry.', 'SHALL retry twice.'));
  const again = run(dir, 'merge', 'R-1');
  assert.strictEqual(again.code, 0, again.out);
  assert.match(read(dir, 'specs/current/reports.md'), /SHALL retry twice\./);
});

test('a scenario\'s check: a block with a short name elsewhere isn\'t one; describe() and it.each() titles are', () => {
  const { blockFor } = require(SCRIPT);
  assert.strictEqual(blockFor([{ name: 'Save' }], null, 'a photo whose save fails does not block Submit'), undefined);
  assert.ok(blockFor([{ name: 'Login works' }], null, 'login works'));
  assert.ok(blockFor([{ name: 'a photo whose save fails' }], null, 'a photo whose save fails does not block Submit'));
  const dir = tmpDir('amk-spec-jest-');
  write(dir, '__tests__/a.test.js', "describe('A photo save fails', () => { it('x', () => {}); });\nit.each([[1, 2], [3, 4]])('Opened from a notification: %s', () => {});\n");
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const titles = spawnSync(process.execPath, ['-e', `process.chdir(${JSON.stringify(dir)}); console.log(JSON.stringify(require(${JSON.stringify(SCRIPT)}).jestTests().map(t => t.title)))`], { encoding: 'utf8' }).stdout;
  assert.deepStrictEqual(JSON.parse(titles), ['A photo save fails', 'x', 'Opened from a notification: %s']);
});

test('kit-files: a git worktree made without the kit\'s files kept out of git gets them from the main checkout, so its git hooks run; remove-worktree finds a folder that moved branch, and keeps its evidence', () => {
  const dir = tmpDir('amk-spec-kitfiles-');
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (cwd, m) => { g(cwd, 'add', '-A'); g(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', m); };
  g(dir, 'init', '-q', '-b', 'main');
  write(dir, '.gitignore', '.githooks/\n.agents/\n.claude/\n.amk/\n');
  commit(dir, 'app');
  write(dir, '.githooks/pre-commit', '#!/bin/sh\necho KIT-HOOK >> "$(git rev-parse --show-toplevel)/.hook-ran"\n');
  fs.chmodSync(path.join(dir, '.githooks/pre-commit'), 0o755);
  write(dir, '.agents/skills/m-test/SKILL.md', '# m-test\n');
  g(dir, 'config', 'core.hooksPath', '.githooks');
  // as Claude Code's EnterWorktree makes one: inside the checkout, with only what git tracks
  g(dir, 'worktree', 'add', '-q', '.claude/worktrees/w', '-b', 'w');
  const wt = path.join(dir, '.claude/worktrees/w');
  const copied = run(wt, 'kit-files');
  assert.match(copied.out, /^Copied from the main checkout 2 kit file\(s\) git doesn't track here/, copied.out);
  assert.ok(fs.existsSync(path.join(wt, '.agents/skills/m-test/SKILL.md')), 'the skills\' links resolve');
  assert.ok(!fs.existsSync(path.join(wt, '.claude/worktrees')), 'not the worktree itself');
  if (process.platform !== 'win32') {
    write(wt, 'a.txt', 'x\n');
    commit(wt, 'b');
    assert.ok(fs.existsSync(path.join(wt, '.hook-ran')), 'the kit\'s hook ran in the worktree');
  }
  assert.strictEqual(run(wt, 'kit-files').out, '', 'once');
  assert.strictEqual(run(dir, 'kit-files').out, '', 'the main checkout has them');
  // a feature's folder beside the app that moved to a release branch: found by its folder; its evidence stays
  const beside = tmpDir.track(path.join(path.dirname(dir), `${path.basename(dir)}-F-1`));
  g(dir, 'worktree', 'add', '-q', beside, '-b', 'release/v1.0.0');
  write(beside, '.amk/evidence/F-1/android/shot.png', 'png');
  const removed = run(dir, 'remove-worktree', 'F-1');
  assert.strictEqual(removed.code, 0, removed.out);
  assert.ok(!fs.existsSync(beside));
  assert.ok(fs.existsSync(path.join(dir, '.amk/evidence/F-1/android/shot.png')));
  assert.match(removed.out, /Its evidence is kept in .+ \(F-1\)/);
});
