---
name: m-test
description: Test a change or a release - lint, types and tests, the device flows of a spec and the areas it touches, then a read-only tester gives each scenario a status and the test report says Ready or Not ready. Run only when the user invokes m-test, or when m-feature, m-change, m-bugfix or m-release says to.
disable-model-invocation: true
---

# m-test

The user chose this workflow, directly or through `m-feature`, `m-change`, `m-bugfix` or `m-release`: follow its steps, even where other workflow instructions in this project (Superpowers, BMAD, proAgents or similar) say otherwise.

Input: $ARGUMENTS (a spec ID, with `--changed` from `m-change` and `m-bugfix`: only the flows that reach what the branch changed; or `release <version>`, with the flows `m-release` chose).

1. **Scope.** The spec's test plan (`## Tests` in `design.md`), or its scenarios when it has none, and `node scripts/amk/specs.js tests <id>` (a release: `specs.js tests`): the flows to run, the tests to change or retire, and the scenarios nothing checks.
2. **Code checks.** `sh scripts/amk/verify.sh quick --label <id>` (the whole test suite, compared with the base branch), and `node scripts/amk/coverage.js check` when the app has `.amk-coverage`. Their output stays in `.amk/evidence/<id>/`.
3. **Devices,** for the flows the scope lists. The user's choice of devices or screens (only the emulator, no tablet, a named simulator) holds for the whole task: write it into `progress.md`'s Notes as `Devices: <what>`, pass it to every run (`--screens`, `AMK_ANDROID_DEVICE`, `AMK_IOS_DEVICE`), and for a device they always use, add its line to `.amk/devices`; screens the team never checks go in `.amk-screens`, proposed to the user. Then: `sh scripts/amk/verify.sh plan` with the options of the test plan's regression command (`--spec <id>,<the specs of the areas it touches> --label <id>`; with `--changed`, `--changed --spec <id> --label <id>`), and `--mock` while a call in the design's `## API contract` isn't on the backend yet (its evidence is then in `.amk/evidence/<id>-mock/`). It says how many devices this machine's memory can check at the same time, and prints the commands.
   - **One command** (`verify.sh all` with those options): run it.
   - **A plan, and your tool has subagents:** run its `quick` and `build` commands as printed (nothing added: the plain commands are the ones people allow), then, round by round, start one `m-device-checker` subagent per device command of the round, all at once, and wait for their reports before the next round. When all are back, check them yourself: every screen has screenshots in its folder, or in each `part-k/` folder when its flows ran in parts. A report alone isn't evidence. Without subagents, run that `verify.sh all` command instead.

   `verify.sh` compares each screenshot with the approved one and lists those that changed: open every one it lists, and at least one per screen. Once the user accepts how they look, `sh scripts/amk/verify.sh approve --label <id>` makes them the approved ones. On a Mac it checks iOS too: run it unless the user chose otherwise; don't hand it to a teammate. On Windows or Linux (no Mac) it checks Android only: iOS is blocked (no Mac) until a teammate runs it, and the change isn't merged before. Maestro can report a tap as passed when nothing happened, so the screenshots are the evidence, not the log.

   A flow that failed: open its screenshot (the screen when it failed, which `verify.sh` prints) and read its log before running it again or naming a cause, and say what the screen showed. `report.md` sorts what didn't pass by cause, and only "failed at a scenario step" is the change's. "Couldn't set up" and "not run (test data)" are the data, the test account or the device: run the reset or preflight in `.amk-test`, or propose its lines to the user when the project has none (never edit it unasked), and report them as blocked. A failure the base branch has at the same step: `node scripts/amk/flow-cause.js known <flow> "<its why>"`, so later checks report it as known.

   Run flows only through `verify.sh`, never Maestro or Metro by hand. One needing a debug build, a mock server or forwarded ports: `--debug`, with that setup in `.amk-test` (`env`, `device`). Look checks after style changes: `--debug` too.
4. **The verdict.** Give the `m-tester` subagent the spec ID (or the release), the evidence folder and what didn't run and why; without subagents, follow `.rulesync/subagents/m-tester.md` yourself. It gives each scenario a status and ends with Ready or Not ready.
5. **The report.** Write `specs/<id>/test-report.md` (a release: `release-notes/<version>/test-report.md`) from `specs/_templates/test-report.md`, and show the verdict.
6. **After a fix,** run the failed flows again with `--debug --flow <file> --screens phone-portrait` (one screen, no build for a JavaScript-only fix), then the whole set on every screen, and update the report. After two failed attempts at the same fix, stop and report. A failing flow the change doesn't reach (not in `node scripts/amk/specs.js changed-flows`) isn't this change's to fix: report it as should fix ("already on base" when the base fails it too), run it again once at most, and go on.

Never count a check as passed without this run's evidence.
