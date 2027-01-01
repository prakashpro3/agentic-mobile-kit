'use strict';
// `agentic-mobile-kit doctor`: checks the project and this machine, and says how to fix each problem.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { tool, hookManager, hooksWired, kitRun, ignoredByGit, checkProject, emptyFolder } = require('./init');
const { afterGenerate } = require('../stacks/react-native/template/scripts/amk/tool-configs.js');

// the tool configs that differ from what rulesync generates from .rulesync/, as the kit finishes it, as CI's check does:
// generated in a copy of the tool folders (with their own settings, which rulesync keeps), so the project isn't touched.
// null when rulesync can't run
const TOOL_DIRS = ['.claude', '.codex', '.agents', '.antigravity'];
function staleToolConfigs(cwd) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amk-tool-configs-'));
  const files = (root, rel = '') => fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap(e => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return r === '.agents/skills' || e.isSymbolicLink() ? [] : e.isDirectory() ? files(root, r) : [r];
  });
  try {
    for (const rel of ['.rulesync', 'rulesync.jsonc', ...TOOL_DIRS]) {
      if (fs.existsSync(path.join(cwd, rel))) fs.cpSync(path.join(cwd, rel), path.join(tmp, rel), { recursive: true, verbatimSymlinks: true, filter: src => !/[\\/]\.agents[\\/]skills$/.test(src) });
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_(config|package|lifecycle)_/i.test(k)));
    if (tool('npx', ['-y', RULESYNC, 'generate'], { cwd: tmp, env, encoding: 'utf8', timeout: 120000 }).status !== 0) return null;
    afterGenerate(tmp);
    const read = f => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } };
    const all = TOOL_DIRS.flatMap(d => [tmp, cwd].flatMap(root => (fs.existsSync(path.join(root, d)) ? files(root, d) : [])));
    return [...new Set(all)].filter(rel => read(path.join(tmp, rel)) !== read(path.join(cwd, rel))).sort();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const screens = require('../stacks/react-native/template/scripts/amk/screens.js');

const RULESYNC = 'rulesync@27.0.0';

// run a command; return trimmed stdout, or null if it isn't installed or fails
function run(cmd, args, opts = {}) {
  const r = tool(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000, ...opts });
  return r.status === 0 ? (r.stdout || '').trim() : null;
}
const WIN = process.platform === 'win32';
// where Android Studio puts the SDK by default on each OS
const defaultSdk = () => (WIN ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'Android', 'Sdk')
  : process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Android/sdk') : path.join(os.homedir(), 'Android/Sdk'));
const version = s => (String(s || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/) || []).slice(1).map(n => Number(n || 0));
const atLeast = (v, min) => { for (let i = 0; i < 3; i++) { if ((v[i] || 0) !== min[i]) return (v[i] || 0) > min[i]; } return true; };
const read = (cwd, f) => { try { return fs.readFileSync(path.join(cwd, f), 'utf8'); } catch { return null; } };

const ok = (label, detail = '') => ({ level: 'ok', label, detail });
const warn = (label, fix) => ({ level: 'warn', label, fix });
const fail = (label, fix) => ({ level: 'fail', label, fix });

function projectChecks(cwd, opts) {
  const out = [];
  const agents = read(cwd, 'AGENTS.md');
  if (!agents || !/<!-- KIT:START/.test(agents) || !fs.existsSync(path.join(cwd, '.agents/skills/m-feature/SKILL.md'))) {
    let fix = 'run: npx agentic-mobile-kit init';
    if (emptyFolder(cwd)) fix = 'create the app here and install the kit: npx agentic-mobile-kit init --new bare (or --new expo)';
    else try { checkProject(cwd); } catch (e) { fix = e.message; } // what init would stop on
    out.push(fail('Kit installed', fix));
    return out; // the rest needs the kit
  }
  out.push(ok('Kit installed'));
  // installs from before 0.7.0, until sync moves them
  if (fs.existsSync(path.join(cwd, 'scripts/ai/verify.sh')) && !fs.existsSync(path.join(cwd, 'scripts/amk'))) {
    out.push(warn('The kit\'s folders have their old names (docs/ai, scripts/ai)', 'update the kit: run npx agentic-mobile-kit and choose Update'));
  }

  const lines = agents.split('\n').length;
  const bytes = Buffer.byteLength(agents);
  // half of what the strictest tool keeps (Antigravity cuts a rule file at 24,000 bytes; Codex stops at 32 KiB with every
  // AGENTS.md it reads), leaving room for the team's own lines, and Claude Code's advice of 200 lines
  // (docs/research/platform-limits.md in the kit)
  out.push(lines <= 200 && bytes <= 12288
    ? ok('AGENTS.md size', `${lines} lines`)
    : warn(`AGENTS.md is ${lines} lines / ${bytes} bytes`, 'keep it under 200 lines and 12 KB: Antigravity cuts a file at 24,000 bytes, Codex stops reading at 32 KiB, and every tool loads it on every turn. Move details to docs/amk/'));

  let pkg = {};
  try { pkg = JSON.parse(read(cwd, 'package.json') || '{}'); } catch {}
  const manager = hookManager(cwd, pkg);
  if (!manager) {
    const hooksPath = run('git', ['config', 'core.hooksPath'], { cwd });
    // git looks for .githooks in the worktree it runs in: one made without the kit's files (Claude Code's EnterWorktree)
    // has none when the team keeps it out of git
    out.push(hooksPath === '.githooks' && !fs.existsSync(path.join(cwd, '.githooks/pre-commit')) && ignoredByGit(cwd, '.githooks/pre-commit')
      ? fail('Git hooks don\'t run in this worktree: it has no .githooks, which git looks for here', 'run: node scripts/amk/specs.js kit-files (it copies the kit\'s files git doesn\'t track from the main checkout)')
      : hooksPath === '.githooks'
      ? ok('Git hooks active')
      // with .githooks kept out of git, install doesn't turn them on: sync does, as it puts the folder back
      : fail('Git hooks not active on this clone', ignoredByGit(cwd, '.githooks/pre-commit') ? 'run: npx agentic-mobile-kit sync' : 'run: git config core.hooksPath .githooks (your package manager\'s install does this too)'));
  } else if (manager.manual) {
    out.push(warn(`Git hooks run from ${manager.name}, without the kit's checks`, `add "${kitRun('pre-commit')}" and "${kitRun('pre-push')}" to those hooks`));
  } else if (!hooksWired(cwd, manager)) {
    out.push(fail(`The kit's checks aren't in your ${manager.name} hooks`, 'run: npx agentic-mobile-kit sync'));
  } else {
    // what git runs: core.hooksPath, or .git/hooks
    const dir = run('git', ['rev-parse', '--git-path', 'hooks'], { cwd });
    out.push(dir && fs.existsSync(path.join(cwd, dir, 'pre-commit'))
      ? ok('Git hooks active', `the kit's checks run from ${manager.name}`)
      : fail(`${manager.name} isn't set up on this clone, so no git hooks run`, 'run your package manager\'s install'));
  }

  // a team may keep .githooks out of git, so a fresh clone has none until it runs sync, and no kit checks run till then
  const noHooks = ['pre-commit', 'pre-push'].filter(h => !fs.existsSync(path.join(cwd, '.githooks', h)));
  if (noHooks.length) out.push(fail(`This clone has no ${noHooks.map(h => `.githooks/${h}`).join(' or ')}, so the kit's checks don't run`, 'run: npx agentic-mobile-kit sync'));

  if (fs.existsSync(path.join(cwd, 'scripts/amk/case-check.js'))) {
    const r = spawnSync(process.execPath, ['scripts/amk/case-check.js'], { cwd, encoding: 'utf8' });
    const lines = (r.stderr || '').trim().split('\n');
    out.push(r.status === 0 ? ok('File names match git') : fail(`Renamed only in letter case, and git missed it:${lines.slice(1, -1).join(',')}`, lines.pop()));
  }

  const tracked = (run('git', ['ls-files'], { cwd }) || '').split('\n').filter(f => /(^|\/)\.env(\.[\w.-]+)?$/.test(f) && !/\.(example|sample|template)$/.test(f));
  out.push(tracked.length ? fail(`Secret files tracked by git: ${tracked.join(', ')}`, 'git rm --cached them, rotate the secrets, keep them out of the repo') : ok('No .env files in git'));

  const claudeLink = path.join(cwd, '.claude/skills');
  if (fs.existsSync(path.join(cwd, '.claude/settings.json'))) {
    out.push(fs.existsSync(path.join(claudeLink, 'm-feature/SKILL.md'))
      ? ok('Claude Code skills link')
      : fail('.claude/skills link missing or broken', WIN
        ? 'turn on Developer Mode (Settings > System > For developers), run "git config core.symlinks true", then "npx agentic-mobile-kit init" again'
        : 'run: ln -sfn ../.agents/skills .claude/skills'));
  }

  if (!opts.skipNetwork && fs.existsSync(path.join(cwd, 'rulesync.jsonc'))) {
    const stale = staleToolConfigs(cwd);
    out.push(stale === null ? warn('Tool configs not checked', 'rulesync couldn\'t run here (it needs the network): run doctor again online')
      : !stale.length ? ok('Tool configs match .rulesync/')
      : warn(`Tool configs out of date with .rulesync/: ${stale.slice(0, 3).join(', ')}${stale.length > 3 ? ' and more' : ''}`,
        `run: npx -y ${RULESYNC} generate && node scripts/amk/tool-configs.js, then commit`));
  }

  const docs = fs.existsSync(path.join(cwd, 'docs/amk')) ? 'docs/amk' : 'docs/ai';
  const unfilled = ['product', 'tech', 'structure', 'conventions'].filter(n => {
    const t = read(cwd, `${docs}/${n}.md`);
    return t !== null && t.replace(/<!--[\s\S]*?-->/g, '').replace(/^#.*$/gm, '').trim() === '';
  });
  out.push(unfilled.length
    ? warn(`${docs} not filled in: ${unfilled.join(', ')}`, 'run the m-onboard skill in your AI tool: it drafts them from the code')
    : ok(`${docs} filled in`));
  return out;
}

// an Android emulator's smallest screen width in dp, from its config.ini: 600 and up is a tablet
function avdWidth(name) {
  const home = process.env.ANDROID_AVD_HOME || path.join(process.env.ANDROID_USER_HOME || path.join(os.homedir(), '.android'), 'avd');
  const ini = Object.fromEntries((read(home, `${name}.avd/config.ini`) || '').split('\n').map(l => l.split('=').map(s => s.trim())));
  const [w, h, d] = ['hw.lcd.width', 'hw.lcd.height', 'hw.lcd.density'].map(k => Number(ini[k]));
  return d ? Math.min(w, h) * 160 / d : 0;
}

function machineChecks(cwd) {
  const out = [];
  // verify.sh checks tablets for apps that run on them, so they need an iPad simulator and a tablet emulator
  const s = screens.screens(cwd);
  const tablets = Boolean(s.ios && s.ios.tablet);
  const node = version(process.versions.node);
  out.push(node[0] >= 20 ? ok('Node', process.versions.node) : fail(`Node ${process.versions.node}`, 'install Node 20 or newer'));

  const pm = fs.existsSync(path.join(cwd, 'yarn.lock')) ? 'yarn' : fs.existsSync(path.join(cwd, 'pnpm-lock.yaml')) ? 'pnpm' : 'npm';
  out.push(run(pm, ['--version'], { cwd }) ? ok(`Package manager (${pm})`) : fail(`${pm} not found`, pm === 'npm' ? 'install Node' : 'run: corepack enable'));
  if (fs.existsSync(path.join(cwd, 'package.json'))) {
    out.push(fs.existsSync(path.join(cwd, 'node_modules')) ? ok('Dependencies installed')
      : fail('Dependencies not installed', `run: ${fs.existsSync(path.join(cwd, 'scripts/amk/install-deps.sh')) ? 'sh scripts/amk/install-deps.sh' : `${pm} install`}`));
  }

  // iOS (macOS only)
  if (process.platform === 'darwin') {
    const xcode = run('xcodebuild', ['-version']);
    out.push(xcode ? ok('Xcode', xcode.split('\n')[0]) : fail('Xcode not found', 'install Xcode from the App Store, then: sudo xcode-select -s /Applications/Xcode.app'));
    out.push(run('pod', ['--version']) ? ok('CocoaPods') : fail('CocoaPods not found', 'install it: brew install cocoapods'));
    if (fs.existsSync(path.join(cwd, 'ios'))) {
      out.push(fs.existsSync(path.join(cwd, 'ios/Pods')) ? ok('iOS pods installed') : warn('iOS pods not installed', 'run: cd ios && pod install'));
    }
    const sims = run('xcrun', ['simctl', 'list', 'devices', 'available']);
    out.push(sims && /iPhone/.test(sims) ? ok('iPhone simulator available') : warn('No iPhone simulator', 'add one in Xcode > Settings > Components / Window > Devices and Simulators'));
    if (tablets) out.push(sims && /iPad/.test(sims) ? ok('iPad simulator available') : warn('No iPad simulator: the app runs on iPad, so verify.sh checks iPads', 'add one in Xcode > Window > Devices and Simulators'));
  }

  // Android
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || defaultSdk();
  const adb = path.join(sdk, 'platform-tools', WIN ? 'adb.exe' : 'adb');
  out.push(fs.existsSync(adb) ? ok('Android SDK', sdk) : fail('Android SDK not found', 'install Android Studio, or set ANDROID_HOME'));
  const avds = run(path.join(sdk, 'emulator/emulator'), ['-list-avds']);
  out.push(avds ? ok('Android emulator', avds.split('\n')[0]) : warn('No Android emulator', 'create one in Android Studio > Device Manager'));
  const tabletAvd = (avds || '').split('\n').find(a => a && avdWidth(a) >= 600);
  if (tablets) out.push(tabletAvd ? ok('Android tablet emulator', tabletAvd) : warn('No Android tablet emulator: the app runs on tablets, so verify.sh checks them', 'create one in Android Studio > Device Manager > Tablet'));
  const java = spawnSync('java', ['-version'], { encoding: 'utf8' });
  const jv = version((java.stderr || '').match(/version "([^"]+)"/)?.[1]);
  out.push(jv[0] >= 17 ? ok('Java', jv.join('.')) : fail(java.error ? 'Java not found' : `Java ${jv.join('.')}`, 'install JDK 17 (e.g. the one bundled with Android Studio)'));

  // tools the checks use
  const maestro = run('maestro', ['--version']);
  const ciMaestro = (read(cwd, '.github/workflows/e2e.yml') || '').match(/MAESTRO_VERSION:\s*([\d.]+)/)?.[1];
  if (!maestro) out.push(warn('Maestro not installed (needed by verify.sh)', 'install: curl -fsSL https://get.maestro.mobile.dev | bash'));
  else {
    const mv = (maestro.split('\n').pop() || '').trim();
    out.push(ciMaestro && mv !== ciMaestro
      ? warn(`Maestro ${mv} here, ${ciMaestro} in CI`, `use the same version: MAESTRO_VERSION=${ciMaestro} curl -fsSL https://get.maestro.mobile.dev | bash`)
      : ok('Maestro', mv));
  }
  out.push(run('gitleaks', ['version']) ? ok('gitleaks') : warn('gitleaks not installed', 'pre-commit falls back to a basic secret check; install: brew install gitleaks'));
  return out;
}

function aiToolChecks(cwd) {
  const out = [];
  const home = os.homedir();
  const real = fs.realpathSync(cwd);

  if (process.env.ANTHROPIC_API_KEY) {
    out.push(warn('ANTHROPIC_API_KEY is set in this shell', 'Claude Code bills this API key instead of your Claude subscription; unset it if that isn\'t intended'));
  }

  const codexCfg = read(home, '.codex/config.toml');
  if (codexCfg !== null && fs.existsSync(path.join(cwd, '.codex'))) {
    const trusted = [cwd, real].some(p => codexCfg.includes(`[projects."${p}"]`) && new RegExp(`\\[projects\\."${p.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"\\][^\\[]*trust_level\\s*=\\s*"trusted"`).test(codexCfg));
    out.push(trusted
      ? ok('Codex trusts this project', 'its hooks still need approving once in Codex')
      : warn('Codex doesn\'t trust this project yet', 'open the project in Codex once, trust it and approve its hooks; until then the guard hook is off in Codex'));
  }

  const agy = run('agy', ['--version']);
  if (agy) {
    out.push(atLeast(version(agy), [1, 3, 0]) ? ok('Antigravity CLI', agy) : warn(`Antigravity CLI ${agy}`, 'update: agy update (versions before 1.3 ignore AGENTS.md)'));
    let trusted = false;
    try { trusted = (JSON.parse(read(home, '.gemini/antigravity-cli/settings.json') || '{}').trustedWorkspaces || []).some(p => p === cwd || p === real); } catch {}
    out.push(trusted ? ok('Antigravity trusts this project') : warn('Antigravity doesn\'t trust this project yet', 'open it in Antigravity once and trust the folder'));
  }
  return out;
}

function doctor(cwd, opts = {}) {
  return [
    ['Project', projectChecks(cwd, opts)],
    ['This machine', machineChecks(cwd)],
    ['AI tools', aiToolChecks(cwd)],
  ];
}

function printDoctor(sections, log = console.log) {
  const icon = { ok: '✓', warn: '!', fail: '✗' };
  let failures = 0;
  let warnings = 0;
  for (const [title, checks] of sections) {
    log(`\n${title}`);
    for (const c of checks) {
      if (c.level === 'fail') failures++;
      if (c.level === 'warn') warnings++;
      log(`  ${icon[c.level]} ${c.label}${c.detail ? ` (${c.detail})` : ''}`);
      if (c.fix) log(`      → ${c.fix}`);
    }
  }
  log(`\n${failures} problem(s), ${warnings} warning(s).`);
  return failures;
}

module.exports = { doctor, printDoctor, projectChecks };
