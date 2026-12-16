# Working on the kit

- `npm test` runs the tests. Before a push, `sh scripts/prepush.sh` runs what pushes used to find only afterwards:
  - the tests, and the tests as on Windows (Git for Windows' line endings, and `lib/init.js`'s Windows branches);
  - replays of the commit on copies of real apps: a sync from the kit version each has, a second sync that changes
    nothing, a Claude Code worktree, and the app's own `npm test`.
- `sh scripts/prepush.sh --install` makes git run it before every push of this repo. List the apps to replay on in
  `.replay-apps`, a path a line; git ignores that file, and the apps are only read (each is copied).
- `scripts/release.sh` runs it with `--release` before tagging: it also makes new bare and Expo apps with
  `init --new` and checks them.
- `node tests/evals/run.js` runs the eval suite (live agent sessions; see `tests/evals/`).

## Changing a skill or AGENTS.md

The limits come from what the AI tools allow (`docs/research/platform-limits.md`), with room to grow, so:
- **Add a rule; don't reword or cut one that works to make room.** A rule that changes wording can stop working.
- **A skill at its ceiling** (4,000 tokens a file, which `npm test` checks) **gets a page of its own** for a step, word
  for word, read when the step comes (as `m-feature/finish.md`), never a trim. Each page has the same ceiling and is
  pointed to from the skill's own `SKILL.md` (one level deep: never from another page); a full page splits by step.
- **AGENTS.md** holds only what every task needs, under 12 KB and 200 lines (`doctor`); the rest goes in `docs/amk/`.
- **The rules snapshot** (`tests/evals/skill-rules.json`): a change that drops or adds a command, a step title or a file
  reference fails `npm test`, dropped ones first. If it's meant, `node tests/evals/run.js --rules --update`, and commit
  the snapshot with the change, so the review sees what went.
- **Run the eval cases of the skills you changed** (`node tests/evals/run.js --list`, then `--case <names>`).
