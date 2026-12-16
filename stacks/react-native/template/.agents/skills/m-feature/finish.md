# m-feature finish: test it, update the living spec, then the review and pull request

The end of a feature, once all its tasks are built: m-feature's steps 5 to 7, read when the feature gets there.

## 5. Test it

When all tasks are done, follow `.agents/skills/m-test/SKILL.md` for `<id>`: the code checks, the device flows of the feature and of the areas it touches, and the test report, where each scenario gets a status. Fix what fails and run it again until the report says Ready (two failed attempts at the same fix: stop and report). Where the code and the spec disagree, fix whichever is wrong, asking first if it's the spec: the spec must describe what ships.

Then **the design review**: give the screenshots `verify.sh` listed as changed (all of them, the first time) to the `m-design-reviewer` subagent, with `docs/amk/design-system.md`, the UI/UX level in `design.md` and any prototype screenshots (`.amk/evidence/<id>-prototype/`) (without subagents, check the same yourself). Fix what it finds, or tell the user why one stays. Once the user accepts the look, `sh scripts/amk/verify.sh approve --label <id>` makes these screenshots the approved ones.

## 6. Update the living spec and the docs

Run `node scripts/amk/specs.js merge <id>`. It applies the ADDED, MODIFIED and REMOVED requirements to `specs/current/` and notes the source of each. When it refuses, fix `requirements.md` and run it again. Commit `specs/current/` with the feature, so reviewers see the behavior change.

Then update the `docs/amk/` files the feature made untrue: a new key journey in `product.md` or, for a planned feature there, its rules replaced by one line without the planned mark, a new library or service in `tech.md`, a new folder or shared component in `structure.md`, a new pattern in `conventions.md`. Commit them with the feature too.

Ask whether the client's release note should include this feature (optional); if so, follow `node scripts/amk/client-note.js`.

## 7. Review and pull request

1. Run `m-review` (or the `m-reviewer` subagent, if your tool has subagents). Fix real problems only; skip style nits. Log its verdict in `progress.md`: `- <date>: review (m-reviewer): <its verdict>`.
2. Ask the user before pushing. Then push the feature branch (never `main`) and open a PR against the branch it started from (`progress.md`'s start line); once that one merges, `node scripts/amk/pr.js forward` moves it to main. Start the description with the requirements this adds, changes and removes. Then add the evidence: lint, typecheck and test output, and the screenshot for each scenario. Then the risk: whether it can be undone once a store build ships (native changes, data saved in a new format, and API changes that installed versions still rely on can't be; JavaScript can be fixed in the next release), and what else it could break. Use `.github/pull_request_template.md` if the repo has one.

Never claim a check passed without running it in this session.
