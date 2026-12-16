#!/bin/sh
# The checks before a push of the kit: the ones that, run only after pushes, found most of its bugs once they were on
# main or in a release (Windows CI failures, syncs that broke real apps, worktrees, an app's own npm test).
#   sh scripts/prepush.sh             the tests, the tests as on Windows, and replays on copies of the apps
#   sh scripts/prepush.sh --release   and new bare and Expo apps made with init --new (slow); a push with a version tag
#   sh scripts/prepush.sh --install   makes git run it before each push of this repo
# What runs is what's committed (HEAD), not the working tree.
# 1. The tests, and the guard's.
# 2. The tests as on Windows: Git for Windows' line endings (core.autocrlf), and lib/init.js's Windows branches.
# 3. Replays, on copies of the apps in .replay-apps (a path a line, kept out of git: they're the developer's own, and
#    are only read): each synced from the kit version it has to this one; a second sync must change nothing; the kit's
#    scripts must parse; its stale-kit notice stays quiet; a git worktree of it, as Claude Code makes them, starts quiet
#    and syncs with work in progress; and the app's npm test passes after the sync if it passed before.
# 4. With --release: init --new bare and --new expo; AGENTS.md within doctor's limit, verify.sh quick passes, and
#    release-check finds nothing, in each.
# A check that fails stops the push. git push --no-verify skips them, for a push you've checked some other way.
set -u
kit=$(cd "$(dirname "$0")/.." && pwd)
cd "$kit" || exit 1

if [ "${1:-}" = --install ]; then
  hook=$(git rev-parse --git-path hooks/pre-push)
  cat > "$hook" <<'EOF'
#!/bin/sh
# agentic-mobile-kit: the checks before a push (scripts/prepush.sh); a version tag in the push adds --release
release=
while read -r _ _ ref _; do case "$ref" in refs/tags/v*) release=--release ;; esac; done
exec sh "$(git rev-parse --show-toplevel)/scripts/prepush.sh" $release < /dev/null
EOF
  chmod +x "$hook"
  echo "git runs scripts/prepush.sh before each push of this repo now ($hook)."
  exit 0
fi
release=0
[ "${1:-}" = --release ] && release=1

head=$(git rev-parse HEAD)
ok_mark=$(git rev-parse --git-path amk-prepush-ok)
release_mark=$(git rev-parse --git-path amk-prepush-release-ok)
failed_mark=$(git rev-parse --git-path amk-prepush-failed)
# a commit checked already (main's push, then release.sh's run and its push of the tag) gets only what it hasn't had;
# release.sh's own commit, which only sets the version, counts as the one before it
parent=$(git rev-parse -q --verify HEAD^ 2> /dev/null)
same() { m=$(cat "$1" 2> /dev/null) || return 1; [ "$m" = "$head" ] || { [ "$m" = "$parent" ] && [ "$(git diff --name-only HEAD^ HEAD)" = package.json ]; }; }
checked=0; same "$ok_mark" && checked=1
[ "$release" = 1 ] && same "$release_mark" && release=0
if [ "$checked" = 1 ] && [ "$release" = 0 ]; then echo "prepush: $(git rev-parse --short HEAD) was checked already."; exit 0; fi
[ -n "$(git status --porcelain)" ] && echo "prepush: checking what's committed ($(git rev-parse --short HEAD)); your uncommitted changes aren't in this push or these checks."
# the last failed run's logs, kept for reading until now
old=$(cat "$failed_mark" 2> /dev/null) && case "$old" in */amk-prepush.*) rm -rf "${old:?}" ;; esac
rm -f "$failed_mark"

work=$(mktemp -d "${TMPDIR:-/tmp}/amk-prepush.XXXXXX") || exit 1
trap 'rm -rf "${work:?}"' EXIT INT TERM
mkdir "$work/kit" "$work/next"
git archive HEAD | tar -x -C "$work/kit"
git archive HEAD | tar -x -C "$work/next"
# the next version, so a sync to it is an update (with this version it would say "already")
node -e 'const f=process.argv[1]+"/package.json";const p=require(f);const v=p.version.split(".");v[2]=Number(v[2])+1;p.version=v.join(".");require("fs").writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$work/next"
next=$(node -p 'require(process.argv[1]+"/package.json").version' "$work/next")
grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$kit/.replay-apps" > "$work/apps" 2> /dev/null || : > "$work/apps"

failed=""
fail() { failed="$failed\n  - $1"; }
step() { printf '\nprepush: %s\n' "$1"; }
sync_to_next() { node "$work/next/bin/cli.js" sync < /dev/null 2>&1; }
stale_kit() { node -e 'process.stdout.write(require("./scripts/amk/stale-kit.js")(process.cwd()))'; }
commit() { git add -A && git -c user.name=amk -c user.email=amk@example.invalid -c core.hooksPath=/dev/null commit -qm "$1"; }

# 3. a replay on a copy of an app
replay() {
  app=$1; d=$2
  mkdir -p "$d"
  # the app as a clone has it, with the work in progress, and the kit's files it keeps out of git (no secrets: only
  # the kit's folders, without a developer's local settings)
  git -C "$app" ls-files -co --exclude-standard -z -- . ':!:.claude/worktrees' | rsync -a --from0 --files-from=- "$app/" "$d/"
  git -C "$app" ls-files -o -i --exclude-standard -- .rulesync rulesync.jsonc .githooks .claude .codex .agents .amk/kit-version \
    | grep -v -e '^\.claude/worktrees/' -e 'settings\.local\.json$' | rsync -a --files-from=- "$app/" "$d/"
  cd "$d" && git init -q && commit app || return 1
  # its dependencies, as a copy-on-write clone where the disk can do it (the app's own stay untouched)
  if [ -d "$app/node_modules" ]; then cp -cR "$app/node_modules" node_modules 2> /dev/null || cp -R "$app/node_modules" node_modules; fi
  was=$(grep -o 'KIT:START agentic-mobile-kit [0-9.]*' AGENTS.md | awk '{print $3}')
  echo "== from kit $was to $next"
  npm test > "$d.test-before.log" 2>&1; before=$?
  git checkout -q -- . && git clean -fdq
  out=$(sync_to_next) || { echo "$out"; echo "FAIL sync from $was"; return 1; }
  echo "$out"
  case "$out" in *'could not generate'*) echo "FAIL the tool configs weren't generated"; return 1 ;; esac
  commit sync
  out=$(sync_to_next) || { echo "$out"; echo "FAIL a second sync"; return 1; }
  [ -z "$(git status --porcelain)" ] || { git status --porcelain; echo "FAIL a second sync changed files"; return 1; }
  for f in scripts/amk/*.js; do node --check "$f" || { echo "FAIL $f doesn't parse"; return 1; }; done
  for f in scripts/amk/*.sh .githooks/*; do if [ -f "$f" ]; then sh -n "$f" || { echo "FAIL $f doesn't parse"; return 1; }; fi; done
  s=$(stale_kit); [ -z "$s" ] || { echo "$s"; echo "FAIL the stale-kit notice after a sync"; return 1; }
  # a worktree, as Claude Code makes them: quiet when it starts, and a sync there with work in progress
  git worktree add -q -b amk-replay .claude/worktrees/amk-replay || return 1
  (
    cd .claude/worktrees/amk-replay || exit 1
    s=$(stale_kit); [ -z "$s" ] || { echo "$s"; echo "FAIL the stale-kit notice in a new worktree"; exit 1; }
    echo 'work in progress' > amk-replay-note.txt
    out=$(sync_to_next) || { echo "$out"; echo "FAIL sync in a worktree with work in progress"; exit 1; }
  ) || return 1
  git worktree remove --force .claude/worktrees/amk-replay
  # the app's own tests, with their pretest (such as an ESLint over every file): no test file fails that didn't before
  npm test > "$d.test-after.log" 2>&1; after=$?
  [ "$after" = 0 ] && { echo "ok (npm test passes$([ "$before" = 0 ] || echo ', and failed before the sync'))"; return 0; }
  if ! grep -q '^Test Suites:' "$d.test-after.log"; then
    grep -q '^Test Suites:' "$d.test-before.log" && { tail -n 30 "$d.test-after.log"; echo "FAIL npm test no longer gets to its tests (its pretest?)"; return 1; }
    echo "ok (npm test stops before its tests, as before the sync)"; return 0
  fi
  fails() { grep -E '^FAIL ' "$1" | awk '{print $2}' | sort -u; }
  fails "$d.test-before.log" > "$d.fails-before"
  new=$(fails "$d.test-after.log" | comm -13 "$d.fails-before" -)
  [ -z "$new" ] && { echo "ok (the same test files fail as before the sync: $(wc -l < "$d.fails-before" | tr -d ' '))"; return 0; }
  # shellcheck disable=SC2086
  node_modules/.bin/jest --runInBand $new > "$d.test-again.log" 2>&1 && { echo "ok (newly failing test files passed when run again on their own: $(echo $new))"; return 0; }
  tail -n 40 "$d.test-again.log"; echo "FAIL test files that passed before the sync fail after it: $(fails "$d.test-again.log" | tr '\n' ' ')"; return 1
}

# 4. a new app, for a release
newapp() {
  kind=$1; d=$2
  mkdir -p "$d" && cd "$d" || return 1
  node "$work/next/bin/cli.js" init --new "$kind" < /dev/null || { echo "FAIL init --new $kind"; return 1; }
  size=$(wc -c < AGENTS.md | tr -d ' ')
  [ "$size" -le 12288 ] || { echo "FAIL AGENTS.md is $size bytes, over doctor's 12288"; return 1; }
  sh scripts/amk/verify.sh quick || { echo "FAIL verify.sh quick"; return 1; }
  rc=$(node scripts/amk/release-check.js); echo "$rc"
  case "$rc" in *'0 problem(s), 0 warning(s).'*) ;; *) echo "FAIL release-check found something in a new app"; return 1 ;; esac
  echo "ok (AGENTS.md $size bytes)"
}

# everything at once, each with its log and its exit status
if [ "$checked" = 0 ]; then
  # Git for Windows' line endings, and the .gitattributes lines init gives every app, so its scripts keep LF ones
  printf '.githooks/* text eol=lf\n*.sh text eol=lf\n' > "$work/gitattributes-windows"
  printf '[include]\n\tpath = %s/.gitconfig\n[core]\n\tautocrlf = true\n\tsafecrlf = false\n\tattributesFile = %s\n' "$HOME" "$work/gitattributes-windows" > "$work/gitconfig-windows"
  cat > "$work/windows.js" <<EOF
// lib/init.js loaded as on Windows (its WIN branches); the rest of Node as on this system
require('os'); require('path'); require('fs'); require('child_process');
const real = process.platform;
Object.defineProperty(process, 'platform', { value: 'win32' });
require('$work/kit/lib/init.js');
Object.defineProperty(process, 'platform', { value: real });
EOF
  step "the tests, and the tests as on Windows"
  { (cd "$work/kit" && node --test tests/*.test.js && sh tests/guard.test.sh) > "$work/tests.log" 2>&1; echo $? > "$work/tests.status"; } &
  { (cd "$work/kit" && GIT_CONFIG_GLOBAL="$work/gitconfig-windows" node --require "$work/windows.js" --test tests/*.test.js) > "$work/windows.log" 2>&1; echo $? > "$work/windows.status"; } &
  if [ -s "$work/apps" ]; then
    step "replays on $(wc -l < "$work/apps" | tr -d ' ') app copies"
    n=0
    while IFS= read -r app; do
      n=$((n + 1))
      if [ -f "$app/AGENTS.md" ]; then (replay "$app" "$work/replay-$n"; echo $? > "$work/replay-$n.status") > "$work/replay-$n.log" 2>&1 &
      else fail "replay: $app has no AGENTS.md"; fi
    done < "$work/apps"
  else
    step "no replays: list the apps to replay on in .replay-apps (a path a line; kept out of git)"
  fi
fi
if [ "$release" = 1 ]; then
  step "new bare and Expo apps (several minutes: the templates, dependencies and pods)"
  for kind in bare expo; do (newapp "$kind" "$work/new-$kind"; echo $? > "$work/new-$kind.status") > "$work/new-$kind.log" 2>&1 & done
fi
step "waiting for them (the logs are in $work)"
wait

result() { # <name> <log> <status file>: its last line when it passed, else the lines that say why
  [ -f "$3" ] || return 0
  if [ "$(cat "$3")" = 0 ]; then echo "  ok   $1: $(grep -E '^ℹ (pass|fail)' "$2" | tr '\n' ' ')$(grep -E '^ok \(' "$2" | tail -n 1)"
  else echo "  FAIL $1:"; grep -E '^✖|AssertionError|^FAIL|^not ok' "$2" | head -n 15 | sed 's/^/         /'; fail "$1 ($2)"; fi
}
echo
result "the tests" "$work/tests.log" "$work/tests.status"
result "the tests as on Windows" "$work/windows.log" "$work/windows.status"
n=0
while IFS= read -r app; do n=$((n + 1)); result "replay on $(basename "$app")" "$work/replay-$n.log" "$work/replay-$n.status"; done < "$work/apps"
for kind in bare expo; do result "a new $kind app" "$work/new-$kind.log" "$work/new-$kind.status"; done

if [ -n "$failed" ]; then
  trap - EXIT INT TERM
  echo "$work" > "$failed_mark"
  printf '\nprepush: not pushed. Failed:%b\nThe logs stay in %s until the next run.\n' "$failed" "$work"
  exit 1
fi
echo "$head" > "$ok_mark"
[ -f "$work/new-bare.status" ] && echo "$head" > "$release_mark"
printf '\nprepush: all passed.\n'
