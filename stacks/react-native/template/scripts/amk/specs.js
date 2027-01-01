#!/usr/bin/env node
// Specs: check their format, fold a finished feature into the living spec, find a change's tests, and show progress.
//   node scripts/amk/specs.js check [--skip-drafts] [files…]   format of specs/<id>/requirements.md and specs/current/*.md
//                                             (default: all; --skip-drafts leaves out specs whose work hasn't started)
//   node scripts/amk/specs.js merge <id>       apply specs/<id>/requirements.md's ADDED/MODIFIED/REMOVED sections to specs/current/
//   node scripts/amk/specs.js tests [<id>]     the tests of the areas <id> changes (every area, for a release): the specs and
//                                             flows behind them, what to change or retire, scenarios with no check, flows
//                                             no spec links to, and the verify.sh command that runs them
//   node scripts/amk/specs.js flow <id>        write .maestro/<id>.yaml with a "# Scenario" block for each scenario; with a
//                                             flow already there, list the blocks it's missing instead. --flavor <name>:
//                                             in .maestro/<name>/, where an app's other flavor keeps its flows
//   node scripts/amk/specs.js status           each spec's status and task progress, the living spec's size, and the plan's
//                                             features (specs/plan.md on the plan branch): where each stands, and sizes
//   node scripts/amk/specs.js check --plan     the plan: its features table, each planned spec, and what they get wrong
//                                             together (a requirement added twice, a missing dependency, a loop, …)
//   node scripts/amk/specs.js plan-folder [--make]  what it would make, or with --make (once the user agreed) makes it:
//                                             a second folder of this repository on the plan branch, to plan in while a
//                                             build runs here, with the kit's files git doesn't track copied in
//   node scripts/amk/specs.js start [<id>]     build a planned feature: the next ready one (approved, not taken, its
//                                             dependencies built or on the build's stack), or <id>. Makes feature/<id>
//                                             from main or the top of the stack, with the spec as of its approval commit.
//                                             Exits 3 when none is ready, 4 when the living spec changed under it
//                                             (start and branch exit 5 in a Claude Code background session kept out of
//                                             this checkout: scripts/amk/bg-session.js)
//   node scripts/amk/specs.js changed-flows    the flows that reach what this branch changed since main: those using a
//                                             testID a changed file sets (or running a subflow that does), and the flows
//                                             changed themselves; verify.sh --changed runs them
//   node scripts/amk/specs.js branch <id> --worktree   the same in a folder of its own beside the app (../<app>-<id>), for a
//                                             library or native SDK change; remove-worktree <id> removes it after merging
//   node scripts/amk/specs.js branch <id> --here   a feature built feature by feature: makes feature/<id> (--here or --worktree,
//                                             as the user chose: without either it says to ask), on a feature branch
//                                             not merged into main yet when there is one (the one you're on, else the
//                                             newest: part 1 of a feature split in parts), so it has that code; else main
//   node scripts/amk/specs.js kit-files        in a git worktree made without them (Claude Code's EnterWorktree), the kit's
//                                             files the main checkout keeps out of git, copied in: its hooks, skills
//   node scripts/amk/specs.js import <file>    a CSV export (a spreadsheet saved as CSV) or a Trello board's JSON export,
//                                             a line per row or open card, as outside text to plan from
// A requirement is "### Requirement: <name>", a sentence with SHALL or MUST, and at least one
// "#### Scenario: <case>" with WHEN and THEN. Changes are "## ADDED Requirements: <area>" (and MODIFIED, REMOVED),
// where <area> names the file specs/current/<area>.md. User stories and use cases, when a spec has them, name its
// requirements and scenarios. Format: specs/current/README.md and specs/_templates/requirements.md.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const [cmd, ...args] = process.argv.slice(2);
const read = f => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } };
const key = name => name.trim().toLowerCase();
const bare = s => s.trim().replace(/^["'`*_]+|["'`*_.]+$/g, '').trim();

// ---------- scenarios, and the flow blocks that check them (rn-check.js uses these too) ----------
const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// two names of the same scenario: one holds the other, whatever the case and punctuation
const same = (a, b) => { a = norm(a || ''); b = norm(b || ''); return Boolean(a && b) && (a.includes(b) || b.includes(a)); };
// a flow without its comments (each comment character a space, so positions stay): # outside quotes starts one
function stripYamlComments(text) {
  return text.split('\n').map(l => {
    let quote = null;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (quote) { if (c === quote) quote = null; } else if (c === '"' || c === "'") quote = c;
      else if (c === '#' && (i === 0 || /\s/.test(l[i - 1]))) return l.slice(0, i) + ' '.repeat(l.length - i);
    }
    return l;
  }).join('\n');
}
// a spec's "#### Scenario: <name>" headings in order: number, name, line, and its steps (GIVEN, WHEN, THEN)
function scenarios(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^#### Scenario:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const steps = [];
    for (let j = i + 1; j < lines.length && !/^#{1,4} /.test(lines[j]); j++) if (lines[j].trim()) steps.push(lines[j].trim().replace(/^[-*]\s*/, ''));
    out.push({ n: out.length + 1, name: m[1].trim(), line: i + 1, steps });
  }
  return out;
}
// a flow's "# Scenario <n>: <name>" blocks: number (0 without one), name, line, and its steps without comments
function flowBlocks(text) {
  text = text.replace(/\r\n/g, '\n');
  const code = stripYamlComments(text).split('\n');
  const out = [];
  text.split('\n').forEach((l, i) => {
    // "# Scenario 3: …", "# scenario: …", "# Scenario Login": a number or a colon after the word, or the word capitalised;
    // not prose that starts with it (the flow template's "#   scenario that needs a fresh install")
    const m = /^\s*#\s*scenario\b\s*(\d+)?\s*([:.)-])?\s*(.*)$/i.exec(l);
    if (m && (m[1] || m[2] || /^\s*#\s*Scenario\b/.test(l))) out.push({ n: Number(m[1]) || 0, name: m[3].trim(), line: i + 1, code: '' });
    else if (out.length) out[out.length - 1].code += `${code[i]}\n`;
  });
  return out;
}
// the block that checks scenario n (its number in its own spec) named name: by number, else by name
// a block named as the scenario: the same name, or one holding the other when the shorter has three words or more (a
// block "Save" in another flow doesn't check "a photo whose save fails …")
const near = (a, b) => { const [x, y] = [norm(a || ''), norm(b || '')].sort((p, q) => p.length - q.length); return Boolean(x) && (x === y || (x.split(' ').length >= 3 && y.includes(x))); };
const blockFor = (bs, n, name) => (n && bs.find(b => b.n === n)) || bs.find(b => near(b.name, name));
// the flows verify.sh runs (not the copies it makes for a moment, .amk-*), and a spec's: those named <id>…
const allFlows = (dir = '.maestro') => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f) && !f.startsWith('.amk-')).sort() : []);
// and the flows of an app's other flavors or schemes, in a folder of their own (.maestro/manager/), as manager/<file>
const variantFlows = () => (fs.existsSync('.maestro') ? fs.readdirSync('.maestro', { withFileTypes: true })
  .filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'subflows').flatMap(e => allFlows(`.maestro/${e.name}`).map(f => `${e.name}/${f}`)) : []);
const flowsOf = (id, flows) => flows.filter(f => path.basename(f).toLowerCase().startsWith(id.toLowerCase()));
// a flow's tags, from its header: tags: [smoke, login], or one a line below tags:
function tagsOf(text) {
  const head = text.replace(/\r\n/g, '\n').split(/^---\s*$/m)[0].split('\n');
  const at = head.findIndex(l => /^tags\s*:/.test(l));
  if (at < 0) return [];
  const inline = head[at].replace(/^tags\s*:/, '').trim();
  const below = [];
  for (let i = at + 1; i < head.length && /^\s+-\s*\S/.test(head[i]); i++) below.push(head[i].replace(/^\s+-\s*/, ''));
  return (inline ? inline.replace(/^\[|\]$/g, '').split(',') : below).map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

// "### Requirement:" blocks between lines [from, to): each runs to the next heading of level 1-3
function blocks(lines, from = 0, to = lines.length) {
  const out = [];
  for (let i = from; i < to; i++) {
    const m = /^### Requirement:\s*(.*?)\s*#*\s*$/.exec(lines[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < to && !/^#{1,3} /.test(lines[j])) j++;
    out.push({ name: m[1], line: i + 1, start: i, end: j, lines: lines.slice(i, j) });
    i = j - 1;
  }
  return out;
}

// a requirement that's in force: one SHALL/MUST statement and scenarios with WHEN and THEN
function blockProblems(b) {
  const p = [];
  if (!b.name) p.push('needs a name after "Requirement:"');
  const body = b.lines.slice(1);
  const firstScenario = body.findIndex(l => /^#### Scenario:/.test(l));
  const statement = firstScenario < 0 ? body : body.slice(0, firstScenario);
  if (!statement.some(l => /\b(SHALL|MUST)\b/.test(l))) p.push('needs a sentence with SHALL or MUST before its scenarios');
  if (firstScenario < 0) p.push('needs at least one "#### Scenario:"');
  for (let i = 0; i < body.length; i++) {
    const m = /^#### Scenario:\s*(.*)$/.exec(body[i]);
    if (!m) continue;
    let j = i + 1;
    while (j < body.length && !/^#### /.test(body[j])) j++;
    const text = body.slice(i + 1, j).join('\n');
    if (!/\bWHEN\b/.test(text) || !/\bTHEN\b/.test(text)) p.push(`scenario "${m[1] || '?'}" needs WHEN and THEN`);
  }
  return p;
}

// the template's own placeholders, left as they are until the requirements are written: "<area>", "<name>"
const placeholder = t => /^<[^>]*>$/.test(t.trim());
// the ADDED/MODIFIED/REMOVED sections of a feature's requirements.md (a section the template left untouched is none yet)
function deltas(text) {
  const lines = text.split('\n');
  const sections = [];
  const problems = [];
  const inSection = new Set();
  for (let i = 0; i < lines.length; i++) {
    const h = /^## (ADDED|MODIFIED|REMOVED) Requirements\b(.*)$/.exec(lines[i]);
    if (!h) continue;
    const named = (/^:\s*(.*?)\s*$/.exec(h[2]) || [])[1] || '';
    const area = (/^([a-z0-9][a-z0-9-]*)$/.exec(named) || [])[1];
    let j = i + 1;
    while (j < lines.length && !/^#{1,2} /.test(lines[j])) j++;
    const all = blocks(lines, i + 1, j);
    all.forEach(b => inSection.add(b.start));
    const bs = all.filter(b => !placeholder(b.name));
    if (!(placeholder(named) && !bs.length)) {
      if (!area) problems.push(`line ${i + 1}: name the area, e.g. "## ${h[1]} Requirements: login" (the file specs/current/login.md)`);
      sections.push({ op: h[1], area, blocks: bs });
    }
    i = j - 1;
  }
  for (const b of blocks(lines)) {
    if (!inSection.has(b.start) && !placeholder(b.name)) problems.push(`line ${b.line}: "${b.name}" isn't under an "## ADDED/MODIFIED/REMOVED Requirements: <area>" heading`);
  }
  return { lines, sections, problems };
}

function checkFile(file, text = read(file)) {
  if (text === null) return [`${file}: not found`];
  const problems = [];
  const where = (b, p) => `${file}:${b.line} "${b.name}": ${p}`;
  if (file.startsWith(`specs${path.sep}current${path.sep}`) || file.startsWith('specs/current/')) {
    const seen = new Set();
    for (const b of blocks(text.split('\n'))) {
      blockProblems(b).forEach(p => problems.push(where(b, p)));
      if (seen.has(key(b.name))) problems.push(where(b, 'appears twice'));
      seen.add(key(b.name));
    }
    return problems;
  }
  const d = deltas(text);
  d.problems.forEach(p => problems.push(`${file}: ${p}`));
  for (const s of d.sections) {
    const seen = new Set();
    for (const b of s.blocks) {
      if (s.op !== 'REMOVED') blockProblems(b).forEach(p => problems.push(where(b, p)));
      if (seen.has(key(b.name))) problems.push(where(b, `appears twice under ${s.op}`));
      seen.add(key(b.name));
    }
  }
  storyProblems(text, d).forEach(p => problems.push(`${file}: ${p}`));
  return problems;
}

// the "### US-<n>" (or UC-<n>) entries under "## <heading>", each with its text; null without the section
function entries(lines, heading, prefix) {
  const at = lines.findIndex(l => l.trim().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (at < 0) return null;
  const out = [];
  for (let i = at + 1; i < lines.length && !/^#{1,2} /.test(lines[i]); i++) {
    const m = new RegExp(`^### (${prefix}-\\d+)\\b`, 'i').exec(lines[i]);
    if (m) out.push({ id: m[1].toUpperCase(), line: i + 1, text: '' });
    else if (out.length) out[out.length - 1].text += `${lines[i]}\n`;
  }
  return out;
}

// the names after "- <label>:" in an entry ("- Requirements: a, b; c"), where a known name may hold a comma itself
function listed(text, label, known) {
  let s = (new RegExp(`^\\s*-?\\s*${label}:(.*)$`, 'im').exec(text) || ['', ''])[1];
  const long = [...known.values()].filter(n => /[,;]/.test(n));
  long.forEach((n, i) => { s = s.split(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')).join(`\0${i}\0`); });
  // the template's placeholder, or a note in brackets ("(written with the requirements)"), names none
  return s.split(/[,;]/).map(x => bare(x.replace(/\0(\d+)\0/g, (_, i) => long[i]))).filter(n => n && !/^[<(].*[>)]$/.test(n));
}

// user stories and use cases, when a spec has them: each story is its sentence and names requirements of this spec,
// each ADDED or MODIFIED requirement is in a story, and a use case's stories and scenarios exist. An empty list is fine:
// a plan approves stories before their requirements are written
function storyProblems(text, d) {
  // the template's guidance is in HTML comments: left out, keeping the line numbers
  const lines = text.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, '')).split('\n');
  const stories = entries(lines, 'User stories', 'US');
  const cases = entries(lines, 'Use cases', 'UC');
  const p = [];
  const known = new Map(d.sections.flatMap(s => s.blocks).map(b => [key(b.name), b.name]));
  const linked = new Set();
  for (const s of stories || []) {
    if (!/\bAs an?\b/i.test(s.text) || !/\bI want\b/i.test(s.text) || !/\bso that\b/i.test(s.text)) p.push(`line ${s.line}: ${s.id} needs its sentence: "As a <user>, I want <capability>, so that <benefit>."`);
    for (const n of listed(s.text, 'Requirements', known)) {
      if (known.has(key(n))) linked.add(key(n));
      else p.push(`line ${s.line}: ${s.id} names "${n}", which isn't a requirement in this spec`);
    }
  }
  for (const b of stories ? d.sections.filter(s => s.op !== 'REMOVED').flatMap(s => s.blocks) : []) {
    if (!linked.has(key(b.name))) p.push(`line ${b.line}: "${b.name}" is in no user story: name it in a story's Requirements line`);
  }
  const ids = new Set((stories || []).map(s => s.id));
  const names = scenarios(text).map(s => norm(s.name));
  for (const c of cases || []) {
    for (const id of (/^\s*-?\s*Stories:(.*)$/im.exec(c.text) || ['', ''])[1].match(/\bUS-\d+\b/gi) || []) {
      if (!ids.has(id.toUpperCase())) p.push(`line ${c.line}: ${c.id} names ${id}, which isn't a story in this spec`);
    }
    // one a line, or several: "3a. … → Scenario: <name>; 4a. …" or "… → Scenario: <name>. 4a. …"
    for (const m of c.text.matchAll(/\bScenario:\s*(.+?)(?=\s*(?:;|$|\.?\s+\d+[a-z]\.\s))/gm)) {
      const n = bare(m[1]);
      if (n && !/^[<(].*[>)]$/.test(n) && !names.includes(norm(n))) p.push(`line ${c.line}: ${c.id} names the scenario "${n}", which isn't in this spec`);
    }
  }
  return p;
}

// the feature specs' folders: specs/<id>/
const specDirs = () => (fs.existsSync('specs') ? fs.readdirSync('specs', { withFileTypes: true })
  .filter(e => e.isDirectory() && !['_templates', 'current'].includes(e.name)).map(e => e.name) : []);

function allSpecFiles() {
  if (!fs.existsSync('specs')) return [];
  const features = specDirs().map(id => `specs/${id}/requirements.md`).filter(f => fs.existsSync(f));
  const current = fs.existsSync('specs/current')
    ? fs.readdirSync('specs/current').filter(f => f.endsWith('.md') && f !== 'README.md').map(f => `specs/current/${f}`) : [];
  return [...features, ...current];
}

// text for comparing two versions of a requirement: no Source line, no trailing blanks
const normalize = ls => ls.filter(l => !/^Source: /.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');

// the block as it goes into the living spec: its source noted just before the first scenario
function withSource(b, id) {
  const ls = b.lines.filter(l => !/^Source: /.test(l));
  while (ls.length && ls[ls.length - 1].trim() === '') ls.pop();
  const at = ls.findIndex(l => /^#### Scenario:/.test(l));
  ls.splice(at < 0 ? ls.length : at, 0, `Source: specs/${id}`, '');
  return [...ls, ''];
}

// a spec folder by its own spelling: on macOS and Windows another case opens it too, but what's written about it
// (Source: specs/<folder>) has to match the folder
const ownSpelling = id => { try { return fs.readdirSync('specs').find(d => d.toLowerCase() === String(id).toLowerCase()) || id; } catch { return id; } };
function merge(given) {
  const id = ownSpelling(given);
  const file = `specs/${id}/requirements.md`;
  const problems = checkFile(file);
  if (problems.length) { problems.forEach(p => console.error(`✗ ${p}`)); console.error('\nFix the format first.'); return 1; }
  const { sections } = deltas(read(file));
  if (!sections.length) { console.log(`${file} has no ADDED/MODIFIED/REMOVED sections; nothing to merge.`); return 0; }

  const areas = {};
  const errors = [];
  const notes = [];
  for (const s of sections) {
    const target = `specs/current/${s.area}.md`;
    const title = s.area.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
    const a = areas[s.area] || (areas[s.area] = { target, lines: (read(target) || `# ${title}\n\n## Requirements\n`).split('\n'), counts: { added: 0, changed: 0, removed: 0 } });
    for (const b of s.blocks) {
      const found = blocks(a.lines).find(x => key(x.name) === key(b.name));
      if (s.op === 'ADDED') {
        if (found && normalize(found.lines) === normalize(b.lines)) { notes.push(`"${b.name}" is already in ${target}`); continue; }
        // this spec's own, merged before and changed after its approval (Changes after approval): merged again
        if (found && found.lines.some(l => l.trim().toLowerCase() === `source: specs/${id}`.toLowerCase())) {
          a.lines.splice(found.start, found.end - found.start, ...withSource(b, id));
          a.counts.changed++;
          continue;
        }
        if (found) { errors.push(`"${b.name}" already exists in ${target}: list it under MODIFIED instead`); continue; }
        while (a.lines.length && a.lines[a.lines.length - 1].trim() === '') a.lines.pop();
        a.lines.push('', ...withSource(b, id));
        a.counts.added++;
      } else if (s.op === 'MODIFIED') {
        if (!found) { errors.push(`no requirement "${b.name}" in ${target} to modify: list it under ADDED instead`); continue; }
        if (normalize(found.lines) === normalize(b.lines)) continue;
        a.lines.splice(found.start, found.end - found.start, ...withSource(b, id));
        a.counts.changed++;
      } else if (!found) {
        notes.push(`"${b.name}" isn't in ${target} (already removed, or a typo in its name)`);
      } else {
        a.lines.splice(found.start, found.end - found.start);
        a.counts.removed++;
      }
    }
  }
  if (errors.length) { errors.forEach(e => console.error(`✗ ${e}`)); console.error('\nNothing was changed.'); return 1; }

  fs.mkdirSync('specs/current', { recursive: true });
  for (const a of Object.values(areas)) {
    const c = a.counts;
    if (!c.added && !c.changed && !c.removed) continue;
    if (!blocks(a.lines).length) {
      fs.rmSync(a.target, { force: true });
      console.log(`${a.target}: its last requirement was removed, so the file was deleted`);
      continue;
    }
    fs.writeFileSync(a.target, `${a.lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '')}\n`);
    console.log(`${a.target}: ${c.added} added, ${c.changed} changed, ${c.removed} removed`);
  }
  notes.forEach(n => console.log(`  note: ${n}`));
  return 0;
}

// a handoff's status: the template's placeholder until work starts
const stateOf = p => { const s = (/^Status:\s*(.*?)\s*$/m.exec(p) || [])[1] || ''; return !s || s.startsWith('<') ? 'not started' : s; };

function status() {
  if (branch() === 'plan') { planStatus(); console.log(`\nThis folder is for planning. Features are built in ${buildHere()}.`); return 0; }
  const rows = specDirs().map(name => {
    const dir = `specs/${name}`;
    const progress = read(`${dir}/progress.md`);
    const state = progress === null ? 'no progress.md' : stateOf(progress);
    const tasks = read(`${dir}/tasks.md`) || '';
    const done = (tasks.match(/^\s*- \[[xX]\]/gm) || []).length;
    const total = done + (tasks.match(/^\s*- \[ \]/gm) || []).length;
    const updated = Math.max(0, ...fs.readdirSync(dir).map(f => fs.statSync(path.join(dir, f)).mtimeMs));
    return { name, state, tasks: total ? `tasks ${done}/${total}` : 'no tasks yet', updated };
  }).sort((a, b) => b.updated - a.updated);
  if (!rows.length) console.log('No specs yet.');
  const w = Math.max(0, ...rows.map(r => r.name.length));
  // (a status written as a sentence, cut to fit its column)
  const cut = t => (t.length > 60 ? `${t.slice(0, 59)}…` : t);
  for (const r of rows) console.log(`${r.name.padEnd(w)}  ${cut(r.state).padEnd(32)}  ${r.tasks}  (updated ${new Date(r.updated).toISOString().slice(0, 10)})`);
  const main = mainRef();
  for (const r of rows) {
    // not one done and on the main branch already: it finished long ago, whatever its files kept
    if (/^Status:\s*done/im.test(read(`specs/${r.name}/progress.md`) || '') && main && show(main, `specs/${r.name}/progress.md`) !== null) continue;
    const left = finishGaps(r.name);
    if (left && left.length) console.log(`  ${r.name}: its tasks are all done; to finish it: ${left.join('; ')}`);
  }
  for (const [id, dir] of featureFolders()) {
    if (main && isAncestor(`feature/${id}`, main)) console.log(`\nfeature/${id} is merged, and its folder beside the app can go (its build output with it): node scripts/amk/specs.js remove-worktree ${id} (${dir})`);
  }
  const away = elsewhere(new Set(rows.map(r => r.name)));
  if (away.length) {
    console.log('\nNot done, elsewhere in this repository (m-continue works on one there):');
    for (const r of away) console.log(`  ${r.name}  ${r.state}  ${r.where}`);
  }
  const current = allSpecFiles().filter(f => f.startsWith('specs/current/'));
  const count = current.reduce((n, f) => n + blocks(read(f).split('\n')).length, 0);
  console.log(`\nLiving spec: ${current.length} area(s), ${count} requirement(s) in specs/current/`);
  try { const stale = require('./stale-kit.js')(); if (stale) console.log(`\n! ${stale.charAt(0).toUpperCase()}${stale.slice(1)}.`); } catch {}
  planStatus();
  return 0;
}

// what's left of a feature whose tasks are all ticked, before it's finished: its test report with a verdict (m-test), its
// requirements in the living spec (specs.js merge), its review logged in progress.md ("review (m-reviewer): …"), and for a
// planned feature, built without approval stops, Status: done (build.md step 6). None of them waits on the user. null
// while tasks are left; [] once nothing is. rd reads a file of the project; current lists specs/current/'s files
function finishGaps(id, rd = read, current = () => allSpecFiles().filter(f => f.startsWith('specs/current/'))) {
  const tasks = rd(`specs/${id}/tasks.md`) || '';
  if (!/^\s*- \[[xX]\]/m.test(tasks) || /^\s*- \[ \]/m.test(tasks)) return null;
  const progress = rd(`specs/${id}/progress.md`) || '';
  const req = rd(`specs/${id}/requirements.md`) || '';
  const gaps = [];
  if (!/^\*\*Verdict:\*\*\s*(Ready|Not ready)/im.test(rd(`specs/${id}/test-report.md`) || '')) gaps.push('its test report, with a verdict (m-test)');
  const merges = deltas(req).sections.some(x => x.op !== 'REMOVED' && x.blocks.length);
  if (merges && !current().some(f => (rd(f) || '').toLowerCase().includes(`source: specs/${id.toLowerCase()}\n`))) {
    gaps.push(`its requirements in the living spec (node scripts/amk/specs.js merge ${id}, committed)`);
  }
  if (!/\breview \((?:the )?m-review(?:er)?\b/i.test(progress)) gaps.push('its review (the m-reviewer subagent, or m-review), logged in progress.md: "review (m-reviewer): <its verdict>"');
  if (/^Mode:\s*plan-all/im.test(req) && !/^Status:\s*done/im.test(progress)) gaps.push('Status: done in progress.md (build.md step 6)');
  return gaps;
}

// the specs not done in this repository's other worktrees, and on local branches no worktree has (not merged here, and
// with a spec folder that differs from this branch's), each with where it is: a pause in a git worktree leaves its work
// there, which this checkout's specs/ doesn't show
function elsewhere(here) {
  const g = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
  const out = [];
  const seen = new Set(here);
  const add = (name, progress, where) => {
    if (seen.has(name) || name === 'current' || name.startsWith('_') || !progress) return;
    const state = stateOf(progress);
    if (/^done\b/i.test(state)) return;
    seen.add(name);
    out.push({ name, state, where });
  };
  const top = fs.realpathSync('.');
  const trees = g('worktree', 'list', '--porcelain').split(/\n\s*\n/).map(b => ({ dir: (/^worktree (.+)$/m.exec(b) || [])[1], branch: (/^branch refs\/heads\/(.+)$/m.exec(b) || [])[1] }))
    .filter(t => t.dir);
  for (const t of trees) {
    let real = null;
    try { real = fs.realpathSync(t.dir); } catch { continue; }
    if (real === top) continue;
    let names = [];
    try { names = fs.readdirSync(path.join(real, 'specs')); } catch {}
    for (const n of names) {
      let p = null;
      try { p = fs.readFileSync(path.join(real, 'specs', n, 'progress.md'), 'utf8'); } catch {}
      add(n, p, `in the git worktree ${t.dir}${t.branch ? ` (branch ${t.branch})` : ''}`);
    }
  }
  const busy = new Set(trees.map(t => t.branch).filter(Boolean));
  const mine = new Map(g('ls-tree', 'HEAD:specs').split('\n').filter(Boolean).map(l => [l.split('\t')[1], l.split(/\s+/)[2]]));
  for (const b of g('for-each-ref', '--no-merged', 'HEAD', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean)) {
    if (busy.has(b) || b === 'plan') continue;
    for (const l of g('ls-tree', `${b}:specs`).split('\n').filter(Boolean)) {
      const [meta, n] = l.split('\t');
      if (!/ tree /.test(` ${meta} `) || mine.get(n) === meta.split(/\s+/)[2]) continue;
      add(n, g('show', `${b}:specs/${n}/progress.md`), `on the branch ${b} (git switch ${b})`);
    }
  }
  return out;
}

// ---------- a change's tests, or a release's ----------
const areasNow = () => (fs.existsSync('specs/current') ? fs.readdirSync('specs/current')
  .filter(f => f.endsWith('.md') && f !== 'README.md').map(f => f.slice(0, -3)).sort() : []);
// the living spec's requirements in these areas: the spec that last changed each one (its Source: line), and its scenarios
const livingReqs = areas => areas.flatMap(area => blocks((read(`specs/current/${area}.md`) || '').split('\n')).map(b => ({
  area, name: b.name, source: (/^Source:\s*specs\/([^\s/]+)/m.exec(b.lines.join('\n')) || [])[1] || null, scenarios: scenarios(b.lines.join('\n')),
})));
// the app's Jest tests, it() and test() (and describe() around them, and it.each(table)(title)), whose titles name the
// scenario they check
function jestTests() {
  let files = [];
  try { files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 2 ** 28 }).split('\n'); } catch {}
  return files.filter(f => /(^|\/)__tests__\/.+\.[jt]sx?$|\.(test|spec)\.[jt]sx?$/.test(f) && !/(^|\/)node_modules\//.test(f))
    .flatMap(f => [...(read(f) || '').matchAll(/\b(?:describe|it|test)(?:\.(?:only|skip|concurrent|failing))?(?:\.each\s*(?:\((?:[^()]|\([^()]*\))*\)|`[^`]*`))?\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map(m => ({ file: f, title: m[2] })));
}

function tests(id) {
  let own = null;
  if (id) {
    const text = read(`specs/${id}/requirements.md`);
    if (text === null) { console.error(`specs/${id}/requirements.md: not found`); return 1; }
    own = deltas(text);
  }
  const areas = own ? [...new Set(own.sections.map(s => s.area).filter(Boolean))] : areasNow();
  const everywhere = livingReqs(areasNow());
  const reqs = everywhere.filter(r => areas.includes(r.area));
  // the requirements this change modifies or removes: what tests them now tests the old behavior
  const replaced = own ? own.sections.filter(s => s.op !== 'ADDED').flatMap(s => s.blocks.map(b => ({ op: s.op, area: s.area, name: b.name }))) : [];
  const isReplaced = r => replaced.some(x => x.area === r.area && key(x.name) === key(r.name));
  const flows = [...allFlows(), ...variantFlows()];
  const jest = jestTests();
  const memo = (fn, m = new Map()) => k => (m.has(k) ? m.get(k) : m.set(k, fn(k)).get(k));
  const specScenarios = memo(s => scenarios(read(`specs/${s}/requirements.md`) || ''));
  const blocksOf = memo(s => (s ? flowsOf(s, flows) : flows).flatMap(f => flowBlocks(read(`.maestro/${f}`) || '').map(b => ({ ...b, flow: `.maestro/${f}` }))));
  // what checks scenario name of spec s (any spec, without one): its flow block, and Jest tests named after it
  const checks = (s, name) => {
    const b = blockFor(blocksOf(s), s && (specScenarios(s).find(x => norm(x.name) === norm(name)) || {}).n, name);
    return [...(b ? [`${b.flow}:${b.line}`] : []), ...jest.filter(t => norm(t.title).includes(norm(name))).map(t => `${t.file} "${t.title}"`)];
  };
  const say = (title, rows) => { if (rows.length) console.log(`\n${title}\n${rows.map(r => `  ${r}`).join('\n')}`); };

  console.log(id ? `Tests for ${id}: ${areas.length ? `the area${areas.length === 1 ? '' : 's'} ${areas.join(', ')}` : 'it names no area yet'}`
    : `Tests for a release: every area of the living spec (${areas.length})`);
  const sources = [...new Set(reqs.map(r => r.source).filter(s => s && s !== id))].sort();
  const run = [...(id ? [id] : []), ...sources];
  say('Specs, and their flows:', run.map(s => `${s}${s === id ? ' (this change)' : ''}: ${flowsOf(s, flows).map(f => `.maestro/${f}`).join(', ') || 'no flow'}`));
  say('To change or retire: this change modifies or removes these requirements, so what checks them checks the old behavior:', replaced.map(x => {
    const r = everywhere.find(y => y.area === x.area && key(y.name) === key(x.name));
    const found = r ? r.scenarios.flatMap(sc => checks(r.source, sc.name).map(c => `${c} (scenario "${sc.name}")`)) : [];
    return `${x.op} "${x.name}" (${x.area}${r && r.source ? `, from specs/${r.source}` : ''}): ${found.join('; ') || 'nothing checks it'}`;
  }));
  say('No check: no flow block, and no Jest test named after the scenario:', [
    ...reqs.filter(r => !isReplaced(r)).flatMap(r => r.scenarios.filter(sc => !checks(r.source, sc.name).length)
      .map(sc => `${r.area}: "${r.name}", scenario "${sc.name}"${r.source ? ` (specs/${r.source})` : ''}`)),
    ...(own ? own.sections.filter(s => s.op !== 'REMOVED').flatMap(s => s.blocks.flatMap(b => scenarios(b.lines.join('\n'))
      .filter(sc => !checks(id, sc.name).length).map(sc => `${s.area}: "${b.name}", scenario "${sc.name}" (this change)`))) : []),
  ]);
  // scenarios there are now: the living spec's, and those of specs not merged yet (their work isn't done)
  const ids = [...new Set([...specDirs(), ...everywhere.map(r => r.source).filter(Boolean)])];
  const now = [...everywhere.flatMap(r => r.scenarios.map(sc => sc.name)),
    ...specDirs().filter(s => !/^Status:\s*done/im.test(read(`specs/${s}/progress.md`) || '')).flatMap(s => specScenarios(s).map(sc => sc.name))];
  // (a spec whose id starts another's, as LOGIN-1 and LOGIN-12, shares that one's flows: each block once)
  say('To retire: flow blocks whose scenario isn\'t in the living spec any more:', [...new Set((id ? run : ids).flatMap(s => blocksOf(s).filter(b => {
    const name = /[a-z0-9]/i.test(b.name) ? b.name : (specScenarios(s).find(x => x.n === b.n) || {}).name;
    return name && !now.some(n => same(n, name));
  }).map(b => `${b.flow}:${b.line} # Scenario${b.n ? ` ${b.n}` : ''}: ${b.name}`)))]);
  say(`Flows no spec links to${id ? ' (add the names of those this change touches to --spec)' : ''}:`, flows.filter(f => !ids.some(s => path.basename(f).toLowerCase().startsWith(s.toLowerCase())))
    .map(f => { const t = tagsOf(read(`.maestro/${f}`) || ''); return `.maestro/${f}${t.length ? ` (tags: ${t.join(', ')})` : ''}`; }));
  const list = run.filter(s => s === id || flowsOf(s, flows).length);
  // --spec looks only in .maestro/ itself: a flow in a folder of its own (.maestro/mock/) runs with --flow; with no flow at
  // all, a device run would only open the app
  const found = list.flatMap(s => flowsOf(s, flows));
  const nested = found.filter(f => f.includes('/'));
  if (id && !found.length) {
    console.log(`\nNo flow checks ${id} yet, so a device run would only open the app: write .maestro/${id}.yaml (node scripts/amk/specs.js flow ${id}), or list in the test report the steps checked by hand.`);
    return 0;
  }
  if (!id || found.length > nested.length) console.log(`\nRun them: sh scripts/amk/verify.sh all ${id ? `--spec ${list.join(',')}${list.length > 1 ? ` --label ${id}` : ''}` : '--label release'}`);
  for (const f of nested) console.log(`${found.length > nested.length ? 'And' : '\nRun'} .maestro/${f}, in a folder --spec doesn't look in: sh scripts/amk/verify.sh all --flow .maestro/${f}${id ? ` --label ${id}` : ''} (a flavor's or scheme's folder: --flavor or --scheme with its name instead)`);
  return 0;
}

// a flow to start from: a block for each scenario with its steps as comments and a screenshot, its assertion left to write
function flow(id, variant) {
  const text = read(`specs/${id}/requirements.md`);
  if (text === null) { console.error(`specs/${id}/requirements.md: not found`); return 1; }
  const list = scenarios(text);
  if (!list.length) { console.error(`specs/${id}/requirements.md has no scenarios yet`); return 1; }
  const mine = flowsOf(id, [...allFlows(), ...variantFlows()]);
  if (mine.length) {
    const missing = list.filter(s => !blockFor(mine.flatMap(f => flowBlocks(read(`.maestro/${f}`) || '')), s.n, s.name));
    console.log(`${mine.map(f => `.maestro/${f}`).join(', ')} already there, so nothing was written. ${missing.length
      ? `Blocks missing, each with an assertion for its THEN and a screenshot:\n${missing.map(s => `  # Scenario ${s.n}: ${s.name}`).join('\n')}`
      : `Each of the ${list.length} scenarios has a block.`}`);
    return 0;
  }
  const tpl = (read('specs/_templates/flow.yaml') || '').split('\n');
  const from = tpl.findIndex(l => /^appId:/.test(l));
  const to = tpl.findIndex(l => /^# Scenario\b/.test(l));
  const slug = s => norm(s).replace(/ /g, '-').slice(0, 40).replace(/-+$/, '');
  const body = list.flatMap(s => [`# Scenario ${s.n}: ${s.name}`, ...s.steps.map(l => `#   ${l}`),
    '# - tapOn:', '#     id: "<testID>"', '# - assertVisible:', '#     id: "<testID of what THEN expects>"', `- takeScreenshot: ${id}-${s.n}-${slug(s.name)}`]);
  const file = `.maestro/${variant ? `${variant}/` : ''}${id}.yaml`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${[`# specs/${id}: a block per scenario. Write its steps and its assertion (left as comments here): until then`,
    '# rn-check warns that the scenario has no assertion. How to write them: specs/_templates/flow.yaml',
    ...(from >= 0 && to > from ? tpl.slice(from, to) : ['appId: ${APP_ID}', '---', '- launchApp']), ...body].join('\n')}\n`);
  console.log(`${file}: a block for each of the ${list.length} scenarios, with its screenshot. Write each one's steps and the assertion for its THEN.`);
  return 0;
}

// ---------- the plan: plan all, then build ----------
// specs/plan.md and the planned specs live on the plan branch, which is never merged: each spec reaches main with its
// feature's PR. Built means on main: the living spec names it (Source:), or its progress.md there says done.
const git = (...a) => {
  try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 2 ** 28 }).replace(/\r\n/g, '\n').replace(/\n$/, ''); } catch { return null; }
};
const show = (ref, f) => git('show', `${ref}:${f}`);
const branch = () => git('symbolic-ref', '--quiet', '--short', 'HEAD');
const exists = ref => git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`) !== null;
const isAncestor = (a, b) => git('merge-base', '--is-ancestor', a, b) !== null;
// main, as the kit's other checks see it (the remote's when there is one)
const mainRef = () => {
  try { return execFileSync(process.execPath, [path.join(__dirname, 'baseline.js'), 'base'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; }
};
// the plan branch, or the remote's when it's further on (planning in another place pushes it)
function planRef() {
  const [local, remote] = ['plan', 'origin/plan'].map(r => (exists(r) ? r : null));
  return local && remote && git('rev-parse', local) !== git('rev-parse', remote) && isAncestor(local, remote) ? remote : local || remote;
}
// where the plan is read from: this folder when it's on the plan branch, else the plan branch
const planSource = () => (branch() === 'plan' ? { where: 'this folder', read } : (r => r && { where: r, ref: r, read: f => show(r, f) })(planRef()));

const STATUSES = ['drafting', 'questions open', 'ready for approval', 'approved', 'changes requested', 'held'];
// a handoff or summary line that says nothing is there: none, nothing, n/a, dashes, the template's placeholder, or empty
const NONE = /^(?:(?:none|nobody|nothing|n\/a)\b|-+(?:\s|$)|<.*>|$)/i;
// the features whose summary (### <id> under ## Summaries) still waits on someone: "- Waiting on: the client, …"
function waitingOn(text) {
  const out = new Map();
  const body = (/^## Summaries\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text.replace(/<!--[\s\S]*?-->/g, '')) || [])[1] || '';
  let id = null;
  for (const l of body.split('\n')) {
    const h = /^###\s+(.+?)\s*$/.exec(l);
    if (h) { id = cell(h[1]); continue; }
    const w = /^\s*-\s*Waiting on:\s*(.*?)\s*$/i.exec(l);
    if (id && w && !NONE.test(w[1])) out.set(id, w[1]);
  }
  return out;
}
const cell = c => bare(c.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'));
// the "## Features" table: a row per feature, by its columns' names
function planFeatures(text) {
  const lines = text.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, '')).split('\n');
  const at = lines.findIndex(l => /^## Features\s*$/i.test(l));
  if (at < 0) return { rows: [], problems: ['specs/plan.md has no "## Features" table'] };
  const rows = [];
  let head = null;
  for (let i = at + 1; i < lines.length && !/^#{1,2} /.test(lines[i]); i++) {
    if (!/^\s*\|/.test(lines[i])) continue;
    const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    if (!head) { head = cells.map(c => c.toLowerCase()); continue; }
    if (cells.every(c => /^:?-+:?$/.test(c))) continue;
    const get = name => cells[head.indexOf(name)] || '';
    const id = cell(get('feature'));
    if (!id || /^<.*>$/.test(id)) continue;
    const status = get('status');
    rows.push({ line: i + 1, id, goal: get('goal'), batch: Number(get('batch')) || null, size: get('size'), status,
      word: STATUSES.find(w => status.toLowerCase().startsWith(w)) || null,
      deps: get('depends on').split(/[,;]/).map(cell).filter(d => d && !/^(none|n\/a|[-—–]+)$/i.test(d)) });
  }
  const missing = ['feature', 'depends on', 'batch', 'status'].filter(c => !(head || []).includes(c));
  return { rows, problems: missing.length ? [`specs/plan.md: the Features table needs the columns ${missing.join(', ')}`] : [] };
}
// the features built on ref (main)
function builtOn(ref) {
  const ids = new Set();
  for (const l of (git('grep', '-h', '-E', '^Source: specs/', ref, '--', 'specs/current/') || '').split('\n')) {
    const m = /^Source:\s*specs\/([^\s/]+)/.exec(l);
    if (m) ids.add(m[1]);
  }
  for (const l of (git('grep', '-l', '-E', '^Status:[[:space:]]*done', ref, '--', 'specs/*/progress.md') || '').split('\n')) {
    const m = /specs\/([^/]+)\/progress\.md$/.exec(l);
    if (m) ids.add(m[1]);
  }
  return ids;
}
// a feature's dependencies in the plan, theirs too
function depsOf(rows, id, seen = new Set()) {
  for (const d of (rows.find(r => r.id === id) || { deps: [] }).deps) if (!seen.has(d)) { seen.add(d); depsOf(rows, d, seen); }
  return seen;
}
// a feature's progress where it's being built: its branch, the status in its handoff, and what blocks it
function building(id) {
  const b = [`feature/${id}`, `origin/feature/${id}`].find(exists);
  if (!b) return null;
  const p = show(b, `specs/${id}/progress.md`);
  const blocked = (/^Blocked:\s*(.*?)\s*$/m.exec(p || '') || [])[1] || '';
  return { branch: b, status: p === null ? 'no handoff yet' : stateOf(p), blocked: NONE.test(blocked) ? '' : blocked };
}
// stories, requirements, scenarios and tasks of a spec on the plan
function counts(src, id) {
  const req = src.read(`specs/${id}/requirements.md`);
  if (req === null) return null;
  const lines = req.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, '')).split('\n');
  const tasks = src.read(`specs/${id}/tasks.md`) || '';
  return { stories: (entries(lines, 'User stories', 'US') || []).length, reqs: deltas(req).sections.reduce((n, x) => n + x.blocks.length, 0),
    scenarios: scenarios(req).length, tasks: (tasks.match(/^\s*- \[[ xX]\] \d/gm) || []).length };
}
// the commit that approved a feature: the first of the commits since which specs/plan.md has said "approved" for it
function approvalCommit(ref, id) {
  let found = null;
  for (const c of (git('log', '--format=%H', ref, '--', 'specs/plan.md') || '').split('\n').filter(Boolean)) {
    const row = planFeatures(show(c, 'specs/plan.md') || '').rows.find(r => r.id === id);
    if (!row || row.word !== 'approved') break;
    found = c;
  }
  return found;
}

// the words the glossary, or the plan's new words, say not to use: "**Visit**: … _Not:_ appointment, call."
function avoidedWords(text) {
  const out = [];
  let term = null;
  for (const l of (text || '').replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const t = /\*\*([^*]+)\*\*\s*:/.exec(l);
    if (t) term = t[1].trim();
    const m = /_Not:_\s*(.*)$/.exec(l);
    if (m && term) for (const w of m[1].split(/[,;]/).map(x => bare(x).replace(/\.$/, '')).filter(Boolean)) out.push({ word: w, use: term });
  }
  return out;
}

function checkPlan() {
  const src = planSource();
  const text = src && src.read('specs/plan.md');
  if (!text) { console.error('No plan: specs/plan.md isn\'t on a plan branch here (/m-feature plan makes one).'); return 1; }
  const { rows, problems } = planFeatures(text);
  const main = mainRef();
  const built = main ? builtOn(main) : new Set();
  const at = new Map(rows.map((r, i) => [r.id, i]));
  const p = [...problems];
  const waits = waitingOn(text);
  rows.forEach((r, i) => {
    if (r.word === 'approved' && waits.has(r.id)) p.push(`specs/plan.md:${r.line} ${r.id} is approved, but its summary waits on ${waits.get(r.id)}: hold it (held: <who>) until the answer comes, or set its Waiting on: to none to build on the working assumptions`);
    if (rows.findIndex(x => x.id === r.id) !== i) p.push(`specs/plan.md:${r.line} ${r.id} is listed twice`);
    if (!r.word) p.push(`specs/plan.md:${r.line} ${r.id}: status "${r.status}" isn't one of: ${STATUSES.join(', ')}`);
    if (!r.batch) p.push(`specs/plan.md:${r.line} ${r.id}: give it a batch number`);
    for (const d of r.deps) {
      if (!at.has(d)) { if (!built.has(d)) p.push(`specs/plan.md:${r.line} ${r.id} depends on ${d}, which is neither in the plan nor built on ${main || 'main'}`); continue; }
      const dep = rows[at.get(d)];
      if (at.get(d) > i) p.push(`specs/plan.md:${r.line} ${r.id} depends on ${d}, which comes after it`);
      else if (dep.batch && r.batch && dep.batch > r.batch) p.push(`specs/plan.md:${r.line} ${r.id} depends on ${d}, which is in a later batch`);
    }
    if (depsOf(rows, r.id).has(r.id)) p.push(`specs/plan.md:${r.line} ${r.id} is in a dependency loop`);
  });
  // each planned spec on its own, then what the specs get wrong together
  const specs = rows.map(r => ({ r, text: src.read(`specs/${r.id}/requirements.md`) })).filter(x => x.text !== null);
  for (const r of rows) {
    if (['ready for approval', 'approved'].includes(r.word) && !(specs.find(x => x.r === r) && counts(src, r.id).reqs && counts(src, r.id).tasks)) {
      p.push(`specs/${r.id}: ${r.word}, but its requirements or tasks aren't written yet`);
    }
  }
  const added = new Map();
  const living = new Map();
  const inMain = (area, name) => {
    if (!living.has(area)) living.set(area, blocks(((main && show(main, `specs/current/${area}.md`)) || '').split('\n')).map(b => key(b.name)));
    return living.get(area).includes(key(name));
  };
  for (const { r, text: t } of specs) {
    checkFile(`specs/${r.id}/requirements.md`, t).forEach(x => p.push(x));
    const d = deltas(t);
    const lines = t.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, '')).split('\n');
    const known = new Map(d.sections.flatMap(x => x.blocks).map(b => [key(b.name), b.name]));
    if (known.size) {
      for (const st of entries(lines, 'User stories', 'US') || []) {
        if (!listed(st.text, 'Requirements', known).length) p.push(`specs/${r.id}/requirements.md:${st.line} ${st.id} names no requirement`);
      }
    }
    for (const x of d.sections.filter(y => y.op === 'ADDED' && y.area)) {
      for (const b of x.blocks) {
        const k = `${x.area}\0${key(b.name)}`;
        added.set(k, [...(added.get(k) || []), r.id]);
        if (inMain(x.area, b.name)) p.push(`specs/${r.id} adds "${b.name}" (${x.area}), which the living spec on ${main} already has: list it under MODIFIED`);
      }
    }
  }
  for (const [k, ids] of added) if (ids.length > 1) p.push(`"${k.split('\0')[1]}" (${k.split('\0')[0]}) is added by both ${ids.join(' and ')}`);
  for (const { r, text: t } of specs) {
    for (const x of deltas(t).sections.filter(y => y.op !== 'ADDED' && y.area)) {
      for (const b of x.blocks) {
        const by = (added.get(`${x.area}\0${key(b.name)}`) || []).filter(id => id !== r.id);
        if (inMain(x.area, b.name)) continue;
        if (!by.length) p.push(`specs/${r.id} ${x.op === 'MODIFIED' ? 'modifies' : 'removes'} "${b.name}" (${x.area}), which neither the living spec on ${main || 'main'} nor another planned feature has`);
        for (const g of by) if (!depsOf(rows, r.id).has(g)) p.push(`specs/${r.id} ${x.op === 'MODIFIED' ? 'modifies' : 'removes'} "${b.name}", which ${g} adds: add ${g} to its Depends on`);
      }
    }
  }
  const shared = (/^## Shared design\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text) || [])[1];
  // a warning only: a word to avoid can be right in another sense (an API "call" in an app whose Visits aren't calls)
  const avoid = [...avoidedWords(main && show(main, 'docs/amk/glossary.md')), ...avoidedWords(shared)];
  // the spec's own words: not the template's comments, or its section headings ("## User stories")
  const own = t => t.replace(/<!--[\s\S]*?-->/g, '').replace(/^## .*$/gm, '').replace(/<[^<>\n]*>/g, '');
  const words = specs.flatMap(({ r, text: t }) => avoid.filter(a => new RegExp(`\\b${a.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i')
    .test(own(t))).map(a => `specs/${r.id} says "${a.word}": the glossary's word is ${a.use}, unless it means something else here`));
  // the plan branch never takes main's changes, so a kit update there doesn't reach it
  const kit = branch() === 'plan' && main && show(main, 'scripts/amk/specs.js') !== null;
  if (kit && git('diff', '--quiet', main, '--', 'scripts/amk/specs.js') === null) words.push(`the kit's scripts here aren't ${main}'s (a kit update there?): git checkout ${main} -- scripts/amk .agents/skills .rulesync, then commit`);
  p.forEach(x => console.error(`✗ ${x}`));
  words.forEach(x => console.error(`! ${x}`));
  if (!p.length) console.log(`✓ plan: ${rows.length} feature(s), ${specs.length} with a spec, checked together${main ? ` against ${main}` : ''}`);
  return p.length ? 1 : 0;
}

// the plan's features, where each stands, and the sizes added up per batch
function planStatus() {
  const src = planSource();
  const text = src && src.read('specs/plan.md');
  if (!text) return;
  const { rows } = planFeatures(text);
  const waits = waitingOn(text);
  const main = mainRef();
  const built = main ? builtOn(main) : new Set();
  const out = rows.map(r => {
    const b = building(r.id);
    const c = (b && b.branch && counts({ read: f => show(b.branch, f) }, r.id)) || counts(src, r.id);
    const state = built.has(r.id) ? 'built' : b ? `being built on ${b.branch}: ${b.status}${b.blocked ? `; blocked: ${b.blocked}` : ''}`
      : `${r.status || 'no status'}${r.word === 'approved' && waits.has(r.id) ? `, but waits on ${waits.get(r.id)}` : ''}`;
    const hours = c && c.tasks ? c.tasks : Number((r.size.match(/\d+(?:\.\d+)?/) || [])[0]) || 0;
    return { r, state, c, hours, rough: !(c && c.tasks) };
  });
  console.log(`\nPlan (specs/plan.md on ${src.where}): ${rows.length} feature(s)`);
  const w = Math.max(7, ...rows.map(r => r.id.length));
  for (const x of out) {
    const what = x.c ? `${x.c.stories} stories, ${x.c.reqs} requirements, ${x.c.scenarios} scenarios, ${x.c.tasks ? `${x.c.tasks} tasks` : `~${x.hours} h`}` : `no spec yet, ~${x.hours} h`;
    console.log(`  ${x.r.id.padEnd(w)}  batch ${String(x.r.batch || '?').padEnd(2)}  ${x.state}  (${what})`);
  }
  const batches = [...new Set(rows.map(r => r.batch || 0))].sort((a, b) => a - b);
  console.log(`  Size: ${batches.map(n => { const xs = out.filter(x => (x.r.batch || 0) === n); return `batch ${n || '?'} ${xs.some(x => x.rough) ? '~' : ''}${xs.reduce((t, x) => t + x.hours, 0)} h`; }).join(', ')} (a task is about an hour)`);
}

// requirements a feature modifies or removes that changed on main after the plan approved it, other than through the
// features it depends on: building it as approved would undo that change
function changedSince(id, approved, from, main, deps) {
  const when = git('log', '-1', '--format=%cI', approved);
  const then = when && git('rev-list', '-1', '--first-parent', `--before=${when}`, main);
  if (!then) return [];
  const out = [];
  for (const x of deltas(show(approved, `specs/${id}/requirements.md`) || '').sections.filter(y => y.op !== 'ADDED' && y.area)) {
    const at = ref => blocks((show(ref, `specs/current/${x.area}.md`) || '').split('\n'));
    const [before, now] = [at(then), at(from)];
    for (const b of x.blocks) {
      const was = before.find(y => key(y.name) === key(b.name));
      const is = now.find(y => key(y.name) === key(b.name));
      if (normalize(was ? was.lines : []) === normalize(is ? is.lines : [])) continue;
      const by = is && (/^Source:\s*specs\/([^\s/]+)/m.exec(is.lines.join('\n')) || [])[1];
      if (by && deps.has(by)) continue;
      out.push(`"${b.name}" (${x.area}) ${is ? `changed after the plan approved ${id}${by ? `, in specs/${by}` : ''}` : 'isn\'t in the living spec any more'}`);
    }
  }
  return out;
}

// on the plan branch, which never takes main's changes, a planned spec's tests are found in main as it is now: in a
// temporary worktree of main, with the spec copied in
function testsOnMain(id) {
  const main = mainRef();
  const text = read(`specs/${id}/requirements.md`);
  if (!main || text === null) return tests(id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amk-plan-'));
  try {
    execFileSync('git', ['worktree', 'add', '--detach', '--force', dir, main], { stdio: 'ignore' });
    fs.mkdirSync(path.join(dir, 'specs', id), { recursive: true });
    fs.writeFileSync(path.join(dir, 'specs', id, 'requirements.md'), text);
    console.log(`(the living spec, flows and tests as they are on ${main}: this branch's copies are older)`);
    return spawnSync(process.execPath, [process.argv[1], 'tests', id], { cwd: dir, stdio: 'inherit' }).status;
  } finally {
    git('worktree', 'remove', '--force', dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// a second folder of this repository on the plan branch: a git worktree, which holds only what git tracks, so the kit's
// files an app keeps out of git (its skills, tool settings and hooks) are copied in from this folder
const KIT_FOLDERS = ['.agents', '.claude', '.codex', '.antigravity', '.githooks', '.rulesync', 'rulesync.jsonc', '.kiro', '.cursor', '.opencode'];
// the kit's files git doesn't track in folder top (a team that keeps .rulesync/ or .githooks/ out of git), copied into dir
function copyKitFiles(top, dir) {
  // (not a repository inside them: a git worktree in .claude/worktrees/, which git lists as its folder)
  const files = (git('-C', top, 'ls-files', '--others', '--ignored', '--exclude-standard', '--', ...KIT_FOLDERS) || '').split('\n').filter(f => f && !f.endsWith('/'));
  const missed = [];
  for (const f of files) {
    const from = path.join(top, f);
    const to = path.join(dir, f);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try {
      if (fs.lstatSync(from).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to);
      else fs.copyFileSync(from, to); // its mode too: a hook stays executable
    } catch { missed.push(f); }
  }
  // the version they're at, as sync records it
  try { fs.mkdirSync(path.join(dir, '.amk'), { recursive: true }); fs.copyFileSync(path.join(top, '.amk', 'kit-version'), path.join(dir, '.amk', 'kit-version')); } catch {}
  return { files, missed };
}

// a git worktree made without the kit (Claude Code's EnterWorktree in .claude/worktrees/, a git worktree add) has none of
// the kit's files an app keeps out of git: git then runs none of its hooks there (it looks for core.hooksPath .githooks in
// the worktree), and the skills' links to each other don't resolve. Copied in from the main checkout, once
function kitFilesHere(top = git('rev-parse', '--show-toplevel')) {
  if (!top) return null;
  const main = (/^worktree (.+)$/m.exec(git('-C', top, 'worktree', 'list', '--porcelain') || '') || [])[1];
  const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  if (!main || real(main) === real(top)) return null;
  if (!['.githooks', '.agents'].some(f => fs.existsSync(path.join(main, f)) && !fs.existsSync(path.join(top, f)))) return null;
  return copyKitFiles(main, top);
}

// the files git ignores that an app's folder often needs to build and run, and which may hold secrets: listed, never read
const LOCAL_FILES = ['.env', '.env.*', '.maestro/.env*', 'android/local.properties', 'android/app/google-services.json', 'ios/GoogleService-Info.plist',
  'ios/*/GoogleService-Info.plist', 'ios/.xcode.env.local'];
// the folders of this repository's features built beside the app: feature/<id> -> its folder
const featureFolders = () => new Map((git('worktree', 'list', '--porcelain') || '').split(/\n\s*\n/)
  .map(b => [(/^branch refs\/heads\/feature\/(.+)$/m.exec(b) || [])[1], (/^worktree (.+)$/m.exec(b) || [])[1]]).filter(([id, dir]) => id && dir));

// a feature built in a folder of its own beside the app, ../<app>-<id>: for a library or native SDK change, its own
// node_modules and pods, and the main checkout left as it is. Its branch made as branch makes it, or the one there (this
// folder then goes back to where it started: a branch is checked out in one folder at a time), with what git doesn't
// carry that it needs: the kit's files, and the spec's draft that isn't committed yet
function branchWorktree(id) {
  const name = `feature/${id}`;
  const top = git('rev-parse', '--show-toplevel');
  const home = appFolder() || top;
  if (!top || !home) { console.error('Not in a git repository.'); return 1; }
  const dir = path.join(path.dirname(home), `${path.basename(home)}-${id}`);
  const approved = () => Boolean(git('log', '--oneline', '-1', `--grep=docs(spec): ${id} approved`, name));
  const next = () => `Open a session there (${dir}), then: sh scripts/amk/worktree-setup.sh (its node_modules, then the iOS pods), and ${approved() ? `/m-continue ${id}` : `/m-feature specs/${id}/requirements.md`}.`;
  if (fs.existsSync(dir)) { console.log(`${dir} is there already. ${next()}`); return 0; }
  let how;
  if (exists(name)) {
    if (branch() === name) {
      if (git('status', '--porcelain', '--untracked-files=no')) { console.error(`Commit what's changed here first (git status): ${name} moves to ${dir}, and this folder goes back to where it started.`); return 1; }
      const from = ((/started from (\S+)/.exec(read(`specs/${id}/progress.md`) || '') || [])[1] || mainRef() || 'main').replace(/^origin\//, '');
      if (git('switch', '--quiet', from) === null && git('switch', '--quiet', '--detach', from) === null) { console.error(`git switch ${from} failed.`); return 1; }
    }
    how = [dir, name];
  } else {
    const { main, from } = featureBase();
    if (!main) { console.error('No main branch found: set AMK_BASE to the branch features start from.'); return 1; }
    how = ['--no-track', '-b', name, dir, from];
  }
  try { execFileSync('git', ['worktree', 'add', ...how], { cwd: top, stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { console.error(`git worktree add: ${String(e.stderr || e.message).trim()}`); return 1; }
  // the spec's draft, not committed yet: it goes along
  const draft = (git('ls-files', '--others', '--exclude-standard', '--', `specs/${id}`) || '').split('\n').filter(Boolean);
  for (const f of draft) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(top, f), path.join(dir, f));
    fs.rmSync(path.join(top, f));
  }
  try { fs.rmdirSync(path.join(top, 'specs', id)); } catch {}
  if (how[0] === '--no-track') { const here = process.cwd(); process.chdir(dir); logStart(id, startLine(how[4])); process.chdir(here); }
  const { files, missed } = copyKitFiles(home, dir);
  // glob pathspecs (a * stays within a folder), files only (not a Swift package's checkout, a repository of its own), no
  // build output; and the files .amk-secrets lists, by name (never read)
  const secrets = (read(path.join(home, '.amk-secrets')) || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const local = (git('-C', home, 'ls-files', '--others', '--ignored', '--exclude-standard', '--', ...LOCAL_FILES.map(f => `:(glob)${f}`), ...secrets) || '').split('\n')
    .filter(f => f && !f.endsWith('/') && !/\.(example|sample|template)$/.test(f) && !/(^|\/)(DerivedData|build|Pods|node_modules)\//.test(f));
  console.log(`${dir}: ${name} is built there${how[0] === '--no-track' ? `, started from ${how[4]}` : ''}${files.length ? `, with the ${files.length - missed.length} kit file(s) git doesn't track` : ''}${draft.length ? ', and the spec\'s draft' : ''}.`);
  if (missed.length) console.log(`  not copied (copy them by hand): ${missed.join(', ')}`);
  if (local.length) console.log(`  Files git ignores that the app has here, which the kit doesn't read or copy (they may hold secrets): copy the ones it needs yourself:\n${local.map(f => `    ! cp ${path.join(home, f)} ${path.join(dir, f)}`).join('\n')}`);
  console.log(`  ${next()} When its pull request has merged: node scripts/amk/specs.js remove-worktree ${id}, from ${home}.`);
  diskNote(dir);
  return 0;
}

// a folder beside the app builds its own iOS and Android apps, some 20 GB on top of the main checkout's: said when the
// disk hasn't that to spare, before a build runs out of it halfway
function diskNote(dir) {
  let free;
  try { const s = fs.statfsSync(dir); free = Math.floor(s.bavail * s.bsize / 2 ** 30); } catch { return; }
  if (/^\d+$/.test(process.env.AMK_DISK_GB || '')) free = Number(process.env.AMK_DISK_GB);
  if (free < 25) console.log(`  Only ${free} GB of disk is free: this folder builds its own iOS and Android apps, about 20 GB on top of the main checkout's. Free some (Xcode's DerivedData, simulators and emulators you don't use, Gradle's caches), or build in one folder at a time.`);
}

// a feature's folder beside the app, once it's done with: git worktree remove, which refuses while it has changes or
// files git doesn't know (its build output, which git ignores, goes with it)
function removeWorktree(id) {
  // on feature/<id>, or at ../<app>-<id> when it has moved to another branch (a release branch made there)
  const home = appFolder() || git('rev-parse', '--show-toplevel') || '.';
  const at = path.join(path.dirname(home), `${path.basename(home)}-${id}`);
  const listed = (git('worktree', 'list', '--porcelain') || '').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9));
  const dir = featureFolders().get(id) || listed.find(d => path.resolve(d) === path.resolve(at));
  if (!dir) { console.error(`No folder of this repository is on feature/${id}, nor at ${at}.`); return 1; }
  // its evidence (the test report cites .amk/evidence/<id>/), which git ignores and the removal would take with it
  const kept = fs.existsSync(path.join(dir, '.amk/evidence')) ? fs.readdirSync(path.join(dir, '.amk/evidence')).filter(e => e.toLowerCase().startsWith(id.toLowerCase())) : [];
  for (const e of kept) fs.cpSync(path.join(dir, '.amk/evidence', e), path.join(home, '.amk/evidence', e), { recursive: true });
  // Xcode's own build folder for it (when it was opened in Xcode, to archive), outside the folder: named, not removed
  const derived = path.join(os.homedir(), 'Library/Developer/Xcode/DerivedData');
  const xcode = fs.existsSync(derived) ? fs.readdirSync(derived).filter(d => (read(path.join(derived, d, 'info.plist')) || '').includes(`${dir}/`)).map(d => path.join(derived, d)) : [];
  try { execFileSync('git', ['worktree', 'remove', dir], { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) {
    console.error(`${dir} stays: ${String(e.stderr || e.message).trim().split('\n').pop()} Commit or push what's there first; to drop it anyway: git worktree remove --force ${dir}`);
    return 1;
  }
  const merged = mainRef() && isAncestor(`feature/${id}`, mainRef());
  console.log(`${dir}: removed, with its build output.${kept.length ? ` Its evidence is kept in ${path.join(home, '.amk/evidence')}/ (${kept.join(', ')}).` : ''}${merged ? ` feature/${id} is merged: git branch -d feature/${id} deletes it too.` : ''}`);
  if (xcode.length) console.log(`  Xcode's build folder for it stays, outside it (${xcode.join(', ')}): delete it in Finder, or with Xcode's Settings > Locations > Derived Data.`);
  return 0;
}

// without make, only what it would make: a run to look at it changes nothing
function planFolder(make) {
  const top = git('rev-parse', '--show-toplevel');
  if (!top) { console.error('Not in a git repository.'); return 1; }
  const dir = path.join(path.dirname(top), `${path.basename(top)}-plan`);
  if (fs.existsSync(dir)) { console.log(`${dir} is there already: open a session there, and run /m-feature plan.`); return 0; }
  const main = exists('plan') || exists('origin/plan') ? null : mainRef();
  const how = exists('plan') ? [dir, 'plan'] : exists('origin/plan') ? ['-b', 'plan', dir, 'origin/plan'] : main && ['--no-track', '-b', 'plan', dir, main];
  if (!how) { console.error('No main branch found: set AMK_BASE to the branch features start from.'); return 1; }
  if (!make) {
    console.log(`Would make ${dir}: a second folder of this repository on the plan branch (${exists('plan') ? 'the branch here' : exists('origin/plan') ? 'from origin/plan' : `a new branch from ${main}`}), to plan in while a build runs here. Nothing changed: once the user agrees, node scripts/amk/specs.js plan-folder --make`);
    return 0;
  }
  try { execFileSync('git', ['worktree', 'add', ...how], { cwd: top, stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { console.error(`git worktree add: ${String(e.stderr || e.message).trim()}`); return 1; }
  const { files, missed } = copyKitFiles(top, dir);
  console.log(`${dir}: on the plan branch${files.length ? `, with the ${files.length - missed.length} kit file(s) git doesn't track here` : ''}. It needs no installs or devices: open a session there and run /m-feature plan.`);
  if (missed.length) console.log(`  not copied (copy them by hand): ${missed.join(', ')}`);
  return 0;
}

// the remote's branches as they are now, never waiting on a password or passphrase prompt: offline, it goes on with what's here
function fetchOrigin() {
  if (!git('remote')) return;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' };
  try { execFileSync('git', ['fetch', '--quiet', 'origin'], { stdio: 'ignore', timeout: 60000, env }); } catch {}
}

// the flows that reach what this branch changed since main, for a small change's device check: those that use a testID
// a changed file sets (testID="…", testID: '…'), or run a subflow that does, and the flows changed themselves
function changedFlows() {
  const main = mainRef();
  // without a main branch to compare with, what's changed and not committed yet
  const base = (main && git('merge-base', 'HEAD', main)) || 'HEAD';
  const files = [...new Set([...(git('diff', '--name-only', base) || '').split('\n'),
    ...(git('ls-files', '--others', '--exclude-standard') || '').split('\n')])].filter(Boolean);
  const ids = new Set();
  for (const f of files.filter(x => /\.(jsx?|tsx?)$/.test(x) && !x.startsWith('scripts/amk/'))) {
    for (const m of (read(f) || '').matchAll(/testID\s*[=:]\s*\{?\s*(["'`])([^"'`$]+)\1/g)) ids.add(m[2]);
  }
  const uses = text => [...stripYamlComments(text || '').matchAll(/\bid:\s*["']?([^"'\s,}]+)/g)].some(m => ids.has(m[1]));
  const subs = allFlows('.maestro/subflows').map(f => `subflows/${f}`).filter(f => files.includes(`.maestro/${f}`) || uses(read(`.maestro/${f}`)));
  return allFlows().filter(f => {
    const text = read(`.maestro/${f}`) || '';
    return files.includes(`.maestro/${f}`) || uses(text) || subs.some(sf => text.includes(sf));
  }).map(f => path.resolve('.maestro', f));
}

// the start line in a feature's progress.md: where it started, and where its PR goes (pr.js forward reads it)
function logStart(id, line) {
  const progress = `specs/${id}/progress.md`;
  const p = read(progress) || read('specs/_templates/progress.md') || '## Log\n';
  fs.mkdirSync(path.dirname(progress), { recursive: true });
  fs.writeFileSync(progress, /^## Log\s*$/m.test(p) ? p.replace(/^## Log\s*\n(\s*<!--[\s\S]*?-->\s*\n)?/m, m => `${m.replace(/\n*$/, '\n')}\n${line}\n`) : `${p.replace(/\n*$/, '\n')}\n## Log\n\n${line}\n`);
}
// feature by feature: the branch a feature is built on. A feature branch not merged into main yet (part 1 of a feature
// split in parts, its PR still open) is where the next one starts, so the next one has its code: the one you're on,
// else the newest. Its PR then goes there, and pr.js forward moves it into main once that one merges
// where a new feature branch starts: a feature branch not merged into main yet (the one you're on, else the newest), else main
function featureBase() {
  fetchOrigin();
  const main = mainRef();
  if (!main) return {};
  const built = builtOn(main);
  const open = (git('for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads/feature/') || '').split('\n').filter(Boolean)
    .filter(b => !isAncestor(b, main) && !built.has(b.slice(8)) && show(b, `specs/${b.slice(8)}/progress.md`) !== null);
  return { main, from: open.includes(branch()) ? branch() : open[0] || main };
}
const startLine = from => `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')}: started from ${from} (its PR goes to ${from.replace(/^origin\//, '')})`;

function branchFeature(id, here) {
  const name = `feature/${id}`;
  if (branch() === name) { console.log(`On ${name} already.`); return 0; }
  if (exists(name)) {
    if (git('switch', '--quiet', name) === null) { console.error(`git switch ${name} failed: commit or stash what's changed here first.`); return 1; }
    console.log(`Switched to ${name}, where ${id} is built.`);
    return 0;
  }
  // a new feature: where it's built is the user's choice, asked first (m-feature)
  if (!here) {
    console.error(`Where is ${id} built? Ask the user first, with your recommendation: in a folder of its own beside the app, recommended when it adds or upgrades a library or native SDK (specs.js branch ${id} --worktree), or on a branch here (specs.js branch ${id} --here).`);
    return 2;
  }
  const { main, from } = featureBase();
  if (!main) { console.error('No main branch found: set AMK_BASE to the branch features start from.'); return 1; }
  if (git('switch', '--quiet', '--no-track', '-c', name, from) === null) { console.error(`git switch -c ${name} ${from} failed.`); return 1; }
  logStart(id, startLine(from));
  console.log(from === main ? `Started ${name} from ${main}.`
    : `Started ${name} from ${from}, which isn't merged into ${main.replace(/^origin\//, '')} yet: ${id} builds on it, and its PR goes there (pr.js forward moves it into ${main.replace(/^origin\//, '')} once ${from} merges).`);
  return 0;
}

// the app's folder, where features are built: this repository's first checkout not on the plan branch (the main one)
const appFolder = () => (git('worktree', 'list', '--porcelain') || '').split(/\n\s*\n/)
  .map(b => ({ dir: (/^worktree (.+)$/m.exec(b) || [])[1], branch: (/^branch refs\/heads\/(.+)$/m.exec(b) || [])[1] }))
  .filter(t => t.dir && t.branch !== 'plan').map(t => t.dir)[0] || null;
const buildHere = () => { const dir = appFolder(); return dir ? `the app's folder, ${dir}: open a session there, then /m-feature build (or m-continue)` : 'a folder on main or a feature branch'; };

function start(want) {
  if (branch() === 'plan') { console.error(`This folder is on the plan branch, for planning: build in ${buildHere()}.`); return 1; }
  if (git('status', '--porcelain', '--untracked-files=no')) { console.error('Commit the changes here first (git status): a feature starts from a clean folder.'); return 1; }
  fetchOrigin();
  const ref = planRef();
  const plan = ref && show(ref, 'specs/plan.md');
  if (!plan) { console.error('No plan branch with specs/plan.md here: /m-feature plan makes one.'); return 1; }
  const main = mainRef();
  if (!main) { console.error('No main branch found: set AMK_BASE to the branch features start from.'); return 1; }
  const { rows } = planFeatures(plan);
  const waits = waitingOn(plan);
  const built = builtOn(main);
  // the build's stack: planned features done on their own branch whose PR isn't merged yet, the highest first (holding
  // the most of the others, then the latest in the plan). Done means finished there too: its requirements merged into the
  // living spec on its branch (build.md step 5), so a feature started on top of it holds all of it; one marked done before
  // that isn't stacked on, and the features waiting on it say so
  const finished = id => {
    const req = show(`feature/${id}`, `specs/${id}/requirements.md`);
    const merges = req && deltas(req).sections.some(x => x.op !== 'REMOVED' && x.blocks.length);
    return !merges || Boolean(git('grep', '-l', '-E', `^Source:[[:space:]]*specs/${id}([[:space:]]|$)`, `feature/${id}`, '--', 'specs/current/'));
  };
  const done = rows.filter(r => !built.has(r.id) && exists(`feature/${r.id}`) && /^done/i.test((building(r.id) || {}).status || ''));
  const stack = done.filter(r => finished(r.id));
  const unfinished = new Set(done.filter(r => !stack.includes(r)).map(r => r.id));
  const holds = (a, b) => isAncestor(`feature/${b}`, `feature/${a}`);
  const high = stack.map((r, i) => ({ r, i, n: stack.filter(o => o !== r && holds(r.id, o.id)).length })).sort((a, b) => b.n - a.n || b.i - a.i).map(x => x.r);
  // where a feature starts: the highest branch of the stack that holds the dependencies it has there, or main
  const baseFor = r => {
    const need = r.deps.filter(d => !built.has(d) && stack.some(o => o.id === d));
    const s = high.find(o => need.every(d => d === o.id || holds(o.id, d)));
    return s ? `feature/${s.id}` : need.length ? null : main;
  };
  const why = r => {
    if (built.has(r.id)) return 'built';
    const b = building(r.id);
    if (b) return `taken: ${b.branch}, ${b.status}${b.blocked ? `; blocked: ${b.blocked}` : ''}`;
    if (r.word !== 'approved') return r.status || 'no status';
    if (waits.has(r.id)) return `approved, but waits on ${waits.get(r.id)}`;
    const early = r.deps.filter(d => unfinished.has(d));
    if (early.length) return `waits for ${early.join(', ')} to finish: marked done on ${early.map(d => `feature/${d}`).join(', ')}, but its requirements aren't in the living spec there yet (build.md step 5: node scripts/amk/specs.js merge ${early[0]}, committed on its branch)`;
    const missing = r.deps.filter(d => !built.has(d) && !stack.some(o => o.id === d));
    if (missing.length) return `waits for ${missing.join(', ')}`;
    return baseFor(r) ? null : `waits for ${r.deps.join(', ')} to be merged: no one branch holds them all`;
  };
  const pick = want ? rows.find(r => r.id === want) : rows.find(r => !why(r));
  if (want && !pick) { console.error(`${want} isn't in specs/plan.md on ${ref}.`); return 1; }
  if (!pick || why(pick)) {
    console.log(`${want ? `${want} can't start` : 'Waiting for the plan: no feature is ready'} (specs/plan.md on ${ref}):`);
    for (const r of want ? [pick] : rows.filter(x => why(x) !== 'built')) console.log(`  ${r.id}: ${why(r)}`);
    return 3;
  }
  const approved = approvalCommit(ref, pick.id);
  if (!approved || !show(approved, `specs/${pick.id}/requirements.md`)) { console.error(`${pick.id}: no approved spec on ${ref} (specs/${pick.id}/ in the commit that approved it).`); return 1; }
  const short = approved.slice(0, 7);
  const name = `feature/${pick.id}`;
  const from = baseFor(pick);
  for (const a of [['switch', '--quiet', '--no-track', '-c', name, from], ['checkout', approved, '--', `specs/${pick.id}/`]]) {
    try { execFileSync('git', a, { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { console.error(`git ${a.join(' ')}: ${String(e.stderr || e.message).trim()}`); return 1; }
  }
  logStart(pick.id, `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')}: started from ${from} (its PR goes to ${from.replace(/^origin\//, '')}), with the spec as approved in ${short} on ${ref}`);
  try {
    execFileSync('git', ['add', '--', `specs/${pick.id}/`], { stdio: 'ignore' });
    execFileSync('git', ['commit', '--quiet', '-m', `docs(spec): ${pick.id} from the plan, as approved in ${short}\n\nSpec: specs/${pick.id}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) { console.error(`git commit: ${String(e.stderr || e.message).trim()}`); return 1; }
  console.log(`Started ${pick.id} on ${name}, from ${from} (its PR's base), with the spec as approved in ${short}.`);
  const changed = changedSince(pick.id, approved, from, main, depsOf(rows, pick.id));
  if (changed.length) {
    console.log(`Stop: the living spec changed under it, so it needs approving again (a change after approval):\n${changed.map(c => `  ${c}`).join('\n')}`);
    return 4;
  }
  return 0;
}

// a feature spec still being drafted: its work hasn't started (progress.md says "not started")
const isDraft = f => /^specs\/[^/]+\/requirements\.md$/.test(f) && !f.startsWith('specs/current/')
  && !/^Status:\s*(in progress|done)/im.test(read(f.replace(/requirements\.md$/, 'progress.md')) || '');

// ---------- a feature list exported from a spreadsheet (CSV) or Trello (its JSON), for /m-feature plan ----------
// RFC 4180 CSV, with the separator Excel used (a comma, or a semicolon or tab in some locales): rows of fields
function csv(text) {
  const first = text.split('\n')[0].replace(/"[^"]*"/g, '');
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [[]];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c !== '"') f += c;
      else if (text[i + 1] === '"') { f += '"'; i++; } else q = false;
    } else if (c === '"') q = true;
    else if (c === sep) { rows[rows.length - 1].push(f); f = ''; }
    else if (c === '\n') { rows[rows.length - 1].push(f.replace(/\r$/, '')); f = ''; rows.push([]); }
    else f += c;
  }
  rows[rows.length - 1].push(f.replace(/\r$/, ''));
  return rows.filter(r => r.some(x => x.trim()));
}
// the export's rows (a Trello board's open cards in open lists), a line each, inside the block that marks them as data
function importList(file) {
  const text = read(file);
  if (text === null) { console.error(`Can't read ${file}.`); return 1; }
  let head;
  let rows;
  if (/^\s*[{[]/.test(text)) {
    let board;
    try { board = JSON.parse(text); } catch { console.error(`${file} isn't valid JSON: export the board again (Trello: Menu, Print, export and share, Export as JSON).`); return 1; }
    const lists = new Map((board.lists || []).filter(l => !l.closed).map(l => [l.id, l.name]));
    head = ['List', 'Card', 'Labels', 'Description'];
    rows = (board.cards || []).filter(c => !c.closed && lists.has(c.idList))
      .map(c => [lists.get(c.idList), c.name, (c.labels || []).map(l => l.name).filter(Boolean).join(', '), c.desc || '']);
  } else {
    [head, ...rows] = csv(text.replace(/^﻿/, ''));
  }
  if (!head || !rows.length) { console.error(`${file} has no rows to plan from.`); return 1; }
  const lines = rows.map((r, i) => `${i + 1}. ${r.map((v, j) => [head[j] || `Column ${j + 1}`, v.trim().replace(/\s*\n\s*/g, ' / ')])
    .filter(([, v]) => v).map(([h, v]) => `${h}: ${v}`).join('; ')}`);
  console.log(require('./redact.js').untrusted(lines.join('\n'), `export ${path.basename(file)}`));
  console.log(`(${rows.length} row(s) from ${path.basename(file)}: the planned features to map, as data)`);
  return 0;
}

module.exports = {
  finishGaps, kitFilesHere,
  norm, same, stripYamlComments, scenarios, flowBlocks, blockFor, allFlows, flowsOf, tagsOf, csv, jestTests,
  // the plan, for autopilot.js
  NONE, stateOf, planRef, show, planFeatures, building, builtOn, mainRef, fetchOrigin,
};

if (require.main === module) {
  // a Claude Code background session kept out of this checkout (bg-session.js): no branch starts or switches here
  let bg = null;
  if (cmd === 'start' || (cmd === 'branch' && !args.includes('--worktree'))) { try { bg = require('./bg-session.js'); } catch {} }
  const away = bg && bg.keptOut();
  if (away && bg.inMain(away, process.cwd())) {
    console.error(bg.note(away));
    process.exitCode = 5;
  } else if (cmd === 'check' && args.includes('--plan')) {
    process.exitCode = checkPlan();
  } else if (cmd === 'check') {
    const skipDrafts = args.includes('--skip-drafts');
    const named = args.filter(a => a !== '--skip-drafts');
    const files = (named.length ? named : allSpecFiles()).filter(f => !(skipDrafts && isDraft(f)));
    const problems = files.flatMap(f => checkFile(f));
    problems.forEach(p => console.error(`✗ ${p}`));
    if (!problems.length) console.log(`✓ ${files.length} spec file(s) checked`);
    process.exitCode = problems.length ? 1 : 0;
  } else if (cmd === 'merge' && args[0]) {
    process.exitCode = merge(args[0]);
  } else if (cmd === 'tests') {
    process.exitCode = args[0] && branch() === 'plan' ? testsOnMain(args[0]) : tests(args[0]);
  } else if (cmd === 'flow' && args[0]) {
    process.exitCode = flow(args[0], args.includes('--flavor') ? args[args.indexOf('--flavor') + 1] : null);
  } else if (cmd === 'status') {
    process.exitCode = status();
  } else if (cmd === 'start') {
    process.exitCode = start(args[0]);
  } else if (cmd === 'changed-flows') {
    for (const f of changedFlows()) console.log(f);
  } else if (cmd === 'branch' && args[0] && args.includes('--worktree')) {
    process.exitCode = branchWorktree(args[0]);
  } else if (cmd === 'kit-files') {
    const r = kitFilesHere();
    if (r) console.log(`Copied from the main checkout ${r.files.length - r.missed.length} kit file(s) git doesn't track here (its git hooks, skills and tool settings)${r.missed.length ? `; not copied: ${r.missed.join(', ')}` : ''}.`);
  } else if (cmd === 'remove-worktree' && args[0]) {
    process.exitCode = removeWorktree(args[0]);
  } else if (cmd === 'branch' && args[0]) {
    process.exitCode = branchFeature(args[0], args.includes('--here'));
  } else if (cmd === 'plan-folder') {
    process.exitCode = planFolder(args.includes('--make'));
  } else if (cmd === 'import' && args[0]) {
    process.exitCode = importList(args[0]);
  } else {
    const head = fs.readFileSync(process.argv[1], 'utf8').split('\n').slice(1);
    console.log(head.slice(0, head.findIndex(l => !l.startsWith('//'))).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exitCode = 1;
  }
}
