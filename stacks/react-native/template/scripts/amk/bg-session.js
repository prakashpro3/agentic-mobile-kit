#!/usr/bin/env node
// A Claude Code background session (claude --bg, agent view) is kept out of the checkout it starts in: Claude Code
// refuses its edits there until it moves into a git worktree, unless worktree.bgIsolation is "none". Its shell isn't
// kept out, so an edit refused and then made through a script left a change half applied (issue #22). Claude Code sets
// CLAUDE_JOB_DIR (~/.claude/jobs/<id>) in these sessions, and its state.json says bgIsolation "none" for one sent to the
// background from a terminal (/bg), which goes on editing where it was. Without CLAUDE_JOB_DIR none of this applies.
//   node scripts/amk/bg-session.js         says whether this session is kept out of this checkout, and what to ask
//   node scripts/amk/bg-session.js allow   the user runs it (with ! before it, in the session): background sessions
//                                          then edit this checkout, in .claude/settings.local.json, theirs alone
// The session-start hook (.rulesync/hooks.jsonc) gives the agent the note; guard.js refuses shell commands that change
// files or the branch there; specs.js refuses to start or switch a branch there.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// (the native one: on Windows it also spells out a short 8.3 name, C:\\Users\\RUNNER~1, as git writes it in full)
const real = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const within = (p, dir) => { const r = path.relative(dir, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

// a background session in the repository dir is in: { main, linked, allowed } (allowed: worktree.bgIsolation "none", so
// it edits the checkout, which the user may be working in too), or null when it's none or was sent there from a terminal
function background(dir = process.cwd()) {
  const job = process.env.CLAUDE_JOB_DIR;
  if (!job) return null;
  const state = json(path.join(job, 'state.json'));
  if (state && state.bgIsolation === 'none') return null;
  let list;
  try { list = execFileSync('git', ['-C', dir, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
  const [main, ...linked] = [...list.matchAll(/^worktree (.+)$/gm)].map(m => real(m[1]));
  if (!main) return null;
  const off = s => Boolean(s && s.worktree && s.worktree.bgIsolation === 'none');
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const allowed = [path.join(main, '.claude/settings.json'), path.join(main, '.claude/settings.local.json'), path.join(home, 'settings.json')].some(f => off(json(f)));
  return { main, linked, allowed };
}
// the checkout this session is kept out of: { main, linked }, or null when it isn't
const keptOut = dir => { const b = background(dir); return b && !b.allowed ? b : null; };
// a folder in the main checkout itself, not in one of its worktrees (Claude Code makes its own inside it: .claude/worktrees/)
const inMain = (k, p) => { const f = real(p); return within(f, k.main) && !k.linked.some(l => within(f, l)); };

const choices = main => [
  `Before the first change, or in the message asking to approve a plan, say so and ask the user where to work:`,
  `- a folder of its own (Recommended): for a feature, node scripts/amk/specs.js branch <id> --worktree (beside the app); else Claude Code's EnterWorktree (it starts from the remote's default branch: check that's the base you need). Claude Code accepts edits in a git worktree. Run sh scripts/amk/worktree-setup.sh there before its first check or build;`,
  `- let background sessions edit this checkout: the user types ! node scripts/amk/bg-session.js allow (it's theirs to run). Every background session in this repository then edits ${main}, where they may be working too;`,
  `- a normal session: claude in a terminal, in ${main}.`,
  `A change refused here is never made another way: not through the shell, a script or another tool.`,
].join('\n');
const note = k => `This Claude Code background session is kept out of this checkout (${k.main}): Claude Code refuses edits to its files until the session moves into a git worktree, and the kit's guard refuses shell commands that change them or the branch.\n${choices(k.main)}`;

// one allowed to edit the checkout shares it with the user: a branch either switches moves under the other
const shared = b => `This Claude Code background session edits this checkout (${b.main}) itself (worktree.bgIsolation is "none"), where the user may be working too: a branch they switch moves under you, and yours under them. For work that changes files, recommend a folder of its own before starting (for a feature, node scripts/amk/specs.js branch <id> --worktree); before each commit, check you're still on your branch (git branch --show-current).`;

// SessionStart: the note, as context for the agent, when this background session starts in the checkout itself
function hook() {
  let p = {};
  try { p = JSON.parse(fs.readFileSync(0, 'utf8')); } catch {}
  const dir = p.cwd || process.cwd();
  const b = background(dir);
  if (b && inMain(b, dir)) console.log(b.allowed ? shared(b) : note(b));
}

function allow(dir = process.cwd()) {
  let top;
  try { top = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { top = dir; }
  const file = path.join(top, '.claude/settings.local.json');
  const s = json(file) || {};
  s.worktree = { ...(s.worktree || {}), bgIsolation: 'none' };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(s, null, 2)}\n`);
  // the user's own, never committed: git leaves it out here, in this clone only, when the project's .gitignore doesn't
  const git = (...a) => { try { return execFileSync('git', ['-C', top, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
  const exclude = git('rev-parse', '--git-path', 'info/exclude');
  if (exclude && git('check-ignore', '-q', '.claude/settings.local.json') === null) {
    const f = path.resolve(top, exclude);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, '\n.claude/settings.local.json\n');
  }
  console.log(`Background sessions now edit ${top} (worktree.bgIsolation "none" in .claude/settings.local.json). To keep them out again, remove that line.`);
}

module.exports = { keptOut, background, inMain, choices, note, hook };

if (require.main === module) {
  if (process.argv[2] === 'allow') allow();
  else {
    const k = keptOut();
    console.log(k && inMain(k, process.cwd()) ? note(k) : 'This session isn\'t kept out of this folder: it can edit it.');
  }
}
