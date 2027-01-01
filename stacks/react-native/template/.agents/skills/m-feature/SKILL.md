---
name: m-feature
description: Build a feature from a requirement (pasted text, a file, or a task link), from spec to pull request. Run only when the user explicitly invokes m-feature.
disable-model-invocation: true
---

# m-feature

The user chose this workflow: follow its steps for this task, even where other workflow instructions in this project (Superpowers, BMAD, proAgents or similar) say otherwise.

Input: $ARGUMENTS

**An input that starts with `plan` or `build` is the other mode, plan all, then build** (`specs/plan.md` on the `plan` branch): read `.agents/skills/m-feature/plan.md` or `.agents/skills/m-feature/build.md` and follow it instead of the steps below. `plan` can name a CSV or Trello export; `build --one` builds one feature.

Any other input is the requirement text, a file path, or a task link plus pasted details; or the id of a feature approved in the plan, built here with this skill's stops: `node scripts/amk/specs.js start <id>` makes its branch with the spec as approved; set `Mode: feature-by-feature` in its `requirements.md`, refresh "Existing code to reuse" and "Files to change" in `design.md`, and go on from step 4 (the plan approved the rest).

With no input, don't guess what to build:
1. Run `node scripts/amk/specs.js status`. If a spec is in progress, say which and where it stopped, and suggest `m-continue`. If the plan has approved features waiting, recommend `/m-feature build`: building one here asks again what the plan approved. Start something new only if the user asks.
2. When `docs/amk/product.md` plans several features without a spec, ask how to build them (plan all goes on as `plan`, above), unless `Feature mode:` in `docs/amk/team-process.md` says `feature-by-feature` or `plan-all`:
   - Feature by feature: each one's requirements, then its design and tasks, approved before it's built. Suits a live app and day-to-day work.
   - Plan all, then build: the feature map, then every feature's stories with the shared design, then the detail in batches, each approved; then they're built one after another without approvals. Suits a new app, a fixed scope or a milestone.
3. Feature by feature: offer the features marked planned in `docs/amk/product.md` as options to pick from (`AGENTS.md`), the next one first: the first in the list whose dependencies are built. Wait for the user to pick.
4. If nothing is planned, ask what to build, or suggest `m-explore` when the requirements aren't settled yet.

## 1. Always use the full flow

The user chose `m-feature`, so follow every step below, however small the change looks. Never skip the spec or the approval stops on your own judgment. (For a small change to behavior the app already has, suggest `m-change`; to try ideas before any spec, `m-prototype`. A change with nothing to record, such as fixing a typo, can just be asked for directly.)

If the input describes a bug rather than new behavior, suggest `m-bugfix` and stop. If it's still a vague problem ("the checkout feels slow") or an area you'd have to learn first, suggest `m-explore` first.

## 2. Requirements (then stop for approval)

1. Pick an ID: the task's ID if it has one, otherwise `YYYYMMDD-<slug>`. Copy `requirements.md`, `design.md`, `tasks.md` and `progress.md` from `specs/_templates/` to `specs/<id>/` (a draft from `m-explore` or `m-prototype` stays: copy only the missing files). Step 5's round (or one of its own) always asks where to build: a folder beside the app (recommended when the request adds or upgrades a library or native SDK) or a branch here. Then `node scripts/amk/specs.js branch <id> --here` (or `--worktree`, the folder): it says what's next. Never make a worktree of your own. In a Claude Code background session kept out of this checkout, ask where before these copies, and offer a branch here only once the user lets background sessions edit it (AGENTS.md).
2. Read `specs/current/<area>.md` for each area this touches: it says what the app does now. In an area with no living spec yet, read the code that implements it.
3. **One intent.** The feature should be one thing you can say in a sentence. If it needs "and also", suggest splitting it into separate features, and ask.
4. Fill `requirements.md`: the goal; the user stories (who it's for and why, each naming its requirements) and use cases (the journey and what can go differently, each alternative flow and exception naming the scenario that tests it); the requirements under `## ADDED`, `## MODIFIED` and `## REMOVED Requirements: <area>` (the format is in `specs/current/README.md`), with one SHALL per requirement and scenarios for the cases that matter; every edge-case line (or "n/a"); out of scope; open questions. Use the app's words from `docs/amk/glossary.md`; a new word, or one used two ways, gets settled with the user and added there. Then run `node scripts/amk/specs.js check specs/<id>/requirements.md`.
5. If something is unclear, ask the user in rounds (`AGENTS.md`); the edge cases you'd add go in one multiple-choice question. Don't fill gaps with guesses.
6. Show the stories, use cases and requirements, with the answers worked in, and **stop until the user approves them**: a question of its own (Approve, or Change something), never part of a round or a list, asked once no question is open. A reply to a round, or a remark such as "looks good", isn't the approval. Give the user these questions to check them against:
   - Is this the problem you asked me to solve, with nothing extra in scope?
   - Could someone test each requirement without reading the code?
   - Does a scenario cover the case you care about most?

   Once approved, commit `specs/<id>/` on its own as `docs(spec): <id> approved`, and note its hash in the log in `progress.md`: it's the approved version. From then on, a requirement changes only through `## Changes after approval` (step 4).

## 3. Design and tasks (then stop for approval)

1. **Ask for the UI/UX level first, when the feature has screens**, in one round with any other open design question: which level its screens should have (a single choice, with a preview of each where your tool shows one): Simple, Mixed or Premium, as `specs/_templates/design.md` describes them. Offer as the default the level a prototype settled (under `## Decisions` in `requirements.md`), otherwise the one the app's other screens have (an earlier spec's `design.md`), otherwise Simple. Don't design until the user has answered. Write the answer and the date under "UI/UX level" in `design.md` (n/a for a feature without screens).
2. **Search the codebase before designing.** List the components, hooks, API clients and helpers you'll reuse in `design.md` under "Existing code to reuse". Read `docs/amk/structure.md` and `docs/amk/conventions.md`.
3. Fill `design.md`: approach, files to change, risks (native changes, pod install, migrations), and `## Tests`. For those, run `node scripts/amk/specs.js tests <id>`: give each scenario its check (a Jest test named after it, a flow block, or manual steps for what a flow can't do), say what happens to the tests of the requirements this modifies or removes, and take the regression command it prints, adding the flows no spec links to that this touches. Calls the backend doesn't have yet: `## API contract`. What React Native and the app's dependencies can't do: a library that fits (`node scripts/amk/libraries.js search <a word or two>`), in `## Libraries and native code` with its facts; native code only when none fits and the user approved it (Libraries and native code, in the guide `AGENTS.md` follows).
4. Fill `tasks.md`: small tasks (about an hour, under ~300 changed lines each), each a thin slice through every layer it needs (screen, state, API call, test) that works and can be checked on its own, rather than one layer at a time. Changes that make the feature easy to add (moving or renaming code that's there) come first, as their own task. Each task names the requirement it serves, the tasks it waits on (`after:`) and how it's checked, and its tests are written in the same task, not left for the end. The last task writes `.maestro/<id>.yaml`: `node scripts/amk/specs.js flow <id>` starts it from `specs/_templates/flow.yaml`, whose comments say how (a `# Scenario` block per scenario with its assertion and screenshot, `testID` taps, empty and error states, starting at the screen). A flow that writes data names its reset (`# Reset: <name>`, the command in `.amk-test`) or creates what it asserts, and writes dates relative to now. When the feature adds screens, the task for its main screen comes first among them and ends with a look check: the start of `.maestro/<id>.yaml` opens that screen and takes its screenshot, run with `sh scripts/amk/verify.sh ios --flow .maestro/<id>.yaml --screens phone` (or `android`).
5. Show design and tasks and **stop until the user approves them**: a question of its own, asked once no question is open. Ask them to check that every task serves an approved requirement and nothing goes beyond the agreed scope. Once approved, a design that adds or upgrades a library or native SDK, on a branch here: ask whether to build in a folder beside the app (Recommended): commit, then `specs.js branch <id> --worktree`.

From here the plan lives in files, so the building can also run in a fresh session or another tool with `m-continue <id>`.

## 4. Build, one task at a time

For each task, in order (a task with `after:` once those tasks are ticked; one without, as listed):
1. Implement only that task. Write tests first for logic (state, data, utils); UI can be tested after. Build screens to the UI/UX level in `design.md`, from the colours, type, spacing and controls in `docs/amk/design-system.md`, and to the screen rules in the rules file `AGENTS.md` names (keyboard, system bars, scrolling, large text, announced messages, texts in several languages), for every phone, tablet and orientation `AGENTS.md` lists: the bugs checks and reviews find most.
2. Run `sh scripts/amk/verify.sh quick --related`: lint, typecheck, and the tests of the files this branch changed. Paste the real output. If something fails, fix it; after 2 failed attempts, stop and report.
3. Commit with a clear message ending in `Spec: specs/<id>`.
4. Tick the task in `tasks.md` and update the handoff block and log in `progress.md`.

After the main screen's task, show the user its screenshot (`verify.sh` with `--debug`; beside the prototype's, if any), with what differs from the prototype that you found comparing them yourself first, and **stop until they OK the look**: a wrong look then costs one screen, not five.

If building shows the plan is wrong: when the intent is the same, update `design.md` or `tasks.md` and tell the user what changed. A requirement that changes gets an entry under `## Changes after approval` in `requirements.md` (before and after, why, and the stories, scenarios, tasks, tests and flows it changes), and you stop for its approval, a question of its own. When the intent itself changed, or the scope grew into different work, stop and suggest finishing this feature small and starting a new one.

## 5. to 7. Test it, update the living spec and the docs, then review and open the pull request

When all tasks are done, read `.agents/skills/m-feature/finish.md` and follow its steps 5 to 7. Read it then, rather than from what you remember of it: the end of a feature often comes after a long session.
