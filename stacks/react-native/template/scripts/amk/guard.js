#!/usr/bin/env node
// Agent guard hook (preToolUse). Blocks destructive shell commands and access to secret files.
// Each AI tool sends a differently shaped JSON payload, so look for command and path fields anywhere in it.
const fs = require('fs');
const path = require('path');
// the project this script is in (scripts/amk/): the agent may have moved into a subfolder
const root = path.join(__dirname, '..', '..');

// a git worktree made without the kit's files the main checkout keeps out of git (Claude Code's EnterWorktree): copied in
// before its first command, so its git hooks run and the skills' links resolve (specs.js kit-files)
try {
  if (fs.statSync(path.join(root, '.git')).isFile() && !(fs.existsSync(path.join(root, '.githooks')) && fs.existsSync(path.join(root, '.agents')))) {
    require('./specs.js').kitFilesHere(root);
  }
} catch {}

let payload;
const raw = fs.readFileSync(0, 'utf8');
try { payload = JSON.parse(raw); } catch { payload = { command: raw }; }

const commands = [];
const paths = [];
(function walk(v, key) {
  if (Array.isArray(v)) {
    if (/^(command|cmd|CommandLine)$/i.test(key) && v.every(x => typeof x === 'string')) commands.push(v.join(' '));
    else v.forEach(x => walk(x, key));
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) walk(x, k);
  } else if (typeof v === 'string') {
    if (/^(command|cmd|CommandLine)$/i.test(key)) commands.push(v);
    if (/^(file_path|path|AbsolutePath|TargetFile|filePath)$/.test(key)) paths.push(v);
  }
})(payload, '');

// rm with a recursive flag and a force flag anywhere before the next ; & | (-rf, -Rf, -r -f, --recursive --force);
// a push with --force, -f or a +refspec. The ones the rules say to ask about first (ask) can be approved in Claude Code
const DESTRUCTIVE = [
  /\brm(?=[^;&|\n]*\s(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\b)(?=[^;&|\n]*\s(-[a-zA-Z]*f[a-zA-Z]*|--force)\b)/,
  { re: /git\s+reset\s+--hard/, ask: 'throws away every uncommitted change' },
  /git\s+push\s+(.*\s)?((--force|-f)\b|\+\S)/, /git\s+clean\s+-[a-z]*f/,
  { re: /--no-verify/, ask: 'skips the checks of the git hooks' },
  /xcrun\s+simctl\s+erase/,
].map(r => (r instanceof RegExp ? { re: r } : r));

// heredoc bodies out of a command, each replaced by a mark on the line that starts it ("<<<" is no heredoc)
function heredocs(c) {
  const bodies = [];
  const lines = c.split('\n');
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    kept.push(lines[i]);
    for (const m of [...lines[i].matchAll(/(?<!<)<<(-?)\s*(['"]?)([A-Za-z_][\w.-]*)\2/g)]) {
      const body = [];
      while (++i < lines.length && (m[1] ? lines[i].replace(/^\t+/, '') : lines[i]) !== m[3]) body.push(lines[i]);
      kept[kept.length - 1] += ` \u0000${bodies.push(body.join('\n')) - 1}\u0000`;
    }
  }
  return { text: kept.join('\n'), bodies };
}
// a command's parts between ; & | && || and line ends outside quotes ("a\|b" in a grep pattern stays whole), each
// with its first word and the heredoc bodies it feeds
function parts(c) {
  const { text, bodies } = heredocs(c.replace(/\d*>&\d*-?/g, ' '));
  const out = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { cur += ch; if (ch === '\\' && q === '"') cur += text[++i] || ''; else if (ch === q) q = null; continue; }
    if (ch === '\\') { cur += ch + (text[++i] || ''); continue; }
    if (ch === "'" || ch === '"') q = ch;
    if (!q && ';&|\n'.includes(ch)) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim()).filter(Boolean).map(s => {
    const words = s.replace(/\u0000\d+\u0000/g, '').split(/\s+/).filter(w => !/^\w+=/.test(w)).map(w => w.replace(/^['"]|['"]$/g, ''));
    const fed = [...s.matchAll(/\u0000(\d+)\u0000/g)].map(m => bodies[m[1]]);
    // git's subcommand comes after its options: git -C <folder> check-ignore, git -c <setting> commit
    let at = 1;
    while (path.basename(words[0] || '') === 'git' && /^-/.test(words[at] || '')) at += /^-[Cc]$/.test(words[at]) ? 2 : 1;
    return { text: s.replace(/\u0000\d+\u0000/g, ''), first: path.basename(words[0] || ''), second: words[at] || '', fed };
  });
}
// what only searches or prints: its quoted text isn't run, unless the command also hands text to a shell, or runs
// commands inside it ($( ), backticks, <( ))
const TEXT = /^(grep|egrep|fgrep|rg|ag|ack|echo|printf)$/;
const RUNS = /(^|[\s|;&(])(sh|bash|zsh|dash|ksh|fish|eval|xargs|source|parallel|ssh)(?=$|[\s;&|)])|(^|[;&|]\s*)\.\s/;
const NESTED = /\$\(|`|<\(|>\(/;
// what only looks whether a file is there, without reading it
const EXISTS = /^(ls|test|\[|\[\[|stat)$/;
// what writes a heredoc's text as it is: its body is data, not code
const DATA = /^(cat|tee)$/;
// a search: its pattern (what -e gives, else its first word that isn't an option), which only names what it looks for
const SEARCH = /^(grep|egrep|fgrep|rg|ag|ack)$/;
const withoutPattern = t => {
  const words = t.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) || [];
  const at = words[0] && /(^|\/)git$/.test(words[0]) ? 2 : 1;
  // patterns read from a file (-f, --file): that file is read, and no word is a pattern
  if (words.some((w, i) => i >= at && (/^-[a-zA-Z]*f/.test(w) || /^--file(=|$)/.test(w)))) return t;
  const e = words.findIndex((w, i) => i >= at && /^(-e|--regexp)$/.test(w));
  const drop = e >= 0 ? e + 1 : words.findIndex((w, i) => i >= at && !w.startsWith('-'));
  return words.filter((w, i) => i !== drop && !(e >= 0 && /^--regexp=/.test(w))).join(' ');
};
// the statement a part is in: its pipeline, between ; && || and line ends (the whole command when quotes hide where)
const statementOf = (c, p) => c.split(/;|&&|\|\||\n/).find(s => s.includes(p.text)) || c;
// a part's text where the rules apply: without a search's patterns (or, for secret files, a look whether one is there,
// and the pattern a search looks for), a commit's message, a pull request's or issue's title and body, or a data heredoc
function checked(c, p, reading = false) {
  const plain = !RUNS.test(statementOf(c, p)) && !NESTED.test(p.text);
  if (plain && !reading && (TEXT.test(p.first) || (p.first === 'git' && p.second === 'grep'))) return '';
  if (plain && reading && (EXISTS.test(p.first) || (p.first === 'git' && /^(check-ignore|ls-files)$/.test(p.second)))) return '';
  const runs = !plain;
  let t = p.text;
  if (!runs && p.first === 'git' && p.second === 'commit') t = t.replace(/(\s(?:-m|--message)(?:=|\s+))("(?:[^"\\$`]|\\.)*"|'[^']*')/g, '$1MSG');
  if (!runs && p.first === 'gh') t = t.replace(/(\s(?:-t|--title|-b|--body)(?:=|\s+))("(?:[^"\\$`]|\\.)*"|'[^']*')/g, '$1TEXT');
  if (!runs && reading && (SEARCH.test(p.first) || (p.first === 'git' && p.second === 'grep'))) t = withoutPattern(t);
  return DATA.test(p.first) ? t : [t, ...p.fed].join('\n');
}

// git commands that throw away work for good: every uncommitted change (a checkout or restore of the whole tree, a forced
// checkout or switch), saved stashes, a branch with commits merged nowhere. Undoing one file's edit stays allowed
const discards = (c, notStash = false) => parts(c).map(p => checked(c, p)).some(s => {
  const m = /\bgit\s+(checkout|restore|switch|stash|branch)\b(.*)/.exec(s);
  if (!m) return false;
  const args = m[2].trim().split(/\s+/).filter(Boolean);
  const short = args.filter(a => /^-[a-zA-Z]+$/.test(a)).join('');
  const has = (letter, long) => short.includes(letter) || args.includes(long);
  const everything = args.some(a => /^['"]?(\.|\.\/|:\/|\*)['"]?$/.test(a));
  if (m[1] === 'checkout') return everything || has('f', '--force');
  // --staged alone only unstages: the changes stay
  if (m[1] === 'restore') return everything && (!has('S', '--staged') || has('W', '--worktree'));
  if (m[1] === 'switch') return has('f', '--force') || args.includes('--discard-changes');
  if (m[1] === 'stash') return !notStash && (args[0] === 'drop' || args[0] === 'clear');
  return short.includes('D') || (has('d', '--delete') && has('f', '--force'));
});
// example files (.env.example, .env.local.example, .env.sample, .env.template) aren't secrets
const secretFile = /(^|[\s/'"=])\.env(?![\w.-]*\.(?:example|sample|template)(?=$|[\s'";|&)]))(\.[\w.-]+)?(?=$|[\s'";|&)])|\.(keystore|jks|p8|p12|mobileprovision)\b/;
// the project's own secret files: .amk-secrets lists them, one path from the project root per line (a folder ends in /)
let listed = [];
try { listed = fs.readFileSync(path.join(root, '.amk-secrets'), 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')); } catch {}
const secret = s => secretFile.test(s) || listed.some(p => s.includes(p));

const block = reason => { process.stderr.write(`Blocked by scripts/amk/guard.js: ${reason}\n`); process.exit(2); };
// what the rules say to ask about first: Claude Code asks the developer (an unattended build, or another tool, blocks it)
const asks = [];
for (const c of commands) {
  // a message that runs commands ($( ), backticks) is checked too: it can come from a file instead
  const inMessage = /git\s+commit\b/.test(c) ? '\n(Only in the commit message? Write it to a file and use git commit -F <file>.)' : '';
  for (const p of parts(c)) {
    for (const r of DESTRUCTIVE.filter(d => d.re.test(checked(c, p)))) {
      if (r.ask) asks.push(`${c.trim()}\nIt ${r.ask}. The project's rules (AGENTS.md) say to ask first: approve it only if you meant to.`);
      else block(`destructive command: ${c}${inMessage}`);
    }
  }
  // device work around verify.sh: it takes no device lock (so it collides with another check on that device) and leaves
  // no evidence or report. Claude Code asks the developer, who may have asked for it by hand
  const hand = parts(c).find(p => {
    const t = checked(c, p);
    return (p.first === 'maestro' && /\stest\b/.test(t)) || p.first === 'maestro-runner' || /\b(?:react-native|expo)\s+start\b/.test(t)
      || (p.first === 'adb' && /\bshell\s+input\b/.test(t));
  });
  if (hand) asks.push(`${c.trim()}\nIt runs device work around verify.sh: no device lock, so it can collide with another check on that device, and no evidence or report. The project's rules (AGENTS.md) say device work goes through verify.sh (--flow <file>, --debug; setup in .amk-test): approve it only if the user asked for it by hand.`);
  if (discards(c, true)) {
    block(`this throws away work that can't be brought back (uncommitted changes, stashes or unmerged commits): ${c}\n`
      + `Ask the user first, or keep the work: git stash, or a commit. To undo your own edit to a file: git checkout -- <that file>.${inMessage}`);
  }
  // a stash: Claude Code asks the developer, who knows whether it's still wanted (often the agent's own, for a moment)
  if (discards(c)) asks.push(`${c.trim()}\nIt deletes a stash for good: what's in it can't be brought back. The project's rules (AGENTS.md) say to ask first: approve it only if you meant to.`);
  if (parts(c).some(p => secret(checked(c, p, true)))) {
    block(`shell access to a secret file: ${c}\n(Only naming it in text you write, such as a comment in a flow? Write that file with the edit tool, or with cat > <file> <<'EOF', which the guard reads as data.)`);
  }
}
for (const p of paths) {
  if (secret(p)) block(`access to a secret file: ${p}`);
}

// letting background sessions edit the checkout is the user's choice, and theirs to run
for (const c of commands) {
  if (parts(c).some(p => /bg-session\.js['"]?\s+allow\b/.test(checked(c, p)))) {
    block(`letting background sessions edit this checkout is the user's choice: ask, and if they want it, they type ! node scripts/amk/bg-session.js allow`);
  }
}

// A Claude Code background session kept out of this checkout (scripts/amk/bg-session.js): Claude Code refuses its edits
// here, and the shell doesn't make them instead. A command that changes files or the branch in it is refused: a write
// into it (>, >>, tee, cp, sed -i, …), a git command that changes the branch or the files, a formatter's --write or --fix,
// an install, code run inline or from a script outside the project that writes files. What runs in a worktree passes
let bg = null;
if (process.env.CLAUDE_JOB_DIR) { try { bg = require('./bg-session.js'); } catch {} }
const away = bg && bg.keptOut(payload.cwd || process.cwd());
if (away) {
  const home = require('os').homedir();
  const expand = w => w.replace(/^(['"])(.*)\1$/s, '$2').replace(/^~(?=\/|$)/, home)
    .replace(/\$\{?(CLAUDE_JOB_DIR|TMPDIR|HOME)\}?/g, (m, v) => process.env[v] || m);
  const CODE = /\bopen\s*\([^)]*,\s*(?:mode\s*=\s*)?['"](?=[rwabxt+]{1,3}['"])[rbt]*[wax+]|\.write_(?:text|bytes)\s*\(|\b(?:writeFileSync|appendFileSync|writeFile|appendFile|createWriteStream|copyFileSync|renameSync|rmSync|unlinkSync|file_put_contents)\b|\bshutil\.|\bos\.(?:rename|replace|remove|unlink)\b|\bFile\.write\b|\bIO\.write\b/;
  for (const c of commands) {
    let dir = payload.cwd || process.cwd();
    const bodies = heredocs(c).bodies;
    for (const p of parts(c)) {
      const words = p.text.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) || [];
      while (words.length > 1 && /^\w+=/.test(words[0])) words.shift();
      const args = words.slice(1).map(expand);
      if (p.first === 'cd') { dir = path.resolve(dir, args[0] || home); continue; }
      // git's subcommand comes after its options (-C <folder> runs it there, -c <setting>)
      let at = dir;
      let i = 0;
      while (p.first === 'git' && args[i] && args[i].startsWith('-')) { if (args[i] === '-C') at = path.resolve(dir, args[i + 1] || '.'); i += /^-[Cc]$/.test(args[i]) ? 2 : 1; }
      const sub = args[i];
      if (!bg.inMain(away, at)) continue;
      // a file it names in this checkout: as written, or from a variable it can't follow (skipped)
      const here = f => Boolean(f) && !f.includes('$') && bg.inMain(away, path.resolve(at, f));
      const targets = [];
      words.forEach((w, i) => { const m = /^(?:\d|&)?>>?(.*)$/.exec(w); if (m) targets.push(expand(m[1] || words[i + 1] || '')); });
      const files = args.filter(a => a && !a.startsWith('-') && !/^(?:\d|&)?>/.test(a));
      // sed and perl: the first word that isn't an option is the script, unless -e gives it (an empty word: sed -i '' on a Mac)
      const edited = () => { const out = []; let script = true;
        for (let i = 0; i < args.length; i++) {
          if (/^(-e|--expression|-f|--file)$/.test(args[i])) { script = false; i++; } else if (/^-[a-zA-Z]*e$/.test(args[i]) && p.first === 'perl') { script = false; i++; } else if (!args[i].startsWith('-') && args[i]) { if (script) script = false; else out.push(args[i]); }
        }
        return out; };
      const code = [...args.filter((a, i) => /^-[a-zA-Z]*[ce]$/.test(args[i - 1] || '')), ...p.fed, ...bodies];
      const script = args.find(a => !a.startsWith('-'));
      if (script && !here(script)) { try { code.push(fs.readFileSync(path.resolve(at, script), 'utf8').slice(0, 200000)); } catch {} }
      const changes = targets.some(here)
        || (/^(cp|mv|ln|install)$/.test(p.first) && here(files[files.length - 1]))
        || (/^(rm|rmdir|touch|mkdir|chmod|chown|truncate|tee|patch)$/.test(p.first) && files.some(here))
        || (p.first === 'dd' && args.some(a => a.startsWith('of=') && here(a.slice(3))))
        || ((p.first === 'sed' || p.first === 'perl') && args.some(a => /^(-[a-zA-Z]*i|--in-place)/.test(a)) && edited().some(here))
        || (p.first === 'git' && /^(switch|checkout|restore|apply|am|merge|rebase|cherry-pick|revert|reset|pull|commit|rm|mv|clean|stash)$/.test(sub || '') && !(sub === 'stash' && /^(list|show)$/.test(args[args.indexOf('stash') + 1] || '')))
        || words.some(w => /^--(write|fix)$/.test(w))
        || (/^(npm|yarn|pnpm|bun)$/.test(p.first) && /^(install|i|ci|add|remove|uninstall|up|upgrade)$/.test(sub || ''))
        || (/^(python[\d.]*|node|ruby|perl|php|bun|deno)$/.test(p.first) && code.some(t => CODE.test(t)));
      if (changes) {
        block(`this Claude Code background session is kept out of this checkout (${away.main}): Claude Code refuses its edits here, and the shell doesn't make them instead: ${p.text}\n${bg.choices(away.main)}`);
      }
    }
  }
}

if (asks.length) {
  if (process.env.AMK_AUTOPILOT || !(/[\\/]\.claude[\\/]/.test(String(payload.transcript_path || '')) || process.env.CLAUDECODE)) block(`destructive command: ${asks[0]}`);
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `scripts/amk/guard.js: ${asks.join('\n')}` } })}\n`);
  process.exit(0);
}

// An unattended build (scripts/amk/autopilot.js sets AMK_AUTOPILOT) works under your GitHub login, so it never does what
// only a person should: call GitHub's API directly, approve a pull request or request changes, merge without
// auto-merge, touch the trigger labels, push anything but a feature/ or fix/ branch by name, or change the guardrails
// (autopilot.js and the pre-commit hook hold the same list)
if (process.env.AMK_AUTOPILOT) {
  const GUARDRAILS = /^(?:scripts\/amk\/|\.rulesync\/|\.githooks\/|\.github\/workflows\/|\.agents\/|\.claude\/|\.codex\/|(?:\.github\/|docs\/)?CODEOWNERS$|AGENTS\.md$|CLAUDE\.md$|rulesync\.jsonc$|\.amk-(?:coverage|size-caps|secrets|screens|test)$|\.maestro\/\.amk-known-failures$)/;
  const roots = [root, fs.realpathSync(root)];
  const rel = p => roots.map(r => path.relative(r, path.resolve(r, p)).replace(/\\/g, '/')).find(x => !x.startsWith('..')) || '';
  // relative to the project, or as written without leading ../ (after a cd the guard doesn't follow)
  const kept = p => { const f = String(p).replace(/^['"]|['"]$/g, ''); return GUARDRAILS.test(rel(f)) || GUARDRAILS.test(f.replace(/^(?:\.{1,2}\/)+/, '')); };
  const refuse = (what, c) => block(`an unattended build ${what}: ${c.trim()}`);
  const writes = /^\s*(?:cp|mv|rm|rmdir|ln|chmod|chown|truncate|touch|mkdir|install|tee|dd|patch|sed\s+(?:-[a-zA-Z]*i|--in-place)|perl\s+-[a-zA-Z]*i|git\s+(?:apply|checkout|restore|rm|mv))\b/;
  const edits = /^(Edit|Write|MultiEdit|NotebookEdit|apply_patch|write_to_file|replace_file_content|multi_replace_file_content|sed_file|notebook_edit)$/;
  if (edits.test(payload.tool_name || '') && paths.some(kept)) refuse('doesn\'t change the kit\'s guardrails (its scripts, hooks and tool settings, the workflows, the agents\' instructions)', paths.join(' '));
  for (const c of commands) {
    for (const f of c.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)) {
      if (kept((f[1] || f[2]).trim())) refuse('doesn\'t change the kit\'s guardrails (its scripts, hooks and tool settings, the workflows, the agents\' instructions)', f[0]);
    }
    // a redirection such as 2>&1 isn't a command separator
    for (const s of c.replace(/\d*>&\d*-?/g, ' ').split(/&&|\|\||[;&|\n]/)) {
      if (/\bgh\s+api\b/.test(s)) refuse('doesn\'t call GitHub\'s API directly', s);
      if (/\bgh\s+pr\s+review\b/.test(s)) refuse('doesn\'t approve pull requests or request changes: a person does', s);
      if (/\bgh\s+pr\s+merge\b/.test(s) && !/\s--auto\b/.test(s)) refuse('merges only through auto-merge, after a person approves', s);
      if (/\bgh\b/.test(s) && /\bamk-(?:ready|fix)\b/.test(s)) refuse('doesn\'t add or remove the amk-ready or amk-fix labels: a person does', s);
      const push = /\bgit\s+push\b(.*)/.exec(s);
      if (push) {
        // its words, without redirections (2>/dev/null, > out.txt)
        const words = push[1].replace(/\d*>{1,2}\s*\S+|<\s*\S+/g, ' ').trim().split(/\s+/).filter(Boolean);
        const refs = words.filter(w => !w.startsWith('-')).slice(1);
        if (words.some(w => w.startsWith('-') && !/^(-u|--set-upstream|-q|--quiet|-v|--verbose|--progress|--no-progress|--porcelain)$/.test(w))
          || !refs.length || refs.some(r => !/^(?:feature|fix)\/[A-Za-z0-9._/-]+$/.test(r))) {
          refuse('pushes only its own feature/ or fix/ branch, named (git push -u origin feature/<id>)', s);
        }
      }
      const targets = [...s.matchAll(/>{1,2}\s*([^\s;&|<>]+)/g)].map(m => m[1]);
      if (targets.some(kept) || (writes.test(s) && s.trim().split(/\s+/).slice(1).some(kept))) {
        refuse('doesn\'t change the kit\'s guardrails (its scripts, hooks and tool settings, the workflows, the agents\' instructions)', s);
      }
    }
  }
}
process.exit(0);
