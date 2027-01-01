<!-- KIT:START agentic-mobile-kit {{KIT_VERSION}} ci={{KIT_CI}} stack={{KIT_STACK}} (edit outside these markers; the kit updates what's inside) -->
# {{APP_NAME}}: instructions for AI agents

Read by every AI tool here (Claude Code through CLAUDE.md); details live in `docs/amk/`.

Other AI workflow frameworks in this project (Superpowers, BMAD, proAgents, …) keep working for everything else. When the user starts a task with an `m-` skill (`/m-feature`, `$m-feature`, …), follow that skill's steps for the whole task; where another framework's instructions differ, the `m-` skill wins.

## Project

- Expo SDK {{EXPO_SDK}}, React Native {{RN_VERSION}} ({{RN_ARCH}}), React {{REACT_VERSION}}, {{LANGUAGE}}, Node {{NODE_VERSION}}. Package manager: {{PM}}.
- Screens: {{SCREENS}}. Build every screen for each of them (`docs/amk/expo.md`, Tablets and landscape); `verify.sh` checks each one.
- What the app does: `docs/amk/product.md`, and requirement by requirement, as it works now: `specs/current/`. Stack and services: `docs/amk/tech.md`. Folders and layers: `docs/amk/structure.md`. Code style: `docs/amk/conventions.md`.
- The app's own words, to use in names, specs and messages: `docs/amk/glossary.md`.
- How the app looks, which new screens follow (colours, type, spacing, controls): `docs/amk/design-system.md`.

## Commands

| Task | Command |
|---|---|
| Install dependencies | `sh scripts/amk/install-deps.sh` |
| Add a library (ask first) | `npx expo install <package>` (the SDK's version) |
| Lint, typecheck, test (each skips what the app lacks) | `sh scripts/amk/pm-run.sh lint` (or `typecheck`, `test`) |
| Check dependency versions and app config | `npx expo install --check`, `npx expo-doctor` |
| Check on devices (release builds, Maestro flows, screenshots) | `sh scripts/amk/verify.sh all --spec <id>`; some screens: `--screens phone` (or `tablet`, `landscape`, …); smoke flows: `--tags smoke`; mock API: `--mock`; largest text: `--large-text`; dark mode: `--dark`; a real iPhone or iPad the user names: `AMK_IOS_DEVICE=<its UDID>` (flows clear its data); devices the user picks: a line each in `.amk/devices` (`AMK_ANDROID_AVD=<name>`); by hand: `verify.sh install android [device]`; while fixing, no build for JS changes: `--debug` |
| Check devices at the same time | `sh scripts/amk/verify.sh plan --spec <id>` prints a command per device, each for an `m-device-checker` subagent |
| After each task: lint, typecheck and the tests of the changed files | `sh scripts/amk/verify.sh quick --related` |
| React Native mistakes, flow problems and oversized code in this branch's changes (`verify.sh quick` runs it) | `node scripts/amk/rn-check.js` |
| Specs, the living spec and the plan | `node scripts/amk/specs.js status` (or `check`, `tests <id>`, `flow <id>`, `merge <id>`, `check --plan`, `plan-folder`, `import <file>`, `start [<id>]`) |
| Unattended (a person starts it; never skipping permission prompts): review fixes, `amk-fix` bugs, approved features | `node scripts/amk/autopilot.js [--reviews \| --bugs \| --features]`; first `node scripts/amk/autopilot.js check` |
| A feature's PR: checks, review comments, auto-merge, stacked branches | `node scripts/amk/pr.js checks` (or `comments`, `automerge`, `forward`) |
| Check a release before tagging it (versions, store review rules, debug leftovers) | `node scripts/amk/release-check.js` |
| Signed release builds (a person runs them: they use the signing keys) | `sh scripts/amk/release-build.sh android`, `sh scripts/amk/release-build.sh ios` |

## Definition of done

A task is done only when:
1. `sh scripts/amk/verify.sh quick` passes (lint, typecheck, tests) and you show its output from this session. In an app whose base branch already fails some of them, it passes when your change adds no new failure, and lists the old ones: leave those alone unless the task is to fix them;
2. UI changes were checked with `sh scripts/amk/verify.sh all --spec <id>` on iOS and Android, on each screen listed above (or those the user chose for this task: `Devices:` in `progress.md`), and you looked at the screenshots. On a Mac, check iOS yourself unless the user chose otherwise; don't hand it to a teammate. On Windows or Linux (no Mac) it covers Android only: say in `progress.md` and the PR that iOS still needs a Mac, and don't merge until a teammate has checked it;
3. the change stays inside the task's scope;
4. `specs/<id>/progress.md` is updated, when working from a spec;
5. tests are assessed (added, changed or retired, or why none), the flows of the areas it touches ran, and what didn't run is listed with its reason, in `specs/<id>/test-report.md` (`m-test`).

Never say a check passed unless you ran it in this session.

## Rules

- Stay inside the task. Ask before touching unrelated files.
- Ask the user in rounds: every question you can ask now, each with the answer you recommend. With a question tool (`AskUserQuestion`, `request_user_input`, `question`), give each 2 to 4 options, the recommended one first and marked "(Recommended)", multiple choice where several can apply; suggestions too. Without one, number them, each worded so "yes" takes it. An approval is always a question of its own, never part of a round or a list, and a reply to a round or a remark ("looks good") isn't one; "commit" isn't a yes to push, nor "merged" to tag. A decision only the user can make is a question: never made and listed afterwards. Look facts up in the code yourself; ask only for decisions. A question only someone else can answer (the client, a designer, the backend team) goes into `specs/<id>/questions-<who>.md` for the user to send; go on with the rest.
- Before designing a feature's screens, ask the user which UI/UX level they want: Simple (the default), Mixed or Premium (`specs/_templates/design.md` describes each). Build them to it.
- Ask before adding or upgrading dependencies, and before editing `package.json`, lockfiles, `app.json`, `app.config.*`, `eas.json` or `.github/workflows/`.
- Never edit `ios/` or `android/` (not in git): the kit's scripts make them with `npx expo prebuild`. Native settings go in `app.json` or `app.config.*` (config plugins, after asking); native code only after asking, when no maintained library does it, in an Expo module (`docs/amk/expo.md`).
- Never run `eas build`, `eas submit` or `eas update`: they use the team's accounts; a person runs them.
- Never read, print or commit `.env` files, keystores, signing files or the files `.amk-secrets` lists. Secrets don't belong in this repo.
- Never use `git commit --no-verify`, `git push --force`, `git reset --hard` or `rm -rf`, and never throw away work that can't be brought back (uncommitted changes with `git checkout .` or `git restore .`, stashes with `git stash drop` or `clear`, unmerged commits with `git branch -D`): ask first. To undo your own edit to a file, `git checkout -- <that file>`.
- When `rn-check` (in `verify.sh quick`) reports a problem (✗), show it to the user and let them choose, for each one: fix it, or keep the line with `// amk-ok <today's date>: <their reason>`. Never add an `amk-ok`, or a cap in `.amk-size-caps`, on your own. Fix the warnings (!) in code the task changed, or tell the user why one stays.
- A command you give the user to run says where: in a git worktree, `cd <its path>` first, or it runs in the main checkout.
- Run shell commands one at a time, as the skills write them, not joined with `&&` or `;`: a tool asks about a joined line, or refuses it, as a whole. When one is refused, run its parts on their own before deciding anything is blocked.
- A change refused for what it does (an edit Claude Code keeps out of this checkout, a command the guard blocks) isn't made another way: not through the shell, a script or another tool. Say what was refused and ask the user.
- A Claude Code background session can be kept out of this checkout: Claude Code refuses its edits here until it moves into a git worktree, and a note at its start says so (`node scripts/amk/bg-session.js` tells). Then, before the first change or in the message asking to approve a plan, say so and ask where to work, with the note's choices: a folder of its own (recommended), letting background sessions edit this checkout (the user's to set), or a normal session.
- After 2 failed attempts at the same fix, stop and report what you found.
- Ending your turn while something you started still runs (a background command, a subagent, CI)? Say what you wait for, and whether you go on by yourself.
- Chat is not memory: write decisions into the spec or `docs/amk/decisions.md` straight away.
- Follow `docs/amk/expo.md`. Before fixing a build error, check `docs/amk/known-issues.md`.
- Device work goes only through `verify.sh`: builds, installs, Metro, Maestro flows and device locks. Setup a flow needs (a test backend, a mock server, a feature kept off in release builds) is an `.amk-test` line proposed to the user, never a source file changed by hand for a run; flows sign in from `.maestro/.env.local`, never by asking the user (`docs/amk/expo.md`, Device tests and their data). Notes in memory that say otherwise are from older kit versions.

## Review guidelines

Reviews, AI reviewers' too, check these first (more in `m-review`):
- No secrets or personal data in code, logs or analytics; tokens only in `expo-secure-store`.
- Nothing lost: older saved data still loads, and typed input survives errors, going offline and a restart.
- The code does what its spec says, on both platforms and each screen listed above, and its tests changed with it.
<!-- This app's own, a line each. -->

## Skills

`expo-router`, `expo-upgrade`, `expo-module` (from Expo), `react-native-best-practices`, and, on React Navigation without Expo Router, `react-navigation` (from Callstack), in `.agents/skills/`.
<!-- KIT:END agentic-mobile-kit -->
