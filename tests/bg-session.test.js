// Run: node --test tests/bg-session.test.js
// A Claude Code background session kept out of the checkout it starts in (issue #22): the agent is told at the start,
// specs.js starts and switches no branch there, and letting background sessions edit it is the user's own setting
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const AMK = path.join(__dirname, '../stacks/react-native/template/scripts/amk');

function repo() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'amk-bg-')));
  const main = path.join(base, 'app');
  fs.mkdirSync(path.join(main, 'scripts'), { recursive: true });
  fs.cpSync(AMK, path.join(main, 'scripts/amk'), { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', main, ...a], { stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init');
  git('worktree', 'add', '-q', path.join(base, 'app-x'), '-b', 'feature/x');
  fs.mkdirSync(path.join(base, 'job'));
  fs.mkdirSync(path.join(base, 'home'));
  return { base, main, wt: path.join(base, 'app-x') };
}
const env = (r, more = {}) => ({ ...process.env, CLAUDE_JOB_DIR: path.join(r.base, 'job'), CLAUDE_CONFIG_DIR: path.join(r.base, 'home'), ...more });
const hook = (r, cwd, e = env(r)) => spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(r.main, 'scripts/amk/bg-session.js'))}).hook()`],
  { cwd, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd }), env: e, encoding: 'utf8' }).stdout;

test('a background session kept out of its checkout is told so at the start, with the choices; elsewhere, nothing', () => {
  const r = repo();
  const note = hook(r, r.main);
  assert.match(note, /background session is kept out of this checkout/);
  assert.match(note, /specs\.js branch <id> --worktree/);
  assert.match(note, /! node scripts\/amk\/bg-session\.js allow/);
  assert.match(note, /never made another way/);
  assert.strictEqual(hook(r, r.wt), '', 'in a worktree it can edit');
  const { CLAUDE_JOB_DIR, ...plain } = env(r);
  assert.strictEqual(hook(r, r.main, plain), '', 'not a background session');
  fs.writeFileSync(path.join(r.base, 'job/state.json'), '{"bgIsolation":"none"}');
  assert.strictEqual(hook(r, r.main), '', 'sent to the background from a terminal: it edits where it was');
  fs.rmSync(r.base, { recursive: true, force: true });
});

test('specs.js starts or switches no branch in a checkout the session is kept out of; in the feature\'s folder it does', () => {
  const r = repo();
  const specs = (cwd, ...a) => spawnSync(process.execPath, [path.join(cwd, 'scripts/amk/specs.js'), ...a], { cwd, env: env(r), encoding: 'utf8' });
  for (const a of [['branch', 'y', '--here'], ['start']]) {
    const out = specs(r.main, ...a);
    assert.strictEqual(out.status, 5, a.join(' '));
    assert.match(out.stderr, /kept out of this checkout/);
  }
  assert.strictEqual(execFileSync('git', ['-C', r.main, 'branch', '--show-current'], { encoding: 'utf8' }).trim(), 'main');
  fs.cpSync(path.join(r.main, 'scripts'), path.join(r.wt, 'scripts'), { recursive: true });
  assert.notStrictEqual(specs(r.wt, 'branch', 'x', '--here').status, 5, 'in a worktree it goes on');
  fs.rmSync(r.base, { recursive: true, force: true });
});

test('allow, which the user runs, lets background sessions edit the checkout, in their own settings that git leaves out', () => {
  const r = repo();
  const local = path.join(r.main, '.claude/settings.local.json');
  fs.mkdirSync(path.dirname(local));
  fs.writeFileSync(local, '{"permissions":{"allow":["Bash(ls)"]}}\n');
  const out = spawnSync(process.execPath, ['scripts/amk/bg-session.js', 'allow'], { cwd: r.main, env: env(r), encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(local, 'utf8')), { permissions: { allow: ['Bash(ls)'] }, worktree: { bgIsolation: 'none' } });
  assert.strictEqual(spawnSync('git', ['-C', r.main, 'check-ignore', '-q', '.claude/settings.local.json']).status, 0, 'git leaves it out');
  // allowed, it shares the checkout with the user: told so, and to keep to its branch
  const shared = hook(r, r.main);
  assert.match(shared, /edits this checkout .* itself/);
  assert.match(shared, /git branch --show-current/);
  assert.doesNotMatch(shared, /kept out/);
  fs.rmSync(r.base, { recursive: true, force: true });
});
