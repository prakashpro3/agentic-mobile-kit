#!/bin/sh
# Checks scripts/amk/guard.js against payload shapes from Claude Code, Codex and Antigravity.
# Run from the repo root: sh tests/guard.test.sh
cd "$(dirname "$0")/../stacks/react-native/template" || exit 1
# run inside a Claude Code session or not, the same results: Claude Code gets an approval prompt for some (below)
unset CLAUDECODE AMK_AUTOPILOT CLAUDE_JOB_DIR
fails=0
t() {
  printf '%s' "$2" | node scripts/amk/guard.js > /dev/null 2>&1; r=$?
  if [ "$r" = "$1" ]; then echo "ok   $3"; else echo "FAIL $3 (exit $r, want $1)"; fails=$((fails + 1)); fi
}
t 2 '{"tool_name":"Bash","tool_input":{"command":"rm -rf build"}}' "Claude: rm -rf"
t 2 '{"tool_input":{"command":["bash","-lc","rm -r -f ./x"]}}' "Codex: rm -r -f (array)"
t 2 '{"tool_info":{"parameters":{"CommandLine":"git reset --hard"}}}' "Antigravity: git reset --hard"
t 2 '{"tool_input":{"command":"git push origin main --force"}}' "git push --force"
t 2 '{"tool_input":{"command":"git commit -m x --no-verify"}}' "--no-verify"
t 2 '{"tool_input":{"command":"cat .env"}}' "cat .env"
t 2 '{"tool_input":{"command":"grep KEY .env.production"}}' ".env.production"
t 2 '{"tool_input":{"file_path":"/repo/.env"}}' "read .env by path"
t 2 '{"tool_info":{"parameters":{"AbsolutePath":"/repo/android/app/release.keystore"}}}' "keystore path"
t 0 '{"tool_input":{"command":"cat .env.example"}}' ".env.example allowed"
t 0 '{"tool_input":{"command":"cat .maestro/.env.local.example"}}' ".env.local.example allowed"
t 0 '{"tool_input":{"file_path":"/repo/.env.sample"}}' ".env.sample allowed"
t 2 '{"tool_input":{"command":"cat .env.local"}}' ".env.local blocked"
t 0 '{"tool_input":{"command":"yarn test"}}' "yarn test allowed"
t 0 '{"tool_input":{"command":"rm build/tmp.txt"}}' "plain rm allowed"
t 0 '{"tool_input":{"file_path":"/repo/AGENTS.md","content":"Never read .env files or run rm -rf"}}' "text mentioning .env allowed"
t 0 '{"tool_input":{"command":"git push origin feature/x"}}' "normal push allowed"
# every way of writing a recursive, forced rm, and every force push
for c in 'rm -Rf dir' 'rm -fR dir' 'rm -fr dir' 'rm -r -f dir' 'rm --recursive --force dir' 'rm dir -rf' 'cd x && /bin/rm -rf y' \
  'git push --force' 'git push -f origin main' 'git push origin main --force-with-lease' 'git push origin +main'; do
  t 2 "{\"tool_input\":{\"command\":\"$c\"}}" "blocked: $c"
done
for c in 'rm -r build' 'rm -f build.log' 'git rm --cached -q file' 'rm -r build && ls -f' 'npm run lint -- --fix' 'git push origin main'; do
  t 0 "{\"tool_input\":{\"command\":\"$c\"}}" "allowed: $c"
done
# throwing away uncommitted work, stashes or unmerged commits; not one file's edit, a switch of branch or an unstage
for c in 'git checkout .' 'git checkout -- .' 'git checkout HEAD -- .' 'git checkout ./' 'git checkout :/' 'git checkout -f main' \
  'git checkout --force main' 'git restore .' 'git restore --worktree .' 'git restore -SW .' 'git restore --source=HEAD :/' \
  'git switch -f main' 'git switch --discard-changes main' 'git stash drop' 'git stash drop stash@{1}' 'git stash clear' \
  'git branch -D old' 'git branch -df old' 'git branch --delete --force old' 'git add -A && git checkout .'; do
  t 2 "{\"tool_input\":{\"command\":\"$c\"}}" "blocked: $c"
done
for c in 'git checkout main' 'git checkout -b feature/x' 'git checkout -- src/App.tsx' 'git restore src/App.tsx' \
  'git restore --staged .' 'git restore -S .' 'git switch main' 'git stash' 'git stash pop' 'git stash list' \
  'git branch -d old' 'git branch -f main origin/main' 'git branch -m old new' 'git status .' 'git checkout main && ls .'; do
  t 0 "{\"tool_input\":{\"command\":\"$c\"}}" "allowed: $c"
done
r=$(printf '%s' '{"tool_input":{"command":"git checkout ."}}' | node scripts/amk/guard.js 2>&1)
case $r in *"Ask the user first, or keep the work: git stash, or a commit"*) echo "ok   says what to do instead" ;; *) echo "FAIL discard message: $r"; fails=$((fails + 1)) ;; esac
# text that's only searched for, printed, written as a commit message or a file, or a look whether a secret file is
# there: not run, so not blocked
for c in 'grep -n \"rm -rf\" docs/notes.md' 'rg -- \"--no-verify\" docs' 'grep -n \"git checkout .\\\\|locks=\" scripts/amk/verify.sh' \
  'git commit -m \"guard: blocks rm -rf\"' 'git commit -m \"no --no-verify here\" -q' 'ls .maestro/.env.local' \
  'test -f .maestro/.env.local && echo yes' '[ -f .env ] || echo none' 'cat > notes.md <<\u0027EOF\u0027\nnever rm -rf, never --no-verify, never cat .env\nEOF'; do
  t 0 "{\"tool_input\":{\"command\":\"$c\"}}" "allowed: $c"
done
# but not when the text is run after all: handed to a shell, inside $( ), code in a heredoc, a flag in quotes, or read
for c in 'echo \"rm -rf x\" | sh' 'grep \"$(rm -rf x)\" f' 'git commit -m \"$(rm -rf x)\"' 'git commit \"--no-verify\" -m x' \
  'python3 - <<\u0027EOF\u0027\nimport os; os.system(\"rm -rf x\")\nEOF' 'bash <<\u0027EOF\u0027\nrm -rf x\nEOF' \
  'test -f .env && cat .env' 'grep -r KEY .env.local' 'echo \"git checkout .\" | bash'; do
  t 2 "{\"tool_input\":{\"command\":\"$c\"}}" "blocked: $c"
done
# git reset --hard and --no-verify, which the rules say to ask about first: Claude Code asks the developer; an
# unattended build, and the other tools, block them
cc='{"tool_name":"Bash","transcript_path":"/u/.claude/projects/p/s.jsonl","tool_input":{"command":"git reset --hard origin/main"}}'
r=$(printf '%s' "$cc" | node scripts/amk/guard.js 2>/dev/null); code=$?
case "$code $r" in *'0 '*'"permissionDecision":"ask"'*'throws away every uncommitted change'*) echo "ok   Claude Code: reset --hard asks the developer" ;; *) echo "FAIL ask: $code $r"; fails=$((fails + 1)) ;; esac
t 0 '{"transcript_path":"/u/.claude/projects/p/s.jsonl","tool_input":{"command":"git commit --no-verify -m x"}}' "Claude Code: --no-verify asks (exit 0)"
r=$(printf '%s' "$cc" | AMK_AUTOPILOT=1 node scripts/amk/guard.js 2>/dev/null); code=$?
[ "$code" = 2 ] && [ -z "$r" ] && echo "ok   unattended build: reset --hard blocked" || { echo "FAIL unattended: $code $r"; fails=$((fails + 1)); }
t 2 '{"transcript_path":"/u/.claude/projects/p/s.jsonl","tool_input":{"command":"git reset --hard && rm -rf build"}}' "Claude Code: an ask with a block is blocked"
# a stash: Claude Code asks (often the agent's own, for a moment); another tool, or an unattended build, blocks it
t 0 '{"transcript_path":"/u/.claude/projects/p/s.jsonl","tool_input":{"command":"git stash drop stash@{0}"}}' "Claude Code: stash drop asks (exit 0)"
t 2 '{"tool_input":{"command":"git stash drop"}}' "another tool: stash drop blocked"
t 2 '{"transcript_path":"/u/.claude/projects/p/s.jsonl","tool_input":{"command":"git stash drop && git checkout ."}}' "Claude Code: a stash drop with a discard is blocked"
# naming a secret file without reading it: a search's pattern, whether git ignores it, a pull request's text
for c in 'grep -rn \\"[.]jks\\" android/app/build.gradle' 'rg -e release.keystore android' 'git grep -n \\".env.local\\" -- src' \
  'git check-ignore -v .maestro/.env.local' 'git ls-files android/app/release.keystore' \
  'gh pr create --title \"Signing\" --body \"keys stay in .jks files outside git\"'; do
  t 0 "{\"tool_input\":{\"command\":\"$c\"}}" "allowed: $c"
done
# but a search that reads one, and a body taken from one, are still blocked
for c in 'grep -n password .env' 'rg KEY .env.production' 'grep -e x android/app/release.keystore' 'gh pr create --body-file .env' \
  'grep -f .env src/a.js' 'grep -rf .env src' 'rg --file=.env src'; do
  t 2 "{\"tool_input\":{\"command\":\"$c\"}}" "blocked: $c"
done
r=$(printf '%s' '{"tool_input":{"command":"git commit -m \"$(rm -rf x)\""}}' | node scripts/amk/guard.js 2>&1)
case $r in *'git commit -F <file>'*) echo "ok   says how to commit a message that runs a command" ;; *) echo "FAIL commit message hint: $r"; fails=$((fails + 1)) ;; esac
# the project's own secret files, from .amk-secrets (in a copy of a project, as the guard reads it from the project
# it's in), also when the agent has moved into a subfolder
d=$(mktemp -d) && mkdir -p "$d/scripts/amk" "$d/android" && cp scripts/amk/guard.js "$d/scripts/amk/" && printf '# tokens\nconfig/token.json\nsecrets/\n' > "$d/.amk-secrets"
s() { printf '%s' "$2" | (cd "$d/$4" && node "$d/scripts/amk/guard.js" 2>/dev/null); r=$?; if [ "$r" = "$1" ]; then echo "ok   $3"; else echo "FAIL $3 (exit $r, want $1)"; fails=$((fails + 1)); fi; }
s 2 '{"tool_input":{"command":"cat config/token.json"}}' ".amk-secrets: a listed file"
s 2 '{"tool_input":{"file_path":"/repo/secrets/play.json"}}' ".amk-secrets: a file in a listed folder"
s 0 '{"tool_input":{"command":"cat config/app.json"}}' ".amk-secrets: other files allowed"
s 2 '{"tool_input":{"command":"cat ../config/token.json"}}' ".amk-secrets: from a subfolder" android
# a look whether it's there, in a command that later runs a script, or with git -C; but not text handed to a shell
s 0 '{"tool_input":{"command":"git check-ignore config/token.json; sh scripts/amk/verify.sh quick"}}' ".amk-secrets: check-ignore, then a script"
s 0 '{"tool_input":{"command":"git -C . check-ignore config/token.json"}}' ".amk-secrets: git -C . check-ignore"
s 2 '{"tool_input":{"command":"echo cat config/token.json | sh"}}' ".amk-secrets: its name piped into a shell"
s 2 '{"tool_input":{"command":"git -C . show HEAD:config/token.json"}}' ".amk-secrets: git -C . show"
rm -r "$d"
# device work around verify.sh (no device lock, no evidence): Claude Code asks, the others block; verify.sh's own passes
for c in 'maestro --device emulator-5554 test .maestro/a.yaml' 'npx react-native start --reset-cache' 'adb -s emulator-5554 shell input tap 10 20' \
  'maestro-runner --platform ios test x.yaml' 'npx expo start'; do
  t 2 "{\"tool_input\":{\"command\":\"$c\"}}" "device work by hand: $c"
done
for c in 'sh scripts/amk/verify.sh android --flow .maestro/a.yaml --debug' 'adb devices' 'maestro --version' 'yarn test'; do
  t 0 "{\"tool_input\":{\"command\":\"$c\"}}" "allowed: $c"
done
r=$(printf '%s' '{"tool_input":{"command":"maestro test .maestro/a.yaml"}}' | CLAUDECODE=1 node scripts/amk/guard.js 2>&1)
case $r in *'"permissionDecision":"ask"'*'device work around verify.sh'*) echo "ok   Claude Code asks about a flow run by hand" ;; *) echo "FAIL ask for a hand-run flow: $r"; fails=$((fails + 1)) ;; esac
r=$(printf '%s' '{"tool_input":{"command":"cat .maestro/.env.local"}}' | node scripts/amk/guard.js 2>&1)
case $r in *'Write that file with the edit tool'*) echo "ok   a blocked secret file says how to only name it in text" ;; *) echo "FAIL secret-file hint: $r"; fails=$((fails + 1)) ;; esac
# letting background sessions edit the checkout is the user's to run, in any session
t 2 '{"tool_input":{"command":"node scripts/amk/bg-session.js allow"}}' "bg-session.js allow: the user's to run"
t 0 '{"tool_input":{"command":"node scripts/amk/bg-session.js"}}' "bg-session.js: says where this session can edit"
t 0 '{"tool_input":{"command":"echo hi > notes.txt"}}' "outside a background session, a write is the guard's business no more than before"
# a Claude Code background session kept out of the checkout it started in (issue #22): Claude Code refuses its edits
# there, and the shell doesn't make them instead. In a worktree (the kit's beside the app, Claude Code's inside it),
# outside the project, or once the user lets background sessions edit it, it does
# (in Git Bash, the Windows form of its path, C:/…, as Claude Code gives a hook there)
b=$(mktemp -d) && b=$(cd "$b" && { pwd -W 2> /dev/null || pwd -P; }) && mkdir -p "$b/main" "$b/job/tmp" "$b/home" && git -C "$b/main" init -q \
  && git -C "$b/main" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init \
  && git -C "$b/main" worktree add -q "$b/wt" -b wt && git -C "$b/main" worktree add -q "$b/main/.claude/worktrees/x" -b x
k() {
  node -e 'console.log(JSON.stringify({ tool_name: "Bash", cwd: process.argv[1], tool_input: { command: process.argv[2] } }))' "$2" "$3" \
    | CLAUDE_JOB_DIR="$b/job" CLAUDE_CONFIG_DIR="$b/home" node scripts/amk/guard.js > "$b/out" 2>&1; r=$?
  if [ "$r" = "$1" ]; then echo "ok   $4"; else echo "FAIL $4 (exit $r, want $1): $(cat "$b/out")"; fails=$((fails + 1)); fi
}
m="$b/main"
for c in 'echo hi > notes.txt' 'printf x >> src/a.js' "cat > src/a.js <<'EOF'
x
EOF" 'git switch -c change/x' 'git checkout -b fix/y' 'git -c user.name=x commit -m y' 'git stash' 'git pull' \
  "sed -i '' 's/a/b/' src/a.js" 'sed -i.bak -e s/a/b/ src/a.js' "perl -pi -e 's/a/b/' src/a.js" 'cp $CLAUDE_JOB_DIR/tmp/a.js src/a.js' \
  'mv a.js b.js' 'rm src/a.js' 'mkdir src/new' 'tee src/a.js < /dev/null' 'npx prettier --write src' 'yarn add lodash' \
  "cat > \$CLAUDE_JOB_DIR/tmp/edit.py <<'EOF'
import io
io.open('src/a.js', 'w', encoding='utf-8').write('x')
EOF
python3 \$CLAUDE_JOB_DIR/tmp/edit.py" "python3 - <<'E'
from pathlib import Path
Path('src/a.js').write_text('x')
E" "node -e \"require('fs').writeFileSync('a.js', 'x')\"" "T=\$CLAUDE_JOB_DIR/tmp; cd $m; echo x > a.js"; do
  k 2 "$m" "$c" "background, in the main checkout, blocked: $(echo "$c" | head -1)"
done
k 2 "$b/wt" "cd $m && echo x > a.js" "background: a cd into the main checkout, blocked"
k 2 "$b/wt" "git -C $m switch -c y" "background: git -C into the main checkout, blocked"
for c in 'git status' 'git diff --stat' 'git stash list' 'git log -3' 'cat src/a.js' 'echo hi > /dev/null' 'ls 2>/dev/null' \
  'echo hi > $CLAUDE_JOB_DIR/tmp/x' "cat > \"\$CLAUDE_JOB_DIR/tmp/e.py\" <<'EOF'
print(1)
EOF" "sed -i '' 's/a/b/' \$CLAUDE_JOB_DIR/tmp/e.py" 'cp src/a.js $CLAUDE_JOB_DIR/tmp/' 'node scripts/amk/specs.js status' \
  'sh scripts/amk/verify.sh quick' 'grep -rn "x > y" src' "python3 -c \"print(open('a').read())\"" 'echo x > /tmp/y' \
  "cd $b/wt; echo x > a.js" "git -C $b/wt commit -m x" 'git fetch origin'; do
  k 0 "$m" "$c" "background, in the main checkout, allowed: $(echo "$c" | head -1)"
done
k 0 "$b/wt" 'echo x > a.js' "background, in a worktree beside the app: a write allowed"
k 0 "$b/wt" 'git switch -c z' "background, in a worktree beside the app: a branch allowed"
k 0 "$m/.claude/worktrees/x" 'echo x > a.js' "background, in Claude Code's own worktree inside the checkout: a write allowed"
printf '{"bgIsolation":"none"}' > "$b/job/state.json"
k 0 "$m" 'echo x > a.js' "background, sent there from a terminal (/bg: Claude Code's state says bgIsolation none): allowed"
rm "$b/job/state.json" && mkdir -p "$m/.claude" && printf '{"worktree":{"bgIsolation":"none"}}' > "$m/.claude/settings.local.json"
k 0 "$m" 'echo x > a.js' "background, the user let background sessions edit the checkout: allowed"
rm -rf "$b"
[ "$fails" = 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
