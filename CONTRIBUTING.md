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
