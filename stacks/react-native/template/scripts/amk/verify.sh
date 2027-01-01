#!/bin/sh
# Checks the app the way a user would: lint, typecheck and tests, then release builds on the iOS simulator
# and Android emulator, running Maestro flows and saving screenshots as evidence. Apps that support tablets or
# landscape (scripts/amk/screens.js) are checked on each: an iPad simulator and a tablet emulator, and turned. A team
# that checks fewer (phones only) lists them in .amk-screens, and the others are never checked.
#
# Usage: sh scripts/amk/verify.sh [quick|ios|android|all|build|plan|approve] [--spec <ids>] [--flow <file>] [--label <name>]
#        sh scripts/amk/verify.sh install android|ios [device] [--no-build] [--flavor <name>] [--scheme <name>]
#                                [--flavor <name>] [--scheme <name>] [--screens <list>] [--no-build] [--related] [--mock]
#                                [--large-text] [--dark] [--cold-boot] [--failed]
#   quick           lint, typecheck, tests
#   --related       quick: only the Jest tests related to the files this branch changed, for each task while building
#                   (without it, the whole suite)
#   ios|android     release build, install, run flows, screenshots
#   all             everything (default)
#   build           the release builds only, iOS and Android at the same time, for --no-build checks after it
#   plan            how many devices this machine's memory can check at the same time, and the commands to run:
#                   one per device, in rounds when they don't all fit, the flows split into parts when there's room
#   approve         the last check's screenshots (of --spec or --label) become the approved ones, in .amk/approved/:
#                   after each device check, the screenshots that differ from them are listed, for a look
#   --spec <ids>    run .maestro/<id>*.yaml and save evidence in .amk/evidence/<id>/. Several, comma-separated, run the
#                   flows of each (a flow's name prefix works too: offline-sync runs offline-sync-1.yaml) and need --label
#   --flow <file>   run only this flow: a path in the project, or anywhere (an absolute path)
#   --tags <list>   only the flows with one of these tags in their header (tags: [smoke]), comma-separated
#   --changed       only the flows that reach what this branch changed: they use a testID a changed file sets, or
#                   are changed themselves (specs.js changed-flows); with --spec, its flows too
#   --label <n>     evidence folder name (default: the spec id, or no-spec)
#   --flavor <name> Android product flavor to check (default: the first one in build.gradle)
#   --scheme <name> iOS scheme to check (default: the one named like the workspace)
#                   another flavor or scheme than a plain run checks, --large-text or --dark keeps its evidence in
#                   <spec>-<flavor or scheme>[-large-text][-dark]/ (or --label's folder): a plain run doesn't replace it
#   --large-text    the largest text size on the simulators and emulators (iOS's largest accessibility size, Android's
#                   font scale 2), set once the device is this run's and put back at the end; a real device's is set by
#                   hand
#   --dark          dark mode on the simulators and emulators, the same way
#   --cold-boot     the emulators this run starts start without their snapshot (AMK_COLD_BOOT=1 too), when what it kept
#                   breaks checks: an app that won't install for space, a stuck dialog
#   install         the check build (a release build signed with the debug key, no crash report or source map uploads)
#                   installed on one device, to try by hand: the one named (a serial adb lists, an emulator's name, a
#                   simulator or iPhone's name or UDID), else the usual one; no flows. --no-build installs the last build
#   --debug         run the flows on a debug build that loads its JavaScript from Metro: built and installed only when its
#                   native side changed (node scripts/amk/native-hash.js), so a check after a JavaScript change takes no
#                   build; Metro is started from this folder when it isn't running, and keeps running. For checks while
#                   building and fixing: the final check is a release build. Simulators, emulators and Android phones;
#                   its evidence goes in <label>-debug/
#   --installed     run the flows on the app already installed (your debug build), with Metro running, without building
#                   or installing: simulators, emulators and Android phones. Its ID: the project's, or with .debug
#                   (AMK_APP_ID sets it). Its evidence goes in <label>-installed/
#   --screens <l>   only these of the screens the app supports, comma-separated: phone, tablet, portrait,
#                   landscape, or one such as tablet-landscape (portrait and landscape include the tablet's)
#   --no-build      check the last build instead of building again (after `build`), when it has the same API (--mock).
#                   Without it, a check whose app is built from the same files as the last check build (native-hash.js
#                   app: only flows, specs, docs or tests changed), with the same API and test environment, checks that
#                   build too, on simulators and emulators: AMK_REBUILD=1 builds anyway
#   --failed        only the flows that failed or didn't run in this label's last run, after fixing them
#   --mock          build with the app's mock API on: the variables in .amk-mock (a NAME=value line each) switch it on, the
#                   way the app reads its other settings. Its evidence goes in <label>-mock/, and its report says so
#   --part <k/n>    only part k of the flows split in n (every n-th, from the k-th), with its evidence in
#                   <screen>/part-k/: part 1 on the usual device, the others on a temporary copy of it (the same kind of
#                   simulator, or an emulator with the same settings), deleted afterwards. plan prints these
#   (no flows found: a smoke check that launches the app and takes a screenshot)
#   A flow that fails runs once more: one that passes then is flaky, which doesn't fail the check but is reported, with
#   the first try's log and screen kept in maestro-logs/<screen>-<flow>-first-try/. Not one that failed before its first
#   "# Scenario" comment (it couldn't set up) and has no "# Reset:", or that fails the same way on the base branch: the
#   report sorts what didn't pass by cause. The team's test commands, in .amk-test: env, preflight, reset <name>, device
#   (docs/amk/react-native.md, Device tests and their data)
#   Before a build it stops when the disk has under 5 GB free, or 8 GB before a first iOS build (not in CI), as a build that
#   runs out halfway wastes the run
#   Evidence per screen: ios/ and android/ (phone, portrait), then -landscape/, -tablet/ and -tablet-landscape/, each
#   with its latest run only (the device's own log only for a flow that failed); the newest 5 evidence folders stay,
#   and every prototype's
# Env: AMK_ANDROID_FLAVOR, AMK_IOS_SCHEME, AMK_SCREENS (defaults for the options), AMK_IOS_DEVICE (simulator name
#      or UDID, or a connected iPhone's or iPad's: the only way to check on one, whose app data the flows clear),
#      AMK_ANDROID_DEVICE (adb serial: the only way to check on a phone, whose app data the flows clear),
#      AMK_ANDROID_AVD (the emulator to use, started if it isn't running; other devices are left alone),
#      AMK_IOS_TABLET (iPad simulator, or a connected iPad: name or UDID), AMK_ANDROID_TABLET_AVD (tablet emulator),
#      AMK_ANDROID_TABLET (serial), AMK_IOS_TEAM (the Apple team ID that signs builds for real iPhones and iPads;
#      default: the project's), AMK_PARALLEL (1 or 0: overrides plan's choice), AMK_MEMORY_GB (the memory plan
#      counts on: this machine's; less when other emulators stay open), AMK_DISK_GB (the free disk it counts on: this
#      folder's), AMK_A11Y (0: no view-tree steps on Android, so no accessibility warnings. The steps go in a copy
#      of each flow, .maestro/.amk-<screen>-<flow>.yaml, where ${MAESTRO_FILENAME} is the copy's name),
#      AMK_DEVICES (how many devices plan checks at once: one per 6 GB beyond 4), AMK_DEVICE_WAIT (minutes to wait for a
#      device in use, 30), AMK_LOCK_DIR (where runs on this machine claim devices; /tmp/agentic-mobile-kit-<user id>),
#      AMK_EVIDENCE_KEEP (how many evidence folders stay, newest first: 5; 0 keeps them all; those written in the last
#      6 hours, a prototype's and those of a
#      spec in progress always stay)
# A device in use by another run (any project on this machine) is skipped for a free one of the same kind, or waited
# for when it was named or none is free.
# Real iPhones and iPads (iOS 17 or later): Maestro doesn't run on them, so their flows run through maestro-runner, with
# WebDriverAgent signed by the same team. The app is opened once first, and crash reports it leaves join the evidence.
# Flows that log in read ${MAESTRO_EMAIL} and the like from a local, gitignored .maestro/.env.local (never committed).
# The devices the developer picked stay in .amk/devices (an AMK_ line each, such as AMK_ANDROID_AVD=Pixel_9), here or in
# the main checkout (for a git worktree): every run reads them, under what the environment sets.
set -eu

for f in .amk/devices "$(git rev-parse --git-common-dir 2> /dev/null || echo .git)/../.amk/devices"; do
  [ -f "$f" ] || continue
  while IFS='=' read -r k v || [ -n "$k" ]; do
    case $k in AMK_*) ;; *) continue ;; esac
    case $k in *[!A-Z0-9_]*) continue ;; esac
    eval "[ -n \"\${$k:-}\" ]" && continue
    v=$(printf %s "$v" | tr -d '\r')
    eval "$k=\$v"
    export "$k"
    from_file="${from_file:-} $k"
  done < "$f"
done

# no arguments: what it does, not a full run on every device someone only wanted the help of
if [ $# = 0 ]; then
  awk '/^# Usage:/ { on = 1 } on && !/^#/ { exit } on { sub(/^# ?/, ""); print }' "$0"
  exit 2
fi
mode=$1
shift
# install android|ios [device]: the check build, installed on one device, without flows (to try the app by hand)
install_only=0 device_arg=""
if [ "$mode" = install ]; then
  case ${1:-} in ios | android) mode=$1; shift ;; *) echo "verify: install takes ios or android, then a device if you like: sh scripts/amk/verify.sh install android [device]"; exit 2 ;; esac
  case ${1:-} in '' | -*) ;; *) device_arg=$1; shift ;; esac
  install_only=1
fi
args=$* # for the commands plan prints
spec=""
flow=""
tags=""
label=""
flavor=${AMK_ANDROID_FLAVOR:-}
only=${AMK_SCREENS:-}
no_build=0
mock=0
related=0
changed=0
build_only=0
part=""
flavor_arg="" scheme_arg="" scheme_default=${AMK_IOS_SCHEME:-}
large=0
dark=0
cold=${AMK_COLD_BOOT:-0}
installed=0
debug=0
failed=0
while [ $# -gt 0 ]; do
  case $1 in
    --spec) spec=$2; shift 2 ;;
    --flow) flow=$2; shift 2 ;;
    --tags) tags=$2; shift 2 ;;
    --label) label=$2; shift 2 ;;
    --flavor) flavor=$2; flavor_arg=$2; shift 2 ;;
    --scheme) AMK_IOS_SCHEME=$2; export AMK_IOS_SCHEME; scheme_arg=$2; shift 2 ;;
    --large-text) large=1; shift ;;
    --dark) dark=1; shift ;;
    --cold-boot) cold=1; shift ;;
    --failed) failed=1; shift ;;
    --installed) installed=1; no_build=1; shift ;;
    --debug) debug=1; installed=1; no_build=1; shift ;;
    --screens) only=$2; shift 2 ;;
    --no-build) no_build=1; asked_no_build=1; shift ;;
    --mock) mock=1; shift ;;
    --related) related=1; shift ;;
    --changed) changed=1; shift ;;
    --part) part=$2; shift 2 ;;
    *) echo "verify: unknown option $1"; exit 2 ;;
  esac
done
part_k=1 part_n=1
if [ -n "$part" ]; then
  part_k=${part%/*} part_n=${part#*/}
  case $part in */*) ;; *) part_k=x ;; esac
  case "$part_k$part_n" in '' | *[!0-9]*) echo "verify: --part takes k/n, such as 2/3"; exit 2 ;; esac
  [ "$part_k" -ge 1 ] && [ "$part_k" -le "$part_n" ] || { echo "verify: --part takes k/n, such as 2/3"; exit 2; }
fi

# several specs' flows go in one evidence folder, which the cleanup below keeps by its name
case $spec in *,*) [ -n "$label" ] || { echo "verify: --spec $spec runs several specs' flows: name their evidence folder with --label <name>"; exit 2; } ;; esac

root=$(pwd)
# a check of another flavor or scheme than a plain run checks (the first flavor, the workspace's scheme), or at the
# largest text size, keeps its own evidence: the next plain run would replace its screenshots
lower() { printf %s "$1" | tr '[:upper:]' '[:lower:]'; }
apart=""
if [ -n "$flavor_arg" ]; then
  usual=${AMK_ANDROID_FLAVOR:-$(node scripts/amk/android-flavors.js 2> /dev/null | head -n 1)}
  [ -z "$usual" ] || [ "$(lower "$flavor_arg")" = "$(lower "$usual")" ] || apart=$flavor_arg
fi
if [ -n "$scheme_arg" ]; then
  usual=${scheme_default:-$(ls -d ios/*.xcworkspace 2> /dev/null | head -n 1 | sed 's|.*/||; s|\.xcworkspace$||')}
  [ -z "$usual" ] || [ "$(lower "$scheme_arg")" = "$(lower "$usual")" ] || [ "$(lower "$scheme_arg")" = "$(lower "$apart")" ] || apart="${apart:+$apart-}$scheme_arg"
fi
[ "$large" = 0 ] || apart="${apart:+$apart-}large-text"
[ "$dark" = 0 ] || apart="${apart:+$apart-}dark"
# --debug while Metro serves another folder (another app, a git worktree of this one, maybe someone else's session) or
# node_modules is a link Metro can't serve from: a release build, as without --debug, rather than stopping that Metro
if [ "$debug" = 1 ]; then
  why=""
  [ ! -L node_modules ] || why="node_modules is a link, which Metro can't serve the app from"
  pid=$(lsof -nP -iTCP:8081 -sTCP:LISTEN -t 2> /dev/null | head -n 1) || pid=
  from=$([ -z "$pid" ] || lsof -a -p "$pid" -d cwd -Fn 2> /dev/null | sed -n 's/^n//p' | head -n 1) || from=
  if [ -z "$why" ] && [ -n "$from" ] && [ "$(cd "$from" 2> /dev/null && pwd -P)" != "$(pwd -P)" ]; then why="Metro on port 8081 serves another folder ($from)"; fi
  if [ -n "$why" ]; then
    echo "verify: --debug: $why, so this check uses a release build, as without --debug"
    debug=0 installed=0 no_build=${asked_no_build:-0}
  fi
fi
# a debug build, with its dev overlays: screenshots apart from the release build's
[ "$installed" = 0 ] || apart="${apart:+$apart-}$([ "$debug" = 1 ] && echo debug || echo installed)"
# install: one device, a phone
[ "$install_only" = 0 ] || only=phone-portrait
[ -z "$device_arg" ] || [ "$mode" != ios ] || AMK_IOS_DEVICE=$device_arg
[ -z "$apart" ] || [ -n "$label" ] || label="${spec:-no-spec}-$apart"
# --flow: a path in the project, or an absolute one (C:/… on Windows too); a Windows path's backslashes become slashes
case $flow in *\\*) flow=$(printf '%s' "$flow" | tr '\\' /) ;; esac
case $flow in "" | /* | [A-Za-z]:/*) ;; *) flow=$root/$flow ;; esac
[ -z "$flow" ] || [ -f "$flow" ] || { echo "verify: no flow file $flow"; exit 2; }
. scripts/amk/maestro-env.sh
# --mock: the app's mock API, switched on by the variables .amk-mock lists, with its evidence apart and Metro's cache
# apart from the real builds', so neither build reuses the other's JavaScript
api=real
if [ "$mock" = 1 ]; then
  [ -f .amk-mock ] || { echo "verify: --mock needs .amk-mock: the variables that switch this app's mock API on, a NAME=value line each, committed (docs/amk/react-native.md or expo.md, Device tests and their data)"; exit 2; }
  while IFS= read -r line || [ -n "$line" ]; do
    line=$(printf '%s' "$line" | tr -d '\r')
    case $line in '' | '#'*) continue ;; esac
    name=${line%%=*}
    case $name in "$line" | '' | [!A-Za-z_]* | *[!A-Za-z0-9_]*) echo "verify: .amk-mock: not a NAME=value line: $line"; exit 2 ;; esac
    export "$name=${line#*=}"
  done < .amk-mock
  api=mock
  label="${label:-${spec:-no-spec}}-mock"
  TMPDIR="$root/.amk/metro-mock"
  export TMPDIR
  mkdir -p "$TMPDIR"
fi
# runs without a spec or a label (verify.sh quick, mostly) share one folder, so they don't push out a feature's
evidence="$root/.amk/evidence/${label:-${spec:-no-spec}}"
mkdir -p "$evidence"
# --failed: the flows that didn't pass in this label's last run, on any screen (read before this run clears them)
failed_names=""
if [ "$failed" = 1 ]; then
  failed_names=$(find "$evidence" -name .flows -exec awk -F '\t' '$2 == "failed" || $2 == "blocked" { print $1 }' {} + 2> /dev/null | sort -u | tr '\n' ' ')
  [ -n "$failed_names" ] || { echo "verify: --failed: no flow failed in the last run of ${evidence#"$root"/}"; exit 2; }
  echo "verify: --failed: $failed_names"
fi
# when this run began: screenshots Maestro leaves in .maestro/ after it (a stopped run, a real iPhone's) go to its evidence
: > "$evidence/.run"
if [ "$mock" = 1 ]; then : > "$evidence/.mock"; fi
# Evidence stays on this machine (.amk/ is out of git): the newest AMK_EVIDENCE_KEEP folders stay, this one among
# them, and older ones go (5; 0 keeps them all). A prototype's folder (<id>-prototype, material for a demo) and those
# of a spec in progress (its progress.md isn't done: its evidence table points there) always stay and aren't counted.
# Kits before 0.7.12 gave each run without a spec a folder named after its time: those go first
touch "$evidence"
keep=${AMK_EVIDENCE_KEEP:-5}
if [ "$keep" -gt 0 ] 2> /dev/null; then
  open=$(for p in "$root"/specs/*/progress.md; do
    case $p in (*/specs/_templates/* | */specs/current/*) continue ;; esac
    if [ -f "$p" ] && ! grep -qi -E '^Status:[[:space:]]*done' "$p"; then basename "$(dirname "$p")"; fi
  done)
  # and every folder written in the last 6 hours: a test step's earlier runs, whatever their names, stay for its report
  all=$(ls -dt "$root"/.amk/evidence/*/ 2> /dev/null | grep -v -- '-prototype/$' | while IFS= read -r d; do
    for s in $open; do case $(basename "$d") in ("$s" | "$s"-*) continue 2 ;; esac; done
    [ -z "$(find "$d" -maxdepth 0 -mmin -360 2> /dev/null)" ] || continue
    echo "$d"
  done)
  timed='/[0-9]{8}-[0-9]{6}/$'
  old=$({ echo "$all" | grep -v -E "$timed" || true; echo "$all" | grep -E "$timed" || true; } | grep . | tail -n +$((keep + 1)))
  if [ -n "$old" ]; then
    # another run on this machine (a part, a round) may have just removed the same folder
    echo "$old" | while IFS= read -r d; do rm -r "${d:?}" 2> /dev/null || true; done
    echo "evidence: removed $(echo "$old" | awk -F/ 'NR <= 5 { s = s (NR > 1 ? ", " : "") $(NF - 1) } END { print s (NR > 5 ? " and " NR - 5 " more" : "") }') from .amk/evidence, keeping the newest $keep, those of the last 6 hours and those of specs in progress (AMK_EVIDENCE_KEEP sets how many; 0 keeps them all)"
  fi
fi
status=0

# a check of the last build (--no-build) needs one with the same API, mock or real; each build records its own
same_api() {
  [ "$no_build" = 1 ] || return 0
  last=$(cat "$root/.amk/last-build-$1" 2> /dev/null || echo real)
  [ "$last" = "$api" ] && return 0
  echo "$1: the last build has the $last API, and this check is for the $api one: build again, without --no-build"
  return 1
}
built_api() { echo "$api" > "$root/.amk/last-build-$1"; printf '%s\n' "$env_name" > "$root/.amk/last-build-env-$1"; }
# the test environment a platform's flows run against: this run's, or the one its last build was made for
# what a check build is made from (native-hash.js app), with its API, environment and kind ($1: the flavor and CPU type,
# or the scheme): the same as the last one's, with that build still there, means nothing it's built from changed since.
# Empty outside git, where every check builds
build_stamp() {
  h=$(node "$root/scripts/amk/native-hash.js" app 2> /dev/null) ||
    { ! git rev-parse --git-dir > /dev/null 2>&1 || echo "verify: node scripts/amk/native-hash.js app failed (run it to see why), so this check builds" >&2; return 1; }
  [ -n "$h" ] && echo "$h $api $(printf %s "$env_name" | cksum | cut -d ' ' -f 1) $1"
}
same_build() { [ -z "${AMK_REBUILD:-}" ] && [ -n "$2" ] && [ "$2" = "$(cat "$root/.amk/last-build-stamp-$1" 2> /dev/null)" ]; }
env_of() { if [ -n "$env_name" ]; then echo "$env_name"; else cat "$root/.amk/last-build-env-$1" 2> /dev/null || true; fi; }

# in a git worktree, a device named for this run alone: the main checkout's .amk/devices keeps it for every run, in its
# worktrees too (a worktree's own goes with it)
case $mode in ios | android | all)
  named=""
  for v in AMK_IOS_DEVICE AMK_IOS_TABLET AMK_ANDROID_DEVICE AMK_ANDROID_AVD AMK_ANDROID_TABLET AMK_ANDROID_TABLET_AVD; do
    eval "x=\${$v:-}"
    case " ${from_file:-} " in *" $v "*) continue ;; esac
    [ -z "$x" ] || named="$named $v=$x"
  done
  common=$(git rev-parse --git-common-dir 2> /dev/null || true)
  if [ -n "$named" ] && [ -n "$common" ] && [ "$(cd "$common" && pwd -P)" != "$(cd "$(git rev-parse --git-dir)" && pwd -P)" ]; then
    echo "verify: to use${named} in every run, here and in this repository's other worktrees, put it in $(cd "$common/.." && pwd -P)/.amk/devices (a line each)"
  fi ;;
esac
# the flows of the flavor or scheme named, when they have a folder of their own (.maestro/manager/ for --flavor manager,
# in any case): an app's other variant has screens of its own; else those in .maestro/
flows_dir="$root/.maestro"
for d in "$root"/.maestro/*/; do
  v=${flavor_arg:-$scheme_arg}
  [ -n "$v" ] && [ -d "$d" ] && [ "$(lower "$(basename "$d")")" = "$(lower "$v")" ] && flows_dir=${d%/}
done
flow_files() {
  {
    if [ -n "$flow" ]; then echo "$flow"
    elif [ -n "$spec" ] || [ "$changed" = 1 ]; then
      {
        [ "$changed" = 0 ] || node scripts/amk/specs.js changed-flows
        for s in $(echo "$spec" | tr ',' ' '); do find "$flows_dir" -maxdepth 1 -iname "$s*.yaml" ! -name '.amk-*' 2>/dev/null; done
      } | sort -u
    else find "$flows_dir" -maxdepth 1 -name '*.yaml' ! -name '.amk-*' 2>/dev/null | sort
    fi
  } | with_tags | only_failed | awk -v k="$part_k" -v n="$part_n" '(NR - 1) % n == k - 1'
}
only_failed() {
  if [ "$failed" = 0 ]; then cat; return; fi
  while IFS= read -r f; do case " $failed_names " in *" $(basename "$f" .yaml) "*) echo "$f" ;; esac; done
}
# the flows (a path a line) with one of --tags in their header: tags: [smoke, login], or one tag a line below tags:
with_tags() {
  if [ -z "$tags" ]; then cat; return; fi
  TAGS=$tags node -e '
    const fs = require("fs");
    const { tagsOf } = require("./scripts/amk/specs.js");
    const want = process.env.TAGS.split(",").map(s => s.trim()).filter(Boolean);
    for (const f of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) {
      const tags = tagsOf(fs.readFileSync(f, "utf8"));
      if (tags.some(s => want.includes(s))) console.log(f);
    }'
}
# a spec whose flows are all in a folder of their own (.maestro/mock/), which --spec doesn't look in: said before anything
# is built, not run as a check that only opens the app
case $mode in ios | android | all)
  if [ -n "$spec" ] && [ -z "$flow" ] && [ "$changed" = 0 ] && [ "$failed" = 0 ] && [ -z "$tags" ] && [ -z "$(flow_files)" ]; then
    elsewhere=$(for s in $(echo "$spec" | tr ',' ' '); do find "$root/.maestro" -mindepth 2 -iname "$s*.yaml" ! -path '*/subflows/*' ! -name '.amk-*' 2> /dev/null; done | sed "s|^$root/||")
    if [ -n "$elsewhere" ]; then
      echo "verify: the flows of $spec are in a folder --spec doesn't look in:" $elsewhere
      echo "  run each with --flow <file> (a flavor's or scheme's folder: --flavor or --scheme with its name)"
      exit 1
    fi
  fi ;;
esac

# Xcode building or indexing the same project holds its build service: a build from here then can't start
xcode_busy() {
  ! grep -q 'unable to initiate PIF transfer session' "$1" 2> /dev/null ||
    echo "  Xcode is building or indexing this project too: let it finish or quit it (if it stays stuck: pkill -f SWBBuildService), then run this again (docs/amk/known-issues.md)"
}
# a failed build's first real error lines, so its log needn't be searched: missing symbols and the linker's first, then
# Xcode's errors (not the "failed with exit code 0" ones, nor a line of source it echoes: "266 | completionProxy(error:"),
# Gradle's "What went wrong"; and a hint for a pod that targets an iOS older than Xcode supports
build_errors() {
  { { grep -E 'Undefined symbols|^ld: |clang: error:' "$1"; grep -E '(^|[^A-Za-z])error: ' "$1"; } 2> /dev/null |
      grep -v -E 'with (a nonzero )?exit code 0|^[[:space:]]*[0-9]+ \|' | awk '!seen[$0]++' | head -n 3
    grep -A 2 'What went wrong' "$1" 2> /dev/null | grep -v -E 'What went wrong|^--$' | head -n 2; } | cut -c1-220 | sed 's/^[[:space:]]*/  /'
  if grep -q -E "IPHONEOS_DEPLOYMENT_TARGET'? is set to" "$1" 2> /dev/null; then
    echo "  a pod targets an iOS version older than this Xcode supports: a post_install step in the Podfile that raises the pods' IPHONEOS_DEPLOYMENT_TARGET to the app's fixes it (the Podfile is the team's: ask first)"
  fi
}

# the screens to check on a platform: the ones the app supports (as far as .amk-screens lets), narrowed by --screens
capped() { [ ! -f .amk-screens ] || echo " (.amk-screens limits the screens to check)"; }
screens_for() {
  for s in $(node scripts/amk/screens.js "$1"); do
    [ -n "$only" ] || { echo "$s"; continue; }
    for w in $(echo "$only" | tr ',' ' '); do
      case $s in "$w" | "$w"-* | *-"$w") echo "$s"; break ;; esac
    done
  done
}

# Maestro's version (the first lines may be an update notice), and whether it's at least $1
maestro_version() { maestro --version 2> /dev/null | tail -n 1 | tr -d '\r '; }
maestro_at_least() { [ "$(printf '%s\n%s\n' "$1" "$(maestro_version)" | sort -V | head -n 1)" = "$1" ]; }

# Locks shared by every project and agent on this machine, so two runs never use one device (or build one project)
# at once: a run claims a device by creating a folder named after it, and gives it back when it's done with it. A
# claim whose run ended without giving it back is taken over.
locks=${AMK_LOCK_DIR:-/tmp/agentic-mobile-kit-$(id -u 2> /dev/null || echo 0)}
mkdir -p "$locks" 2> /dev/null || true
project=$(printf %s "$root" | cksum | cut -d ' ' -f 1)
held=""
lock_path() { echo "$locks/$(printf %s "$1" | tr -c 'A-Za-z0-9._-' _)"; }
# whether a Maestro run started outside the kit is using device $1 (its command line names the device)
maestro_on() { ps -ax -o command 2> /dev/null | grep -E -- "--(device|udid)[ =]$1( |$)" | grep -q maestro; }
# waits while another Maestro run is using device $2 (AMK_DEVICE_WAIT minutes at most), and remembers it did ($1 names the
# screen in the message)
foreign_wait() {
  maestro_on "$2" || return 0
  foreign=1
  echo "  $1: another Maestro run (not this check's) is using $2 and knocked flow $name out: waiting for it to end"
  n=0
  while maestro_on "$2" && [ "$n" -lt $(( ${AMK_DEVICE_WAIT:-30} * 6 )) ]; do n=$((n + 1)); sleep 10; done
}
# claims $1 for this run; with a device ID in $2, also when no other Maestro run is using that device
claim() {
  l=$(lock_path "$1")
  if mkdir "$l" 2> /dev/null; then
    printf '%s\n%s\n%s\n' "$$" "$(basename "$root") (${label:-${spec:-$mode}})" "$(date +%H:%M)" > "$l/owner"
    held="$held $l"
    if [ -n "${2:-}" ] && maestro_on "$2"; then unclaim "$1"; return 1; fi
    return 0
  fi
  owner=$(sed -n 1p "$l/owner" 2> /dev/null || true)
  [ "$owner" != "$$" ] || return 0 # this run holds it already
  # one made by hand (its first line no process ID: a session's own Maestro run) holds for two hours, then counts as left
  case $owner in *[!0-9]*) [ -n "$(find "$l" -maxdepth 0 -mmin +120 2> /dev/null)" ] || return 1 ;; esac
  # its run ended, or was stopped before it could say who it was
  if { [ -n "$owner" ] && ! kill -0 "$owner" 2> /dev/null; } || { [ -z "$owner" ] && [ -n "$(find "$l" -maxdepth 0 -mmin +1 2> /dev/null)" ]; }; then
    rm -f "$l/owner"
    rmdir "$l" 2> /dev/null && { claim "$@"; return; }
  fi
  return 1
}
unclaim() { l=$(lock_path "$1"); rm -f "$l/owner"; rmdir "$l" 2> /dev/null || true; held=$(echo "$held" | sed "s| $l||"); }
release() { for l in $held; do rm -f "$l/owner"; rmdir "$l" 2> /dev/null || true; done; held=""; }
temps="" # the temporary devices this run made for a part of the flows (--part), deleted at its end
tree_flow="" # the copy of a flow with view-tree steps (Android), next to it while it runs
# where this run stands, for the status line and node scripts/amk/status.js --watch: a record per check in
# .amk/progress/ (scripts/amk/progress.js), gone when the check ends. Git Bash's $$ isn't the process ID node sees
me=$$
[ ! -r "/proc/$$/winpid" ] || me=$(cat "/proc/$$/winpid")
step() { # quick, ios or android; its stage; for the flows: how many ran, of how many, and the one running
  step_title="Quick check" step_kind=quick-$related
  case $1 in
    ios | android)
      step_title=iOS
      [ "$1" = ios ] || step_title=Android
      if [ "$build_only" = 1 ]; then step_title="$step_title build"; else step_title="$step_title check${part:+ part $part}"; fi
      step_kind=$1-$build_only$no_build${part:+-part} ;;
  esac
  if [ -n "${3:-}" ]; then
    node "$root/scripts/amk/progress.js" set "verify-$1-$me" --pid "$me" --title "$step_title" --kind "$step_kind" --stage "$2" --done "$3" --total "$4" --label "$5"
  else
    node "$root/scripts/amk/progress.js" set "verify-$1-$me" --pid "$me" --title "$step_title" --kind "$step_kind" --stage "$2"
  fi > /dev/null 2>&1 || true
}
# its length is kept as a guide for the next of its kind when it passed
finish() { node "$root/scripts/amk/progress.js" end "verify-$1-$me" --result "$([ "$status" = 0 ] && echo passed || echo failed)" > /dev/null 2>&1 || true; }
# what this run changed, as it was, put back at the end: --large-text's text size ("a:<serial>=<size>", "i:<UDID>=<size>"),
# --dark's mode ("n:<serial>=yes|no|auto", "d:<UDID>=light|dark"), an emulator's screen timeout ("t:<serial>=<ms>"), a
# linked node_modules a build used a copy of ("m:node_modules=<link>"). Listed in .amk/put-back/<this run>, so the next
# run puts back what a run that was stopped (killed) couldn't
sizes_before=""
# devices that went away during this run (adb stopped listing them)
gone=""
# the flows whose setup note this run has shown
noted=""
# the team's test commands (.amk-test, a "<key>: <command>" line each, committed: the team approves them there), the only
# commands verify.sh runs besides its own. env: the test backend and account ("<command> apply" before a build, "revert"
# at the end); preflight: checks the data the flows assume; reset <name>: a flow's starting state ("# Reset: <name>" in
# its header); device: sets a device up once it has started
test_cmd() {
  [ -f "$root/.amk-test" ] || return 0
  awk -v k="$1" '{ sub(/\r$/, "") } /^[[:space:]]*(#|$)/ { next } {
    line = $0; sub(/^[[:space:]]+/, "", line); i = index(line, ":"); if (!i) next
    key = substr(line, 1, i - 1); sub(/[[:space:]]+$/, "", key); gsub(/[[:space:]]+/, " ", key)
    if (key == k) { cmd = substr(line, i + 1); sub(/^[[:space:]]+/, "", cmd); print cmd; exit } }' "$root/.amk-test"
}
# runs a test command ($2; $1 names it) in the project folder with the app, platform, device, screen and flow it's for
# ($3 to $6), and the test logins the flows get (MAESTRO_…): its output goes to the evidence's test-commands.log, its
# first line in $tc_first, its last in $tc_said
test_run() {
  tc_out="$evidence/.test-command-$me"
  printf '== %s %s: %s\n' "$(date '+%H:%M:%S')" "$1" "$2" >> "$evidence/test-commands.log"
  tc_rc=0
  (cd "$root" && APP_ID=${app_id:-} AMK_PLATFORM=${3:-} AMK_DEVICE=${4:-} AMK_SCREEN=${5:-} AMK_FLOW=${6:-} sh -c "$2") > "$tc_out" 2>&1 < /dev/null || tc_rc=$?
  cat "$tc_out" >> "$evidence/test-commands.log"
  tc_first=$(grep . "$tc_out" | head -n 1 | cut -c1-160) || tc_first=""
  tc_said=$(grep . "$tc_out" | tail -n 1 | cut -c1-200) || tc_said=""
  rm -f "$tc_out"
  return $tc_rc
}
env_name=""
keep_back() {
  sizes_before="$sizes_before $1"
  mkdir -p "$root/.amk/put-back" && echo "$1" >> "$root/.amk/put-back/$me"
}
text_back() { put_back "$sizes_before"; rm -f "$root/.amk/put-back/$me"; }
put_back() {
  for p in $1; do
    d=${p#?:} d=${d%%=*}
    case $p in
      m:*) if [ ! -L "$root/node_modules" ]; then
          mkdir -p "$root/.amk/old/$me" && mv "$root/node_modules" "$root/.amk/old/$me/node_modules" && ln -s "${p#*=}" "$root/node_modules"
        fi
        rm -rf "$root/.amk/copy" "$root/.amk/old/$me" ;;
      a:*) "$adb" -s "$d" shell settings put system font_scale "${p#*=}" > /dev/null 2>&1 || true ;;
      i:*) xcrun simctl ui "$d" content_size "${p#*=}" > /dev/null 2>&1 || true ;;
      n:*) "$adb" -s "$d" shell cmd uimode night "${p#*=}" > /dev/null 2>&1 || true ;;
      d:*) xcrun simctl ui "$d" appearance "${p#*=}" > /dev/null 2>&1 || true ;;
      t:*) "$adb" -s "$d" shell settings put system screen_off_timeout "${p#*=}" > /dev/null 2>&1 || true ;;
      # (the command from .amk-test itself: a put-back is a word, without spaces)
      e:*) env_cmd=$(test_cmd env); [ -z "$env_cmd" ] || (cd "$root" && sh -c "$env_cmd revert") > /dev/null 2>&1 < /dev/null ||
        echo "verify: .amk-test's env command didn't revert (\"$env_cmd revert\"): check what it changed" ;;
    esac
  done
}
large_text() { # emulator|simulator|real, device
  [ "$large" = 1 ] || return 0
  case $1 in
    emulator) was=$("$adb" -s "$2" shell settings get system font_scale 2> /dev/null | tr -d '\r')
      keep_back "a:$2=${was:-1.0}"
      "$adb" -s "$2" shell settings put system font_scale 2.0 > /dev/null 2>&1 || echo "verify: --large-text: couldn't set the text size on $2" ;;
    simulator) was=$(xcrun simctl ui "$2" content_size 2> /dev/null | tr -d '\r')
      keep_back "i:$2=${was:-large}"
      xcrun simctl ui "$2" content_size accessibility-extra-extra-extra-large > /dev/null 2>&1 || echo "verify: --large-text: couldn't set the text size on $2" ;;
    *) echo "verify: --large-text: set the largest text size on $2 by hand (a real device's settings are left alone)" ;;
  esac
}
dark_mode() { # emulator|simulator|real, device
  [ "$dark" = 1 ] || return 0
  case $1 in
    emulator) was=$("$adb" -s "$2" shell cmd uimode night 2> /dev/null | tr -d '\r' | sed 's/.*: *//')
      case $was in yes | no | auto) ;; *) was=no ;; esac
      keep_back "n:$2=$was"
      "$adb" -s "$2" shell cmd uimode night yes > /dev/null 2>&1 || echo "verify: --dark: couldn't turn on dark mode on $2" ;;
    simulator) was=$(xcrun simctl ui "$2" appearance 2> /dev/null | tr -d '\r')
      case $was in light | dark) ;; *) was=light ;; esac
      keep_back "d:$2=$was"
      xcrun simctl ui "$2" appearance dark > /dev/null 2>&1 || echo "verify: --dark: couldn't turn on dark mode on $2" ;;
    *) echo "verify: --dark: turn on dark mode on $2 by hand (a real device's settings are left alone)" ;;
  esac
}
strays() {
  case $mode in ios | android | all) ;; *) return 0 ;; esac
  find "$root/.maestro" -maxdepth 1 -name '*.png' -newer "$evidence/.run" -exec mv {} "$evidence/" \; 2> /dev/null || true
}
# where Android Studio puts the SDK by default, unless ANDROID_HOME or ANDROID_SDK_ROOT says
sdk_dir() {
  case $(uname -s) in
    Darwin) default_sdk=$HOME/Library/Android/sdk ;;
    MINGW* | MSYS* | CYGWIN*) default_sdk=${LOCALAPPDATA:-$HOME/AppData/Local}/Android/Sdk ;;
    *) default_sdk=$HOME/Android/Sdk ;;
  esac
  echo "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$default_sdk}}"
}
# what a run that was stopped (killed) left changed: its device settings go back now; a node_modules it swapped for a
# copy stays (it may have been installed into since), with the command that puts the link back; one it was removing
# (no .bin left) goes, and the link comes back. Stopped before the copy took node_modules' place, it left none: the link
# goes back. A copy it didn't finish goes, and one it was removing (under the name copies had before too)
rm -rf "$root/.amk/node_modules-copy" "$root/.amk/copy" "$root/.amk/old"
for f in "$root"/.amk/put-back/*; do
  [ -f "$f" ] || continue
  ! kill -0 "${f##*/}" 2> /dev/null || continue
  left=$(cat "$f")
  adb=${adb:-$(sdk_dir)/platform-tools/adb}
  put_back "$(echo "$left" | grep -v '^m:' || true)"
  for p in $(echo "$left" | grep '^m:' || true); do
    if [ ! -e node_modules ] && [ ! -L node_modules ]; then ln -s "${p#*=}" node_modules && echo "verify: a run that was stopped left no node_modules: linked to ${p#*=} again"
    elif [ ! -L node_modules ] && [ ! -d node_modules/.bin ]; then
      mkdir -p .amk/old/$me && mv node_modules .amk/old/$me/ && ln -s "${p#*=}" node_modules && rm -rf .amk/old/$me &&
        echo "verify: a run that was stopped left node_modules half removed: linked to ${p#*=} again"
    elif [ ! -L node_modules ]; then echo "verify: a run that was stopped left node_modules a copy of ${p#*=}; to link it again: rm -rf node_modules, then ln -s ${p#*=} node_modules"; fi
  done
  rm -f "$f"
done
# --installed: a debug build loads its JavaScript from Metro, on this machine: running, with the bundle built once before
# the first flow (the first launch would wait for it, and time out)
metro_ready() {
  # whose Metro: one serving another folder (another app, a git worktree of this one) gives the app that folder's
  # JavaScript
  pid=$(lsof -nP -iTCP:8081 -sTCP:LISTEN -t 2> /dev/null | head -n 1) || pid=
  from=$([ -z "$pid" ] || lsof -a -p "$pid" -d cwd -Fn 2> /dev/null | sed -n 's/^n//p' | head -n 1) || from=
  if [ -n "$from" ] && [ "$(cd "$from" 2> /dev/null && pwd -P)" != "$(pwd -P)" ]; then
    echo "$1: Metro on port 8081 runs from $from, not this folder, so the app would show that folder's JavaScript: stop it (kill $pid), or check from there"
    return 1
  fi
  curl -s -m 3 http://localhost:8081/status 2> /dev/null | grep -q packager-status:running || {
    echo "$1: --installed runs the flows on your debug build, which loads its JavaScript from Metro: start it first (npx react-native start, or npx expo start)"
    return 1
  }
  curl -s -m 600 "http://localhost:8081/index.bundle?platform=$1&dev=true" > /dev/null 2>&1 || true
}
# --debug: Metro, started from this folder when nothing serves port 8081, and left running for the next check
metro_up() {
  curl -s -m 3 http://localhost:8081/status 2> /dev/null | grep -q packager-status:running && return 0
  if grep -q '"expo"' package.json 2> /dev/null; then start="npx expo start --port 8081"; else start="npx react-native start --port 8081"; fi
  mkdir -p "$root/.amk"
  nohup $start < /dev/null > "$root/.amk/metro.log" 2>&1 &
  echo $! > "$root/.amk/metro.pid"
  n=0
  until curl -s -m 3 http://localhost:8081/status 2> /dev/null | grep -q packager-status:running; do
    n=$((n + 1))
    [ "$n" -le 40 ] || { echo "verify: Metro didn't start in 2 minutes: see .amk/metro.log"; return 1; }
    sleep 3
  done
  echo "verify: started Metro from this folder ($start, log in .amk/metro.log); it keeps running for the next check: kill $(cat "$root/.amk/metro.pid") stops it"
}
# --debug: the debug build on device $2 ($1: android or ios), built when its native side changed since the last one
# (native-hash.js) or there's none, and installed when what's on the device isn't that one: a check after a change to
# JavaScript only takes no build, as the app loads the latest from Metro. Its ID, from the build, in $debug_id
# the APKs of a debug or release build ($1) of this flavor, newest first: a build for one device's CPU type (Android
# Studio's setting, which verify.sh passes) leaves its APK in intermediates/apk/ rather than outputs/apk/
apks() {
  list=$(find android/app/build/outputs/apk android/app/build/intermediates/apk -name '*.apk' 2> /dev/null |
    grep -i -e "/${flavor:+$flavor/}$1/" -e "/${flavor}$1/" || true)
  [ -z "$list" ] || ls -t $list
}
debug_app() {
  if [ -L node_modules ]; then
    echo "$1: node_modules is a link, which Metro can't serve the app from: install this folder's own (rm node_modules, then sh scripts/amk/install-deps.sh)"
    return 1
  fi
  hash=$(node scripts/amk/native-hash.js) || return 1
  built="$root/.amk/debug-build-$1"
  if [ "$1" = android ]; then
    art=$(apks debug | head -n 1)
  else
    art=$(ls -dt ios/DerivedData/Build/Products/Debug-iphonesimulator/*.app 2> /dev/null | head -n 1 || true)
  fi
  if [ "$(cat "$built" 2> /dev/null)" != "$hash" ] || [ -z "$art" ]; then
    echo "$1: building a debug build (its native side changed, or there's none yet); after this, a JavaScript change needs none"
    sh scripts/amk/prebuild.sh "$1" > "$evidence/prebuild-$1.log" 2>&1 || { echo "$1: expo prebuild FAILED, see ${evidence#"$root"/}/prebuild-$1.log"; return 1; }
    if [ "$1" = android ]; then
      if ! (cd android && SENTRY_DISABLE_AUTO_UPLOAD=true ./gradlew "assemble${variant}Debug" --no-daemon -q ${abi:+-PreactNativeArchitectures=$abi -Pandroid.injected.build.abi=$abi -Pandroid.injected.testOnly=false}) > "$evidence/android-debug-build.log" 2>&1; then
        echo "android: debug build FAILED, see ${evidence#"$root"/}/android-debug-build.log"; build_errors "$evidence/android-debug-build.log"; return 1
      fi
      apks=$(apks debug)
      art=$(echo "$apks" | grep -e "-${abi:-none}-" | head -n 1)
      [ -n "$art" ] || art=$(echo "$apks" | grep universal | head -n 1)
      [ -n "$art" ] || art=$(echo "$apks" | head -n 1)
    else
      if ! CONFIGURATION=Debug sh scripts/amk/ios-build.sh > "$evidence/ios-debug-build.log" 2>&1; then
        echo "ios: debug build FAILED, see ${evidence#"$root"/}/ios-debug-build.log"; build_errors "$evidence/ios-debug-build.log"; xcode_busy "$evidence/ios-debug-build.log"; return 1
      fi
      art=$(ls -dt ios/DerivedData/Build/Products/Debug-iphonesimulator/*.app 2> /dev/null | head -n 1 || true)
    fi
    [ -n "$art" ] || { echo "$1: the debug build left no app to install"; return 1; }
    echo "$hash" > "$built"
  fi
  # the device starts now that its build is done, and is up before it's asked what it has
  if [ "$1" = android ]; then
    boot_android || return 1
    set -- "$1" "$device"
    android_ready "$2" || { echo "android: $2 didn't finish starting (see: adb devices)"; return 1; }
  else
    xcrun simctl bootstatus "$2" -b > /dev/null
  fi
  mark="$root/.amk/debug-$1-$(printf %s "$2" | tr -c 'A-Za-z0-9._-' _)"
  if [ "$1" = android ]; then
    aapt2="$(ls -d "$sdk"/build-tools/*/ 2> /dev/null | sort -V | tail -n 1)aapt2"
    debug_id=$("$aapt2" dump badging "$art" 2> /dev/null | sed -n "s/^package: name='\([^']*\)'.*/\1/p")
    [ -n "$debug_id" ] || debug_id=$(sed -n 's/.*applicationId *=\{0,1\} *"\([^"]*\)".*/\1/p' android/app/build.gradle* 2> /dev/null | head -n 1)
    there() { "$adb" -s "$2" shell pm path "$debug_id" 2> /dev/null | grep -q package:; }
  else
    debug_id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$art/Info.plist" 2> /dev/null)
    there() { xcrun simctl get_app_container "$2" "$debug_id" > /dev/null 2>&1; }
  fi
  if [ "$(cat "$mark" 2> /dev/null)" = "$hash" ] && there "$@"; then
    echo "$1: the debug build on $2 is current: no build, the flows load the latest JavaScript from Metro"
  else
    if [ "$1" = android ]; then
      out=$("$adb" -s "$2" install -r -t "$art" 2>&1) || case "$2 $out" in
        emulator-*INSTALL_FAILED_UPDATE_INCOMPATIBLE* | emulator-*"signatures do not match"*)
          echo "android: $2 had the app signed with another key (a release check build): removing it there (an emulator) and installing the debug build"
          "$adb" -s "$2" uninstall "$debug_id" > /dev/null 2>&1 || true
          out=$("$adb" -s "$2" install -r -t "$art" 2>&1) || { echo "$1: the debug build didn't install on $2: $(printf '%s\n' "$out" | grep -v '^\s*$' | tail -n 1)"; return 1; } ;;
        *) echo "$1: the debug build didn't install on $2: $(printf '%s\n' "$out" | grep -v '^\s*$' | tail -n 1)"; return 1 ;;
      esac
    else
      xcrun simctl bootstatus "$2" -b > /dev/null
      xcrun simctl install "$2" "$art" || { echo "ios: the debug build didn't install on $2"; return 1; }
    fi
    echo "$hash" > "$mark"
    echo "$1: the debug build is on $2: the next checks reuse it while only JavaScript changes"
  fi
  [ "$1" != android ] || "$adb" -s "$2" reverse tcp:8081 tcp:8081 > /dev/null 2>&1 || true
  metro_up
}
# --installed: the ID of the app already on device $2 ($1: android or ios): AMK_APP_ID, else the project's, or the
# project's with .debug (a debug build's usual suffix); an Android device reaches Metro through adb reverse
installed_id() {
  base=${AMK_APP_ID:-}
  if [ "$1" = android ]; then
    [ -n "$base" ] || base=$(sed -n 's/.*applicationId *=\{0,1\} *"\([^"]*\)".*/\1/p' android/app/build.gradle* 2> /dev/null | head -n 1)
    [ -n "$base" ] || { echo "$1: couldn't tell the app's ID from android/app/build.gradle: set AMK_APP_ID to it" >&2; return 1; }
    for id in $base $base.debug; do
      if "$adb" -s "$2" shell pm path "$id" 2> /dev/null | grep -q package:; then
        "$adb" -s "$2" reverse tcp:8081 tcp:8081 > /dev/null 2>&1 || true
        echo "$id"; return 0
      fi
    done
  else
    [ -n "$base" ] || base=$(sed -n 's/.*PRODUCT_BUNDLE_IDENTIFIER = "\{0,1\}\([^";$]*\)"\{0,1\};.*/\1/p' ios/*.xcodeproj/project.pbxproj 2> /dev/null | head -n 1)
    [ -n "$base" ] || { echo "$1: couldn't tell the app's ID from the Xcode project: set AMK_APP_ID to it" >&2; return 1; }
    for id in $base $base.debug; do
      if xcrun simctl get_app_container "$2" "$id" > /dev/null 2>&1; then echo "$id"; return 0; fi
    done
  fi
  echo "$1: the app (${base:-its ID unknown}) isn't installed on $2: install your debug build there first, or set AMK_APP_ID to its ID" >&2
  return 1
}
# a git worktree's node_modules linked to the main checkout's (quick links it) breaks a release build: Metro doesn't
# follow the link. For the build, a real folder whose files share the original's disk space (a clone on macOS, hard
# links elsewhere), and the link again at the end, as ESLint needs it: with a copy inside the main checkout it loads
# the app's plugins twice
deps_copy() {
  [ -L node_modules ] || return 0
  link=$(readlink node_modules)
  case $link in /*) from=$link ;; *) from=$root/$link ;; esac
  echo "verify: node_modules links to $from, which a release build can't use: a copy sharing its disk space, for this run"
  # the link comes back at the end, or with the next run when this one is stopped; the copy takes node_modules' place
  # only once it's complete, so a stopped copy never leaves a node_modules that looks whole
  keep_back "m:node_modules=$link"
  tmp="$root/.amk/copy/node_modules"
  mkdir -p "$root/.amk/copy" && rm -rf "$tmp"
  case $(uname -s) in Darwin) cp -cR "$from" "$tmp" 2> /dev/null ;; *) cp -al "$from" "$tmp" 2> /dev/null ;; esac ||
    { rm -rf "$tmp"; cp -R "$from" "$tmp"; } || { rm -rf "$tmp"; return 1; }
  rm node_modules && mv "$tmp" node_modules
}
flow_pid=""
trap '[ -z "$flow_pid" ] || kill "$flow_pid" 2> /dev/null; text_back; strays; release; drop_temps; [ -z "$tree_flow" ] || rm -f "$tree_flow"; node "$root/scripts/amk/progress.js" end-pid "$me" > /dev/null 2>&1 || true' EXIT
trap 'exit 130' INT TERM
holder() {
  l=$(lock_path "$1")
  if [ -f "$l/owner" ]; then echo "$(sed -n 2p "$l/owner") since $(sed -n 3p "$l/owner")"; else echo "another Maestro run"; fi
}
# claims $1 as claim does, waiting while it's in use (AMK_DEVICE_WAIT minutes, 30 by default); $3 names it in messages
claim_wait() {
  claim "$1" "${2:-}" && return 0
  echo "  waiting for $3: in use by $(holder "$1")"
  waited=0
  until claim "$1" "${2:-}"; do
    [ "$waited" -lt $((${AMK_DEVICE_WAIT:-30} * 60)) ] || { echo "  gave up waiting for $3 after ${AMK_DEVICE_WAIT:-30} minutes"; return 1; }
    sleep 5
    waited=$((waited + 5))
  done
}

run_flow() { # screen device app_id file name orientation
  # Maestro's own logs, which have errors its output leaves out: of this flow's latest run only (each run adds a folder
  # of its own), as an earlier run's screenshots aren't this run's evidence
  debug="$evidence/maestro-logs/$1-$5"
  [ ! -d "$debug" ] || rm -r "$debug"
  mkdir -p "$debug" "$out/screenshots"
  target=$4
  # Android: after each screenshot, Maestro saves the screen's view tree (an optional step that can't pass, half a
  # second), from which a11y.js lists tappable elements without a label or under 48 dp. Maestro runs a copy of the flow
  # with those steps, next to it so its subflows' paths still work, deleted after. AMK_A11Y=0 turns it off
  tree_flow=""
  if [ "${1%%-*}" = android ] && [ "${AMK_A11Y:-1}" != 0 ]; then
    tree_flow=$(dirname "$4")/.amk-$1-$5.yaml
    with_trees "$4" > "$tree_flow"
    target=$tree_flow
  fi
  # Maestro reads the path in the flows below itself, so it's a native path (a Windows path in Git Bash)
  native=$(cd "$(dirname "$target")" && { pwd -W 2> /dev/null || pwd; })/$(basename "$target")
  if is_real "$2"; then
    # on a real device every flow runs inside one, first: the first launchApp maestro-runner finds in a flow decides
    # whether it answers alerts itself, and for most it does (for permission prompts, which it can't allow ahead),
    # pressing the last button of the app's own alerts too, such as a Delete. Maestro never answers an app's alerts.
    # So one that says to leave permissions alone comes first, where it never runs (on Android only)
    on_complete="" turn=""
    # what's beside the flow, and below it in the project (its subflows): only beside it, for a flow outside the
    # project, whose folder may hold anything
    case $4 in "$root"/*) depth="" ;; *) depth="-maxdepth 1" ;; esac
    # a flow that turns airplane mode on and fails before turning it off leaves the device offline, and an offline
    # device doesn't open a development-signed app: every later flow would fail as if the team weren't trusted.
    # maestro-runner runs this one's onFlowComplete, not the flow's own. It looks for the switch on Settings' main page,
    # but Settings opens on the page it was last left on: restarted, it opens on its main page (for the flow's own
    # setAirplaneMode too). Optional, so a flow that passed never fails here. A few seconds, so only where flows use it
    if find "$(dirname "$4")" $depth \( -path "$root/.amk" -o -name node_modules \) -prune -o \( -name '*.yaml' -o -name '*.yml' \) \
      -exec grep -qs setAirplaneMode {} \; -print | grep -q .; then
      xcrun devicectl device process launch --device "$2" --terminate-existing com.apple.Preferences > /dev/null 2>&1 || true
      on_complete='  - setAirplaneMode:\n      value: disabled\n      optional: true\n'
    fi
    if [ "$6" != PORTRAIT ]; then
      # WebDriverAgent turns the device, then fails the step unless the app in front turned too: here the home
      # screen, which most iPhones never turn. Whether the app turned shows in its screenshots. It knows
      # LANDSCAPE_LEFT only as "landscape"
      on_complete="$on_complete"'  - setOrientation:\n      orientation: PORTRAIT\n      optional: true\n'
      turn='- setOrientation:\n    orientation: landscape\n    optional: true\n'
    fi
    [ -z "$on_complete" ] || on_complete="onFlowComplete:\n$on_complete"
    printf "appId: %s\n${on_complete}---\n- runFlow:\n    when:\n      platform: Android\n    commands:\n      - launchApp:\n          permissions:\n            all: unset\n${turn}- runFlow: '%s'\n" "$3" "$native" > "$debug/screen.yaml"
    target=$debug/screen.yaml
  elif [ "$6" != PORTRAIT ]; then
    # a turned screen: the flow runs inside one that turns the device first and back to portrait after
    printf "appId: %s\nonFlowComplete:\n  - setOrientation: PORTRAIT\n---\n- setOrientation: %s\n- runFlow: '%s'\n" "$3" "$6" "$native" > "$debug/screen.yaml"
    target=$debug/screen.yaml
  fi
  rc=0
  if is_real "$2"; then
    # it also saves each named screenshot next to its flow file: the ones it makes there move to its log folder, so
    # the project stays as it was (they're in its report too)
    pngs() { find "$(dirname "$4")" $depth \( -path "$root/.amk" -o -name node_modules \) -prune -o -name '*.png' -print | sort; }
    pngs "$@" > "$debug/.pngs"
    # with the app's build: on a real device, clearState installs the app again
    MAESTRO_RUNNER_NO_TELEMETRY=1 DO_NOT_TRACK=1 npx -y "$runner" --platform ios --driver wda --device "$2" \
      --team-id "$team" --wda-bundle-id "$3.wda" --app-file "$device_app" test -e APP_ID="$3" \
      -e ORIENTATION="$([ "$6" = PORTRAIT ] && echo PORTRAIT || echo landscape)" --output "$debug" \
      --flatten "$target" > "$out/$5.log" 2>&1 || rc=$?
    # (one another run's end moved first, as a stray, is gone already)
    pngs "$@" | comm -13 "$debug/.pngs" - | while IFS= read -r f; do mv "$f" "$debug/" 2> /dev/null || true; done
    # its takeScreenshot files, not the ones of a step that failed (<step>-after.png)
    find "$debug" -path '*/assets/*.png' ! -name '*-[0-9][0-9][0-9]-after.png' -exec cp {} "$out/screenshots/" \;
    return $rc
  fi
  # a flow that left the notification shade or a system dialog open fails every flow after it, and an emulator that
  # dozed off between flows shows a black screen: before each flow and each try, both closed and the screen awake
  if [ "${1%%-*}" = android ]; then
    "$adb" -s "$2" shell cmd statusbar collapse > /dev/null 2>&1 || true
    # a flow that turned airplane mode on and failed before turning it off would leave the next one offline
    [ "$airplane" != 1 ] || "$adb" -s "$2" shell cmd connectivity airplane-mode disable > /dev/null 2>&1 || true
    "$adb" -s "$2" shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
    case $2 in emulator-*)
      "$adb" -s "$2" shell input keyevent KEYCODE_WAKEUP > /dev/null 2>&1 || true
      "$adb" -s "$2" shell wm dismiss-keyguard > /dev/null 2>&1 || true
      # a test call a flow started (adb emu gsm call, a dialer flow) and didn't end covers every flow after it, and each
      # try adds one: ended while Android says one rings or is on (its call state 1 or 2), a few stacked at most
      n=0
      while [ "$n" -lt 3 ] && "$adb" -s "$2" shell dumpsys telephony.registry 2> /dev/null | grep -q 'mCallState=[12]'; do
        n=$((n + 1))
        "$adb" -s "$2" shell input keyevent KEYCODE_ENDCALL > /dev/null 2>&1 || true
        sleep 1
      done ;;
    esac
  fi
  # screenshots use relative names: older Maestro saves them in the current folder, then in --test-output-dir, and
  # from 2.7 in the debug output under <flow>/takeScreenshot/, from where they join the screen's evidence
  # ORIENTATION: how this screen turned the device, for a flow to turn it back after another app's portrait-only screen
  # (a call, the camera) turned it
  # in the background, waited for: sh runs the INT and TERM traps only once a command in front ends, so a run that's
  # stopped would wait for the flow, and leave Maestro running. The trap ends it
  (cd "$out" && exec maestro --device "$2" test --test-output-dir "$out" --debug-output "$debug" --flatten-debug-output \
    -e APP_ID="$3" -e ORIENTATION="$6" "$target") > "$out/$5.log" 2>&1 &
  flow_pid=$!
  wait "$flow_pid" || rc=$?
  flow_pid=""
  find "$debug" -path '*/takeScreenshot/*.png' -exec cp {} "$out/screenshots/" \;
  if [ -n "$tree_flow" ]; then
    rm -f "$tree_flow"
    tree_flow=""
    # Maestro named the flow's folder after the copy, a hidden name: the flow's own, as on iOS
    [ ! -d "$debug/.amk-$1-$5" ] || [ -e "$debug/$5" ] || mv "$debug/.amk-$1-$5" "$debug/$5"
    # a flow run again replaces its lines from the earlier try
    { awk -F '\t' -v f="$5" '$1 != f' "$out/.a11y"; node scripts/amk/a11y.js "$debug" "$density" "$5" 2> /dev/null || true; } > "$out/.a11y.new"
    mv "$out/.a11y.new" "$out/.a11y"
  fi
  return $rc
}

# why flow $1 isn't a valid flow, when Maestro's output ($2) says it couldn't read one: Maestro's syntax check of the flow
# itself (its own line numbers, not the copy's with view-tree steps), else what the output said. It fails each try alike
bad_flow() {
  grep -qsE '\.ya?ml:[0-9]+|Unknown Property|Parsing Failed|Flow Parsing' "$2" || return 1
  said=$(maestro check-syntax "$1" 2>&1 | grep -v -E '^[[:space:]]*(OK)?[[:space:]]*$' | head -n 1 |
    sed "s| at /syntax-checker:\([0-9]*\):[0-9]*| at ${1#"$root"/}:\1|") || true
  [ -n "$said" ] || said=$(grep -m 1 -E '\.ya?ml:[0-9]+|Unknown Property|Parsing Failed|Flow Parsing' "$2" | sed 's/^[[:space:]]*//')
  printf '%s\n' "$said" | cut -c1-300
}
# whether a flow failed because the Android device dropped out: Maestro says so in its own log or the flow's ($1)
lost_device() {
  grep -qs -E 'device offline|DeviceServerDiedException|Device server died' "$debug/maestro.log" ||
    grep -qs -E 'was requested, but it is not connected|Device server died' "$1"
}
# Maestro's driver on an Android device that didn't start or answer, before the flow's first step ($1: its output): one
# Maestro run right after another, or beside another on this machine, can leave it stuck, and every try after fails the
# same way within a second until it's stopped
driver_lost() {
  ! grep -qE '\.\.\. *(COMPLETED|FAILED|SKIPPED|WARNED)' "$1" &&
    grep -qs -E 'Command failed \(tcp:[0-9]+\): closed|instrumentation could not be initialized' "$debug/maestro.log" "$1"
}
# waits until the Android device $1 answers three times in a row, 10 seconds apart (3 minutes at most)
steady() {
  "$adb" reconnect offline > /dev/null 2>&1 || true
  in_row=0 tries=0
  while [ "$in_row" -lt 3 ] && [ "$tries" -lt 18 ]; do
    tries=$((tries + 1))
    if [ "$("$adb" -s "$1" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ]; then in_row=$((in_row + 1)); else in_row=0; "$adb" reconnect offline > /dev/null 2>&1 || true; fi
    [ "$in_row" -ge 3 ] || sleep 10
  done
}
# why flow $2 failed on the device $1, in a line: the step and what Maestro said (on a real device, maestro-runner's report)
why_failed() {
  if is_real "$1"; then
    node -e 'try { const e = ((JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).flows || [])[0] || {}).error;
      // a real iPhone or iPad that will not turn: its Portrait Orientation Lock, mostly
      const turn = /Unable To Rotate|Set orientation failed/i.test(e || "") ? " (a real iPhone or iPad does not turn while Portrait Orientation Lock is on in Control Center: turn it off, or check landscape on a simulator)" : "";
      if (e) console.log(`with: ${e.split("\n")[0]}${turn}`); } catch {}' "$debug/report.json"
  else
    # the first step that failed is the innermost; Maestro's message comes after the subflows that failed around it
    # (Run <subflow>... FAILED) and the steps onFlowComplete ran
    awk '/\.\.\. FAILED[[:space:]]*$/ { step = $0; sub(/\.\.\. FAILED[[:space:]]*$/, "", step); sub(/^[[:space:]]+/, "", step)
      said = ""
      while ((getline line) > 0) if (line ~ /[^[:space:]]/ && line !~ /\.\.\. [A-Z]+[[:space:]]*$/) { said = line; break }
      sub(/^[[:space:]]+/, "", said)
      printf "at \"%s\"%s\n", step, (said == "" ? "" : ": " said); exit }' "$out/$2.log"
  fi
}
# the screen when a flow failed on the device $1: the last screenshot of a failing step (Maestro's, or maestro-runner's),
# not one of the view-tree steps', which Maestro takes too
failure_shot() {
  if is_real "$1"; then find "$debug" -name '*-after.png' | sort | tail -n 1
  else find "$debug" -path '*/screenshots/*.png' ! -name '*amk-view-tree*' | sort | tail -n 1; fi
}
# flow $1 with a step after each screenshot (takeScreenshot: <name>) that makes Maestro save the screen's view tree,
# named after the screenshot: it waits 1 ms for an element that isn't there, and doesn't fail the flow
with_trees() {
  awk '{ print }
    /^[[:space:]]*-[[:space:]]*takeScreenshot:[[:space:]]*[^[:space:]#]/ {
      match($0, /^[[:space:]]*/); ind = substr($0, 1, RLENGTH)
      name = $0; sub(/^[[:space:]]*-[[:space:]]*takeScreenshot:[[:space:]]*/, "", name); sub(/[[:space:]]+#.*$/, "", name)
      sub(/[[:space:]]+$/, "", name) # and a Windows line end
      gsub(/["\047]/, "", name); gsub(/[^A-Za-z0-9_-]/, "-", name)
      printf "%s- extendedWaitUntil:\n%s    visible:\n%s      id: \"amk-view-tree-%s\"\n%s    timeout: 1\n%s    optional: true\n", ind, ind, ind, name, ind, ind
    }' "$1"
}
# a flow that doesn't run, in the screen's results ($1 screen, $2 flow, $3 why, $4 its cause): its data couldn't be set up,
# or every flow before it failed at the same setup step
not_run() {
  echo "  $1: $2 not run: $3"
  printf '%s\tblocked\t%s\t\t\t\t%s\n' "$2" "$3" "$4" >> "$out/.flows"
  status=1
}
run_flows() { # screen device app_id orientation (PORTRAIT, or LANDSCAPE_LEFT to turn it) [again]
  out="$evidence/$1"
  # a part of the flows has a folder of its own in the screen's, as the parts run at the same time: part 1 clears what
  # an earlier run left beside them
  if [ -n "$part" ]; then
    if [ "$part_k" = 1 ] && [ -z "${5:-}" ] && [ -d "$out" ]; then
      for e in "$out"/* "$out"/.[!.]*; do
        [ -e "$e" ] || continue
        case ${e##*/} in part-*) [ "${e##*/part-}" -le "$part_n" ] 2> /dev/null && continue ;; esac
        rm -r "$e"
      done
    fi
    out="$out/part-$part_k"
  fi
  # the screen's latest run only: an earlier run's screenshots aren't this run's evidence
  [ -n "${5:-}" ] || [ ! -d "$out" ] || rm -r "$out"
  mkdir -p "$out"
  # this run's screenshots are the ones newer than this; the status before it, for running the screen again
  : > "$out/.started"
  # each flow's result, and what the view trees showed (Android), for the report
  : > "$out/.flows"
  : > "$out/.a11y"
  [ "${1%%-*}" != android ] || density=$(device_density "$2")
  airplane=0
  if grep -rqs setAirplaneMode "$root/.maestro" || { [ -n "$flow" ] && grep -qs setAirplaneMode "$flow"; }; then airplane=1; fi
  [ -n "${5:-}" ] || before=$status
  files=$(flow_files)
  if [ -z "$files" ]; then
    [ -z "$tags" ] || echo "  $1: no flow has the tag $tags, so this is a check that the app opens"
    [ "$changed" = 0 ] || [ -n "$spec" ] || echo "  $1: no flow reaches what this branch changed, so this is a check that the app opens"
    [ -z "$spec" ] || [ -n "$flow" ] || echo "  $1: no flow is named after $spec, so this is a check that the app opens"
    # launchApp returns before the app has drawn, and a splash screen stays up until the JavaScript has loaded:
    # a fixed wait (for text that never appears), then for the screen to settle, so the screenshot shows the app
    printf 'appId: %s\n---\n- launchApp\n- extendedWaitUntil:\n    visible: "agentic-mobile-kit: waiting for the app to draw"\n    timeout: 5000\n    optional: true\n- waitForAnimationToEnd\n- takeScreenshot: smoke-launch\n' "$3" > "$out/smoke.yaml"
    files="$out/smoke.yaml"
  fi
  passed=0
  total=0
  flakies=0
  count=$(echo $files | wc -w | tr -d ' ')
  view=${1#"${1%%-*}"}
  case $view in '') view=phone ;; -landscape) view="phone landscape" ;; *) view=$(echo "${view#-}" | tr - ' ') ;; esac
  # three flows in a row that fail at the same setup step: the rest on this device don't run (they'd fail there too)
  stop_rest="" setup_step="" setup_run=0
  for f in $files; do
    # a device that went away runs none of its other flows
    case " $gone " in *" $2 "*) echo "  $1: the rest not checked: $2 went away"; status=1; break ;; esac
    total=$((total + 1))
    name=$(basename "$f" .yaml)
    step "${1%%-*}" "$view" $((total - 1)) "$count" "$name"
    # what the flow's header says to do first ("# Setup: run node scripts/seed-leads.js first"), once a run: a flow that
    # needs seeded data fails on its first screen without it
    case " $noted " in *" $name "*) ;; *)
      noted="$noted $name"
      awk '/^---/ { exit } /^[[:space:]]*#/ { sub(/^[[:space:]]*#[[:space:]]*/, ""); l = tolower($0)
        if (l ~ /^(setup|before)[[:space:]]*:/ || l ~ /[[:space:]]first([.,;:)]|$)/) print }' "$f" 2> /dev/null | head -n 2 | sed "s|^|  $1: $name says: |" ;;
    esac
    # its starting state: the team's reset it names ("# Reset: leads" runs .amk-test's "reset leads:"), before it and
    # before a second try
    reset=$(awk '/^---/ { exit } { sub(/\r$/, "") } tolower($0) ~ /^[[:space:]]*#[[:space:]]*reset[[:space:]]*:/ { sub(/^[^:]*:[[:space:]]*/, ""); sub(/[[:space:]]+#.*$/, ""); sub(/[[:space:]]+$/, ""); print; exit }' "$f" 2> /dev/null)
    reset_cmd=""
    if [ -n "$reset" ]; then
      reset_cmd=$(test_cmd "reset $reset")
      [ -n "$reset_cmd" ] || case " $noted " in *" reset:$reset "*) ;; *) noted="$noted reset:$reset"
        echo "  $1: $name says Reset: $reset, but .amk-test has no \"reset $reset:\" line, so it runs on the data as it is" ;; esac
    fi
    if [ -n "$stop_rest" ]; then not_run "$1" "$name" "$stop_rest" setup; continue; fi
    if [ "${preflight_state:-}" = failed ]; then not_run "$1" "$name" "$data_why" data; continue; fi
    if [ -n "$reset_cmd" ] && ! test_run "reset $reset" "$reset_cmd" "${1%%-*}" "$2" "$1" "$name"; then
      not_run "$1" "$name" "its reset (.amk-test reset $reset) failed: ${tc_said:-exit $tc_rc}" data
      continue
    fi
    ok=0 why="" shot="" first="" bad="" cause="" cstep="" since="" foreign=""
    # an earlier run's first try, when the flow was flaky then
    [ ! -d "$evidence/maestro-logs/$1-$name-first-try" ] || rm -r "$evidence/maestro-logs/$1-$name-first-try"
    : > "$out/.flow-started"
    run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
    # Maestro now and then stops before a flow starts (it printed nothing), and an emulator sometimes drops its adb
    # connection for a moment: run the flow once more (after reconnecting)
    if [ "$ok" != 0 ] && [ ! -s "$out/$name.log" ]; then
      echo "  $1: Maestro stopped before flow $name started; running it once more"
      ok=0
      run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
    # (or missed it as it started, or Maestro's server on it died: an emulator under load, with other devices starting
    # or running on this machine, can drop it for a few minutes). Once it answers steadily, run it again, twice at most
    elif [ "$ok" != 0 ] && [ "${1%%-*}" = android ] && { lost_device "$out/$name.log" || grep -qs 'Broken pipe' "$out/$name.log"; }; then
      # another Maestro run on the device (one that took no lock, or took it by hand) knocks a flow out: it ends first,
      # before each try
      foreign_wait "$1" "$2"
      again=0
      while [ "$ok" != 0 ] && [ "$again" -lt 2 ] && { lost_device "$out/$name.log" || grep -qs 'Broken pipe' "$out/$name.log"; }; do
        again=$((again + 1))
        # one adb no longer lists closed or crashed: no use waiting, nor running its other flows
        if ! "$adb" devices 2> /dev/null | grep -q "^$2[[:space:]]"; then
          echo "  $1: $2 is gone: adb doesn't list it any more (it closed or crashed). Start it again, then run this again"
          gone="$gone $2"
          break
        fi
        echo "  $1: the device went offline during flow $name; running it once more when it answers steadily"
        foreign_wait "$1" "$2"
        steady "$2"
        ok=0
        run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
      done
    elif [ "$ok" != 0 ] && [ "${1%%-*}" = android ] && driver_lost "$out/$name.log"; then
      echo "  $1: Maestro's driver on $2 didn't answer before flow $name started; stopping it and running the flow once more"
      "$adb" -s "$2" shell am force-stop dev.mobile.maestro > /dev/null 2>&1 || true
      "$adb" -s "$2" shell am force-stop dev.mobile.maestro.test > /dev/null 2>&1 || true
      sleep 3
      ok=0
      run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
    elif [ "$ok" != 0 ] && is_real "$2" && grep -qs 'explicitly trusted' "$out/$name.log"; then
      # as launch_check found it does: here after clearState installed the app again, which it opened a moment later
      echo "  $1: the device didn't open the app it had just installed again; running flow $name once more"
      sleep 15
      ok=0
      run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
    elif [ "$ok" != 0 ] && ! is_real "$2" && ! grep -qE '\.\.\. *(COMPLETED|FAILED|SKIPPED|WARNED)' "$out/$name.log" &&
      bad=$(bad_flow "$f" "$out/$name.log"); then
      : # a flow Maestro can't read: no second try
    elif [ "$ok" != 0 ] && ! is_real "$2" && ! grep -qE '\.\.\. *(COMPLETED|FAILED|SKIPPED|WARNED)' "$out/$name.log"; then
      # nor did it get to the flow's first step when its driver didn't start on the device (a stack trace, and no step)
      echo "  $1: Maestro stopped before flow $name started; running it once more"
      ok=0
      run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
    elif [ "$ok" != 0 ] && [ -z "$flow" ] && case $(node scripts/amk/flow-cause.js "$f" "$(why_failed "$2" "$name" | tr '\t' ' ')" 2> /dev/null | cut -f1) in
        known) true ;; setup) [ -z "$reset_cmd" ] ;; *) false ;; esac; then
      # no second try where it'd fail the same way: a failure the base branch has too (.maestro/.amk-known-failures), or
      # one at a setup step with no reset to set its data up first
      :
    elif [ "$ok" != 0 ] && [ -z "$flow" ] && { [ -z "$reset_cmd" ] || test_run "reset $reset" "$reset_cmd" "${1%%-*}" "$2" "$1" "$name" ||
      { echo "  $1: flow $name failed, and its reset (.amk-test reset $reset) failed before a second try: ${tc_said:-exit $tc_rc}"; false; }; }; then
      # one that failed at one of its steps runs once more, to tell a flaky flow from a failing one (not one flow run with
      # --flow, as while fixing it: a second try there only doubles the wait). The first try's logs and screen stay as
      # the evidence of a flaky one, or of a first failure somewhere else
      why=$(why_failed "$2" "$name" | tr '\t' ' ')
      shot=$(failure_shot "$2")
      first=$debug-first-try
      [ ! -d "$first" ] || rm -r "$first"
      mv "$debug" "$first"
      mv "$out/$name.log" "$first/flow.log"
      [ -z "$shot" ] || shot=$first${shot#"$debug"}
      echo "  $1: flow $name failed; running it once more, to tell a flaky flow from a failing one"
      ok=0
      run_flow "$1" "$2" "$3" "$f" "$name" "$4" || ok=$?
      if [ "$ok" != 0 ]; then
        if [ "$(why_failed "$2" "$name" | tr '\t' ' ')" = "$why" ]; then rm -r "$first"
        else echo "    its first try failed elsewhere${why:+ ($why)}: that try's logs and screen are in ${first#"$root"/}/"; fi
        first="" why="" shot=""
      fi
    fi
    if [ "$ok" = 0 ]; then
      passed=$((passed + 1))
      # the device's own log (the simulator's or the emulator's, up to 25 MB a run) helps only with a failure
      find "$debug" -path '*/logs/device-*' -type f -exec rm -f {} +
      if [ -n "$first" ]; then
        flakies=$((flakies + 1))
        echo "  $1: flow $name is flaky: it failed${why:+ $why}, then passed. Not a failure, but fix it (a race, or a wait too short);"
        echo "    the first try's logs and screen are in ${first#"$root"/}/"
      fi
    elif is_real "$2"; then
      echo "  $1: flow $name failed, see ${out#"$root"/}/$name.log and maestro-runner's own log ${debug#"$root"/}/maestro-runner.log"
    else
      echo "  $1: flow $name failed, see ${out#"$root"/}/$name.log and Maestro's own log ${debug#"$root"/}/maestro.log"
    fi
    if [ "$ok" != 0 ]; then
      if [ -n "$bad" ]; then why="as it isn't a valid flow: $bad"; else why=$(why_failed "$2" "$name" | tr '\t' ' '); fi
      # a step the device dropped out of has no FAILED line: say so, or it reads as the flow's own failure
      case " $gone " in *" $2 "*) why="when $2 went away (adb doesn't list it any more)" ;; esac
      [ -n "$why" ] || [ -z "$foreign" ] ||
        why="when another Maestro run on $2 knocked it out (not this check's: one run by hand or by another session takes no device lock): run the flows only through verify.sh"
      [ -n "$why" ] || [ "${1%%-*}" != android ] || ! lost_device "$out/$name.log" ||
        why="when the device went offline, on each try (an emulator under load drops out: check again with fewer devices open)"
      [ -n "$why" ] || [ "${1%%-*}" != android ] || ! driver_lost "$out/$name.log" ||
        why="before its first step: Maestro's driver on the device didn't answer, on each try (another Maestro run on this machine, or one just before it: check again once that's done)"
      shot=$(failure_shot "$2")
      [ -z "$why" ] || echo "    failed $why"
      [ -z "$shot" ] || echo "    the screen when it failed: ${shot#"$root"/}"
      # where it failed: its setup (before its scenarios: the data, the test account or the device), a scenario step
      # (the change's, most likely), a failure the base branch has too, the device, or the flow itself
      if [ -n "$bad" ]; then cause=flow
      elif case " $gone " in *" $2 "*) true ;; *) false ;; esac || { [ "${1%%-*}" = android ] && { lost_device "$out/$name.log" || driver_lost "$out/$name.log"; }; }; then cause=device
      else
        c=$(node scripts/amk/flow-cause.js "$f" "$why" 2> /dev/null) || c=""
        cause=$(printf %s "$c" | cut -f1) cstep=$(printf %s "$c" | cut -f2) since=$(printf %s "$c" | cut -f3)
        [ -n "$cause" ] || cause=scenario
      fi
      case $cause in
        known) echo "    known: it fails at this step on the base branch too${since:+ (since $since)}, so it isn't this change's (.maestro/.amk-known-failures)" ;;
        setup) echo "    it couldn't set up: that step is before its scenarios, so it's the data, the test account or the device, not the change"
          [ -n "$reset_cmd" ] || echo "    (not run again: it'd fail the same way. A \"# Reset: <name>\" line in its header, with the command in .amk-test, sets its data up first)"
          status=1 ;;
        *) status=1 ;;
      esac
    fi
    # for the report: the flow, its result, why it failed, the screenshots it took, the screen when it failed, and a
    # flaky one's first log
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$([ "$ok" != 0 ] && echo failed || { [ -n "$first" ] && echo flaky; } || echo passed)" "$why" \
      "$(find "$out" -name '*.png' -newer "$out/.flow-started" | sed "s|^$evidence/||" | sort | tr '\n' ',' | sed 's/,$//')" \
      "${shot#"$evidence"/}" "${first:+${first#"$evidence"/}/flow.log}" "$cause" >> "$out/.flows"
    if [ "$ok" != 0 ] && [ "$cause" = setup ]; then
      if [ "$cstep" = "$setup_step" ]; then setup_run=$((setup_run + 1)); else setup_step=$cstep setup_run=1; fi
      if [ "$setup_run" -ge 3 ]; then
        stop_rest="the $setup_run flows before it failed at the same setup step ($setup_step): the device or the test data, not the change"
        echo "  $1: $setup_run flows in a row failed at the same setup step ($setup_step): the device or the test data, not the change. The rest on $2 don't run"
      fi
    else setup_step="" setup_run=0; fi
  done
  # iOS saves a turned screen's screenshots at the device's upright size, with a tag that tells viewers to turn them,
  # and some viewers ignore it: save them turned (through BMP, which keeps no tag), so every viewer shows the screen
  case $1 in
    ios*-landscape) find "$out" -name '*.png' | while read -r png; do
        sips -s format bmp "$png" --out "$png.bmp" > /dev/null && sips -s format png "$png.bmp" --out "$png" > /dev/null
        rm -f "$png.bmp"
      done ;;
  esac
  # a screen checked in the wrong orientation would pass for another screen: a turned one's screenshots are wider than
  # tall, an upright one's taller than wide. A device that didn't turn usually does the next time. A screenshot taken
  # after the app left (the phone's home screen, another app), named <…>-outside, shows what the phone shows instead
  case $1 in *-landscape) want=wide was=upright ;; *) want=tall was=turned ;; esac
  wrong=$(find "$out" -name '*.png' ! -name '*-outside.png' -newer "$out/.started" | WANT=$want node -e '
    const fs = require("fs");
    for (const f of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) {
      const b = Buffer.alloc(24), fd = fs.openSync(f, "r");
      fs.readSync(fd, b, 0, 24, 0);
      fs.closeSync(fd);
      if ((b.readUInt32BE(16) > b.readUInt32BE(20)) !== (process.env.WANT === "wide")) console.log(f);
    }' | wc -l | tr -d ' ')
  if [ "$wrong" != 0 ] && [ -z "${5:-}" ]; then
    echo "  $1: $wrong screenshots show the screen $was, not as this screen needs; running its flows once more"
    find "$out" -name '*.png' -newer "$out/.started" -exec rm -f {} +
    status=$before
    run_flows "$1" "$2" "$3" "$4" again
    return
  fi
  shots=$(find "$out" -name '*.png' | wc -l | tr -d ' ')
  causes=$(awk -F '\t' '$2 == "failed" || $2 == "blocked" {
      c = $2 == "blocked" ? ($7 == "data" ? "not run (test data)" : "not run") : $7 == "setup" ? "couldn\047t set up (data, account or device)" : $7 == "known" ? "known on the base branch" : $7 == "device" ? "lost the device" : $7 == "flow" ? "not a valid flow" : "failed at a scenario step"
      if (!(c in n)) order[++k] = c; n[c]++ }
    END { for (i = 1; i <= k; i++) s = s (i > 1 ? ", " : "") n[order[i]] " " order[i]; print s }' "$out/.flows")
  echo "$1: flows $passed/$total passed$([ "$flakies" = 0 ] || echo " ($flakies flaky)")${causes:+; $causes}, $shots screenshots in ${out#"$root"/}"
  a11y=$(grep -c . "$out/.a11y" 2> /dev/null || true)
  [ "${a11y:-0}" = 0 ] || echo "  $1: $a11y accessibility warning$([ "$a11y" = 1 ] || echo s) on the flows' screens (controls without a label, tap areas under 48 dp): see the report"
  if [ "$shots" = 0 ]; then
    # (a run whose flows didn't run, for the test data or a setup that failed on each, has said why already)
    awk -F '\t' '$2 != "blocked" { ran = 1 } END { exit !ran }' "$out/.flows" &&
      echo "  $1: no screenshots were saved, so there's no evidence; treating this as a failure"
    status=1
  elif [ "$wrong" != 0 ]; then
    echo "  $1: $wrong screenshots show the screen $was: the device or the app didn't turn, so this screen isn't checked; treating this as a failure"
    status=1
    # an app that sets its orientation in code (an orientation library, or native code) can keep it although its native
    # settings allow turning: where it does, so the team can say which is right
    set_in=$(git grep -l -E 'lockTo(Portrait|Landscape)|OrientationLock\.|lockPlatformAsync|setRequestedOrientation|supportedInterfaceOrientationsFor' \
      -- ':!scripts/amk' ':!*.md' 2> /dev/null | head -n 3 | tr '\n' ' ')
    if [ -n "$set_in" ]; then
      case $was in upright) other=landscape ;; *) other=portrait ;; esac
      echo "  $1: the app sets its orientation in its code (${set_in% }), which can keep it $was. If it's meant to stay $was, take $other out of its native settings (UISupportedInterfaceOrientations in Info.plist, screenOrientation in AndroidManifest.xml) and this screen isn't checked any more; otherwise change that code"
    fi
    echo "  $1: a flow that leaves the app (a call, the camera, a picker) comes back $was when the other app's screen turned the device: turn it back after that step with - setOrientation: \${ORIENTATION}. A screenshot of the other screen (the phone's home screen, another app) ends its name with -outside, and isn't checked for this"
  fi
}

# runs the flows on each screen given: the phone upright into <platform>/, then <platform>-landscape/,
# <platform>-tablet/ and <platform>-tablet-landscape/
check_screens() { # platform phone tablet app_id screens…
  p=$1 phone=$2 tab=$3 id=$4
  shift 4
  env_of "$p" > "$evidence/.env-$p"
  # the team's device setup (.amk-test device: fixtures, settings), once a run on each device: a device it fails on
  # isn't checked
  dc=$(test_cmd device)
  if [ -n "$dc" ]; then
    for d in $phone $tab; do
      test_run device "$dc" "$p" "$d" && continue
      echo "$p: the device setup (.amk-test device) failed on $d, so it isn't checked: ${tc_said:-exit $tc_rc}"; status=1
      [ "$d" != "$phone" ] || phone=""
      [ "$d" != "$tab" ] || tab=""
    done
  fi
  # the team's check of the data the flows assume (.amk-test preflight), once a run, before the first flows: when it
  # fails, no flow runs, and the run says it's the test data, not the change
  if [ -z "${preflight_state:-}" ]; then
    preflight_state=none
    pf=$(test_cmd preflight)
    if [ -n "$pf" ]; then
      if test_run preflight "$pf" "$p" "${phone:-$tab}"; then
        preflight_state=ok
        echo "$p: test data checked (.amk-test preflight)${tc_said:+: $tc_said}"
      else
        preflight_state=failed
        data_why="the test data check (.amk-test preflight) failed: ${tc_said:-exit $tc_rc}"
        echo "$p: $data_why. No flow runs: set the test data up (or fix the check), then run this again"
      fi
    fi
  fi
  # before 2.6, two Maestro runs clash even on different devices (one port): checks on this machine take turns
  if ! maestro_at_least 2.6.0; then
    claim_wait maestro "" "Maestro (before 2.6 it runs one check at a time on this machine)" || { status=1; return; }
  fi
  for screen in "$@"; do
    case $screen in
      tablet-*) [ -n "$tab" ] || continue; on=$tab where=$p-tablet ;;
      *) [ -n "$phone" ] || continue; on=$phone where=$p ;;
    esac
    # Maestro turns an Android device from its natural orientation, which on most tablets is landscape
    upright=PORTRAIT turned=LANDSCAPE_LEFT
    if [ "$p" = android ] && "$adb" -s "$on" shell wm size 2> /dev/null |
      awk -F'[: x]+' '/Physical size/ { found = 1; wide = $3 + 0 > $4 + 0 } END { exit !(found && wide) }'; then
      upright=LANDSCAPE_LEFT turned=PORTRAIT
    fi
    case $screen in *-landscape) turn=$turned where=$where-landscape ;; *) turn=$upright ;; esac
    # Maestro turns devices from 2.0 on, and taps the right place on a turned iPad from 2.3 (real ones: maestro-runner)
    need=2.0.0
    case $where in ios-tablet*) need=2.3.0 ;; esac
    if [ "$turn" != PORTRAIT ] && ! is_real "$on" && ! maestro_at_least $need; then
      echo "$where: not checked: turning the device needs Maestro ${need%.0} or later (this is $(maestro_version))"
      continue
    fi
    run_flows "$where" "$on" "$id" "$turn"
  done
  release # this platform's devices, and Maestro's turn, for other runs
  drop_temps
}

quick() {
  # a check this run doesn't reach (lint failed first) has no log, not the last run's
  rm -f "$evidence/lint.log" "$evidence/typecheck.log" "$evidence/test.log"
  # a git worktree (Claude Code's .claude/worktrees/) has no node_modules until someone installs there, so the app's
  # scripts can't find their tools (./node_modules/.bin/eslint): the main checkout's, linked (not on Windows, where ln
  # copies), when git ignores it here
  if [ ! -e node_modules ] && git check-ignore -q node_modules 2> /dev/null; then
    main=$(cd "$(git rev-parse --git-common-dir 2> /dev/null)/.." 2> /dev/null && pwd -P) || main=
    # the same dependencies only: a folder for a library change (specs.js branch --worktree) installs its own
    same=1
    if [ -n "$main" ] && [ "$main" != "$(pwd -P)" ]; then
      for f in package.json package-lock.json yarn.lock pnpm-lock.yaml bun.lock bun.lockb; do
        { [ -f "$f" ] || [ -f "$main/$f" ]; } || continue
        cmp -s "$f" "$main/$f" || same=0
      done
    fi
    if [ "$same" = 0 ]; then echo "quick: this git worktree has no node_modules, and its dependencies differ from the main checkout's: install its own (sh scripts/amk/install-deps.sh)"
    elif [ -n "$main" ] && [ "$main" != "$(pwd -P)" ] && [ -d "$main/node_modules" ]; then
      case $(uname -s) in
        MINGW* | MSYS* | CYGWIN*) echo "quick: this git worktree has no node_modules: install its own (sh scripts/amk/install-deps.sh)" ;;
        *) ln -s "$main/node_modules" node_modules &&
          echo "quick: this git worktree had no node_modules: linked the main checkout's ($main/node_modules). For its own: rm node_modules, then sh scripts/amk/install-deps.sh" ;;
      esac
    fi
  fi
  # a git worktree without the kit's files the main checkout keeps out of git: copied in, or git runs no kit hooks here
  node scripts/amk/specs.js kit-files | sed 's/^/quick: /' || true
  # each one passes when the app's script passes, or when all its failures were already on the base branch. All three
  # run, so one failing doesn't hide how the others stand
  failed_checks=0
  step quick lint
  node scripts/amk/baseline.js lint > "$evidence/lint.log" 2>&1 || failed_checks=1
  step quick typecheck
  node scripts/amk/baseline.js typecheck > "$evidence/typecheck.log" 2>&1 || failed_checks=1
  step quick tests
  node scripts/amk/baseline.js test $([ "$related" = 0 ] || echo --related) > "$evidence/test.log" 2>&1 || failed_checks=1
  if [ "$failed_checks" = 0 ]; then
    # named after the checks that ran: one skipped (no such script) isn't among those that passed
    ran=$(for c in lint typecheck test; do
      grep -q '^skip: ' "$evidence/$c.log" 2> /dev/null && continue
      if [ "$c" != test ]; then echo "$c"; elif [ "$related" = 0 ]; then echo tests; else echo "the tests related to this branch's changes"; fi
    done | awk 'NF { a[++n] = $0 } END { for (i = 1; i <= n; i++) printf "%s%s", a[i], (i < n - 1 ? ", " : (i == n - 1 ? " and " : "")) }')
    if [ -n "$ran" ]; then echo "quick: $ran passed"; else echo "quick: nothing ran (no lint, typecheck or test script)"; fi
    # what didn't run (no such script, or an Expo app without ESLint yet), and failures the base branch already had
    cat "$evidence/lint.log" "$evidence/typecheck.log" "$evidence/test.log" |
      sed -n -E -e 's/^skip: /  skipped: /p' -e 's/^(lint|typecheck|test): /  \1: /p'
  else
    echo "quick: FAILED, see the logs in ${evidence#"$root"/}"
    # each check's line and the lines indented under it (the new failures, by file), nothing else of the logs
    cat "$evidence/lint.log" "$evidence/typecheck.log" "$evidence/test.log" 2> /dev/null |
      awk '/^(lint|typecheck|test): / { p = 1; print; next } /^[[:space:]]/ { if (p) print; next } { p = 0 }' | head -n 20
    status=1
  fi
  # React Native mistakes in the lines this branch changed (the app's rules list them): its problems fail quick, its
  # warnings don't
  step quick "React Native check"
  node scripts/amk/rn-check.js > "$evidence/rn-check.log" 2>&1 || status=1
  head -n 40 "$evidence/rn-check.log"
  [ "$(wc -l < "$evidence/rn-check.log")" -le 40 ] || echo "  … all of it in ${evidence#"$root"/}/rn-check.log"
  # the dependencies this branch adds or upgrades, against React Native Directory (libraries.js): one that's unmaintained,
  # archived, without the New Architecture or unchanged for a year is a warning, as rn-check's are (fixed, or the user
  # told why it stays); offline, it says so. Nothing to look up, and nothing said, when no dependency changed
  libs=0
  node scripts/amk/libraries.js check > "$evidence/libraries.log" 2>&1 || libs=$?
  [ "$libs" = 0 ] || sed 's/^/  /' "$evidence/libraries.log"
  # the verdict once more, last: what an agent reads when it looks at the end of the output
  if [ "$status" = 0 ]; then echo "quick: passed"; else echo "quick: FAILED, see above"; fi
}

ios() {
  # iOS builds need Xcode, so off a Mac "all" checks Android and says who has to check iOS
  if [ "$(uname -s)" != Darwin ]; then
    echo "ios: not checked here: iOS builds need a Mac with Xcode. A teammate with a Mac runs: sh scripts/amk/verify.sh ios${spec:+ --spec $spec}"
    [ "$mode" = ios ] && status=1
    return
  fi
  [ "$build_only" = 1 ] || command -v maestro > /dev/null || { echo "ios: Maestro isn't installed (https://maestro.dev)"; status=1; return; }
  same_api ios || { status=1; return; }
  step ios "$([ "$no_build" = 1 ] && echo devices || echo build)"
  if [ "$no_build" = 0 ]; then
    # Expo apps without native folders in git: generate ios/ first
    if ! sh scripts/amk/prebuild.sh ios > "$evidence/prebuild-ios.log" 2>&1; then
      echo "ios: expo prebuild FAILED, see ${evidence#"$root"/}/prebuild-ios.log"; status=1; return
    fi
    # pod install also generates React Native codegen files into ios/build/generated; a newer Podfile needs it again
    if [ ! -d ios/Pods ] || [ ! -d ios/build/generated ] || [ ios/Podfile -nt ios/Pods/Manifest.lock ]; then
      if ! sh scripts/amk/pod-install.sh > "$evidence/pod-install.log" 2>&1; then
        echo "ios: pod install FAILED, see ${evidence#"$root"/}/pod-install.log"; status=1; return
      fi
    fi
  fi
  # --no-build: a build to check, before waiting for a device that's in use
  if [ "$no_build" = 1 ] && [ "$installed" = 0 ] && [ -z "$(ls -d ios/DerivedData/Build/Products/*-iphone*/*.app 2> /dev/null | head -n 1)" ]; then
    echo "ios: there's no build to check yet: run sh scripts/amk/verify.sh build first"; status=1; return
  fi
  # the simulators first, so they boot while Xcode builds. A real iPhone or iPad only when named, as the flows clear
  # the app's data on it
  device="" tablet=""
  if [ "$build_only" = 0 ]; then
    screens=$(screens_for ios)
    [ -n "$screens" ] || { echo "ios: none of the app's screens is $only$(capped)"; return; }
    # --debug and --installed put the app on one device: phone screens only, said before anything is built
    if [ "$installed" = 1 ]; then
      phones=$(echo "$screens" | grep '^phone-' || true)
      [ -n "$phones" ] || { echo "ios: --debug and --installed check phone screens only: run without them for" $screens "(a release build)"; status=1; return; }
      [ "$phones" = "$screens" ] || echo "ios: --debug and --installed check phone screens only; tablets need a run without them (a release build)"
      screens=$phones
    fi
    echo "ios: checking" $screens
    if echo "$screens" | grep -q '^phone-'; then
      take_simulator iPhone "${AMK_IOS_DEVICE:-}" || { status=1; return; }
      device=$taken
      if [ -z "$device" ]; then
        if [ -n "${AMK_IOS_DEVICE:-}" ]; then echo "ios: no simulator or connected iPhone or iPad has the name or UDID \"$AMK_IOS_DEVICE\""; else echo "ios: no iPhone simulator found (set AMK_IOS_DEVICE)"; fi
        status=1; return
      fi
    fi
    if echo "$screens" | grep -q '^tablet-'; then
      take_simulator iPad "${AMK_IOS_TABLET:-}" || { status=1; return; }
      tablet=$taken
      if [ -z "$tablet" ] && [ -n "${AMK_IOS_TABLET:-}" ]; then echo "ios: no simulator or connected iPad has the name or UDID \"$AMK_IOS_TABLET\""; status=1; return; fi
      [ -n "$tablet" ] || echo "ios: the app runs on iPad, but there's no iPad simulator, so iPads aren't checked (add one in Xcode, or set AMK_IOS_TABLET)"
    fi
    [ -n "$device$tablet" ] || return
    # simulators boot once the build is done, where the app is installed (simctl bootstatus -b): booting while Xcode
    # builds can starve a 16 GB machine of memory
    for d in $device $tablet; do
      if is_real "$d"; then echo "ios: checking on $d, a real device; the flows clear the app's data on it"; fi
    done
  else
    # the plan's build step: a build for each real device named too
    for n in "${AMK_IOS_DEVICE:-}" "${AMK_IOS_TABLET:-}"; do
      [ -z "$n" ] || [ -n "$(simulators iPhone "$n")" ] || { r=$(real_ios "$n"); [ -z "$r" ] || reals="$reals $r"; }
    done
  fi
  team=$(ios_team)
  if [ -n "$reals" ] && [ -z "$team" ]; then
    echo "ios: a real device runs only apps signed by an Apple team: set AMK_IOS_TEAM to your team ID (Xcode > Settings > Accounts lists them)"
    status=1; return
  fi
  sims=$build_only # whether to build for simulators: the plan's build step always does
  for d in $device $tablet; do is_real "$d" || sims=1; done
  # one build of this project at a time; a check without its own build waits for one that's under way
  claim_wait "build-ios-$project" "" "the iOS build of this project" || { status=1; return; }
  fresh=0 stamp=""
  if [ "$no_build" = 0 ] && [ -z "$reals" ]; then
    stamp=$(build_stamp "${AMK_IOS_SCHEME:-}") || stamp=""
    if same_build ios "$stamp" && [ -n "$(ls -d ios/DerivedData/Build/Products/*-iphonesimulator/*.app 2> /dev/null | head -n 1)" ]; then
      echo "ios: nothing the app is built from changed since the last check build: checking that one (AMK_REBUILD=1 builds anyway)"
      fresh=1
    fi
  fi
  if [ "$no_build" = 0 ] && [ "$fresh" = 0 ]; then
    rm -f "$root/.amk/last-build-stamp-ios"
    deps_copy
    if [ "$sims" = 1 ] && ! CONFIGURATION=Release sh scripts/amk/ios-build.sh > "$evidence/ios-build.log" 2>&1; then
      echo "ios: release build FAILED, see ${evidence#"$root"/}/ios-build.log"; build_errors "$evidence/ios-build.log"; xcode_busy "$evidence/ios-build.log"; status=1; return
    fi
    for d in $reals; do
      if ! CONFIGURATION=Release AMK_IOS_TEAM=$team sh scripts/amk/ios-build.sh device "$d" > "$evidence/ios-device-build.log" 2>&1; then
        echo "ios: release build for $d FAILED, see ${evidence#"$root"/}/ios-device-build.log"; build_errors "$evidence/ios-device-build.log"; status=1; return
      fi
    done
    built_api ios
    [ -z "$stamp" ] || echo "$stamp" > "$root/.amk/last-build-stamp-ios"
  fi
  unclaim "build-ios-$project"
  [ "$build_only" = 0 ] || { echo "ios: release build done"; return; }
  if [ "$installed" = 1 ]; then
    [ -z "$reals" ] || { echo "ios: --installed and --debug run on simulators, not on a real iPhone or iPad (its flows there need the app's file)"; status=1; return; }
    if [ "$debug" = 1 ]; then debug_app ios "$device" || { status=1; return; }; fi
    xcrun simctl bootstatus "$device" -b > /dev/null
    metro_ready ios || { status=1; return; }
    if [ "$debug" = 1 ]; then app_id=$debug_id; else app_id=$(installed_id ios "$device") || { status=1; return; }; fi
    tablet=""
    large_text simulator "$device"; dark_mode simulator "$device"
  else
    # the newest app: the scheme just built (another scheme's app may still be there from an earlier build)
    app=$(ls -dt ios/DerivedData/Build/Products/*-iphonesimulator/*.app 2> /dev/null | head -n 1)
    device_app=$(ls -dt "$root"/ios/DerivedData/Build/Products/*-iphoneos/*.app 2> /dev/null | head -n 1)
    a=$app
    [ "$sims" = 1 ] || a=$device_app
    if [ -z "$a" ] || { [ -n "$reals" ] && [ -z "$device_app" ]; }; then
      echo "ios: there's no build to check yet: run sh scripts/amk/verify.sh build first"; status=1; return
    fi
    app_id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$a/Info.plist")
    step ios installing
    for d in $device $tablet; do
      if is_real "$d"; then
        launch_check "$d" || { status=1; return; }
      else
        xcrun simctl bootstatus "$d" -b > /dev/null
        xcrun simctl install "$d" "$app"
      rm -f "$root/.amk/debug-ios-$(printf %s "$d" | tr -c 'A-Za-z0-9._-' _)"
      fi
      if is_real "$d"; then large_text real "$d"; dark_mode real "$d"; else large_text simulator "$d"; dark_mode simulator "$d"; fi
    done
  fi
  [ "$install_only" = 0 ] || { echo "ios: installed on $device: the check build (a release build)"; return; }
  check_screens ios "$device" "$tablet" "$app_id" $screens
  for d in $reals; do crash_reports "$d"; done
}

# the simulators for $1 (iPhone or iPad), best first: the one named in $2 (name or UDID); else a standard model (a
# numbered iPhone, any iPad) before an unusual one Xcode also offers, the booted ones first, then newest iOS
simulators() {
  xcrun simctl list devices available -j | KIND=$1 WANT=$2 node -e '
    const all = Object.entries(JSON.parse(require("fs").readFileSync(0, "utf8")).devices)
      .flatMap(([rt, ds]) => ds.map(d => ({ ...d, v: (rt.match(/iOS-(\d+)-(\d+)/) || []).slice(1).map(Number) })))
      .filter(d => d.v.length);
    const want = process.env.WANT;
    // by device type: a simulator can have any name, such as a separate one kept for tests
    const std = d => /SimDeviceType\.(iPhone-(\d+e?(-(Pro|Plus|Max|mini|Air))*|SE[\w-]*|Air[\w-]*)|iPad[\w-]*)$/.test(d.deviceTypeIdentifier || "");
    const kind = all.filter(d => (d.deviceTypeIdentifier || d.name).includes(process.env.KIND))
      .sort((a, b) => std(b) - std(a) || (b.state === "Booted") - (a.state === "Booted") || b.v[0] - a.v[0] || b.v[1] - a.v[1]);
    const list = want ? all.filter(d => d.udid === want || d.name === want).slice(0, 1) : kind;
    console.log(list.map(d => d.udid).join("\n"));'
}
# a simulator for $1 (iPhone or iPad) that this run holds, in $taken: the one named in $2, once it's free; else the
# first free one; else the best one, once it's free. Empty when there's none. A name no simulator has can be a real
# device's
take_simulator() {
  taken=""
  if [ "$part_k" -gt 1 ]; then
    first=$(simulators "$1" "$2" | head -n 1)
    if [ -z "$first" ]; then
      [ -z "$2" ] || { echo "ios: part $part of the flows runs on a copy of the device, which works only for a simulator, not $2"; return 1; }
      return 0
    fi
    temp_simulator "$first" || { echo "ios: couldn't make a simulator for part $part of the flows"; return 1; }
    claim "ios-$taken" "$taken" || true
    echo "ios: part $part of the flows runs on a temporary $1 simulator like $first, deleted afterwards"
    return 0
  fi
  candidates=$(simulators "$1" "$2")
  if [ -z "$candidates" ] && [ -n "$2" ]; then
    candidates=$(real_ios "$2")
    [ -z "$candidates" ] || reals="$reals $candidates"
  fi
  [ -n "$candidates" ] || return 0
  first=$(echo "$candidates" | head -n 1)
  if [ -z "$2" ]; then
    for u in $candidates; do claim "ios-$u" "$u" && { taken=$u; break; }; done
    [ -z "$taken" ] || [ "$taken" = "$first" ] || echo "ios: $first is in use by $(holder "ios-$first"), so checking on $taken"
  fi
  [ -n "$taken" ] || { claim_wait "ios-$first" "$first" "the $1 $first" || return 1; taken=$first; }
}

# Real iPhones and iPads, through Xcode's devicectl (iOS 17 or later). Maestro doesn't run on them, so their flows run
# through maestro-runner: pinned, as a newer one may behave differently, and without its usage data
runner=maestro-runner@1.1.29
reals="" # the real devices this run checks on
is_real() { case " $reals " in *" $1 "*) ;; *) return 1 ;; esac; }
# the UDID of the connected iPhone or iPad with the name or UDID $1
real_ios() {
  xcrun devicectl list devices --json-output "$evidence/.devices.json" > /dev/null 2>&1 || return 0
  WANT=$1 node -e 'const want = process.env.WANT;
    const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).result.devices.find(d => d.hardwareProperties?.reality === "physical" &&
      [d.identifier, d.deviceProperties?.name, d.hardwareProperties.udid].includes(want));
    if (d) console.log(d.hardwareProperties.udid);' "$evidence/.devices.json"
}
# the Apple team that signs the app and WebDriverAgent for real devices: AMK_IOS_TEAM, else the project's
ios_team() { echo "${AMK_IOS_TEAM:-$(sed -n 's/.*DEVELOPMENT_TEAM = "\{0,1\}\([A-Z0-9]\{10\}\)"\{0,1\};.*/\1/p' ios/*.xcodeproj/project.pbxproj 2> /dev/null | head -n 1)}"; }
# installs the app on the real device $1 and opens it, so what the device needs (trusting the team, unlocking) shows
# before the flows, and an app that closes at once is caught with its crash report. Notes the crash reports already there
launch_check() {
  exe=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$device_app/Info.plist")
  crashes "$1" > "$evidence/.crashes-$1"
  log=$evidence/launch-$1.log
  if ! xcrun devicectl device install app --device "$1" "$device_app" > "$log" 2>&1; then
    echo "ios: the app didn't install on $1 (is it unlocked, with Developer Mode on?), see ${log#"$root"/}"
    return 1
  fi
  # a device now and then refuses an app it has just installed for a moment, as if it didn't trust the team
  tries=0
  until said=$(xcrun devicectl device process launch --device "$1" --terminate-existing "$app_id" 2>&1); do
    echo "$said" >> "$log"
    tries=$((tries + 1))
    case $said in
      *'explicitly trusted'*) [ "$tries" -lt 3 ] || {
          echo "ios: $1 doesn't open apps from this team: on it, trust the team (Settings > General > VPN & Device Management > Developer App > Trust), and turn airplane mode off (offline, it doesn't open apps signed for development). Then run this again"
          return 1; } ;;
      *) echo "ios: the app didn't open on $1 (is it unlocked?), see ${log#"$root"/}"; return 1 ;;
    esac
    sleep 10
  done
  echo "$said" >> "$log"
  sleep 10
  xcrun devicectl device info processes --device "$1" --json-output "$evidence/.processes.json" > /dev/null 2>&1 || true
  if ! grep -qs "/$(basename "$device_app")/" "$evidence/.processes.json"; then
    echo "ios: the app closed within 10 seconds of opening on $1"
    crash_reports "$1"
    return 1
  fi
}
# the app's crash reports on the real device $1
crashes() {
  xcrun devicectl device info files --device "$1" --domain-type systemCrashLogs --json-output "$evidence/.files.json" > /dev/null 2>&1 || return 0
  EXE=$exe node -e 'for (const f of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).result.files || [])
    if (f.relativePath.startsWith(process.env.EXE + "-") && f.relativePath.endsWith(".ips")) console.log(f.relativePath)' "$evidence/.files.json"
}
# the ones that weren't there before launch_check join the evidence: the app crashed during the checks
crash_reports() {
  new=$(crashes "$1" | grep -v -x -F -f "$evidence/.crashes-$1" || true)
  [ -n "$new" ] || return 0
  mkdir -p "$evidence/crashes"
  for c in $new; do
    xcrun devicectl device copy from --device "$1" --domain-type systemCrashLogs --source "$c" --destination "$evidence/crashes/$c" > /dev/null 2>&1 || true
  done
  echo "ios: the app crashed on $1 during the checks: $(echo "$new" | wc -l | tr -d ' ') crash reports in ${evidence#"$root"/}/crashes"
  status=1
}

# a running emulator's adb serial: of the AVD named in $1 if one is, else of the kind in $2 (phone or tablet) if given
running_emulator() {
  for d in $("$adb" devices | awk 'NR > 1 && $2 == "device" && /^emulator-/ { print $1 }'); do
    if [ -n "$1" ]; then
      [ "$("$adb" -s "$d" emu avd name 2> /dev/null | head -n 1 | tr -d '\r')" = "$1" ] || continue
    elif [ -n "${2:-}" ]; then
      [ "$(kind_of "$(device_width "$d")")" = "$2" ] || continue
    fi
    echo "$d"; return
  done
}

# a screen's smallest width in dp: 600 and up is a tablet
kind_of() { if [ "${1:-0}" -ge 600 ]; then echo tablet; else echo phone; fi; }
device_width() {
  "$adb" -s "$1" shell 'wm size; wm density' 2> /dev/null | tr -d '\r' | awk -F': ' '
    /Physical size/ { split($2, s, "x"); w = s[1] + 0 < s[2] + 0 ? s[1] : s[2] } /Physical density/ { d = $2 }
    END { if (d) print int(w * 160 / d) }'
}
# the screen density (dpi) of the Android device $1: the one set for it, else its own
device_density() {
  "$adb" -s "$1" shell 'wm size; wm density' 2> /dev/null | tr -d '\r' | awk -F': ' '/Override density/ { o = $2 } /Physical density/ { p = $2 } END { print o ? o : p }'
}
avd_home=${ANDROID_AVD_HOME:-${ANDROID_USER_HOME:-$HOME/.android}/avd}
# an AVD's folder: its .ini names it (an AVD can be renamed, and keep its folder), else <name>.avd
avd_dir() { d=$(sed -n 's/^path=//p' "$avd_home/$1.ini" 2> /dev/null | head -n 1); echo "${d:-$avd_home/$1.avd}"; }
# a temporary AVD with the settings of AVD $1 (not its data), in $tavd, for a part of the flows after the first
temp_avd() {
  tavd="amk_part_${part_k}_$$_$(printf %s "$1" | tr -c 'A-Za-z0-9._-' _)"
  [ -f "$(avd_dir "$1")/config.ini" ] && mkdir -p "$avd_home/$tavd.avd" || return 1
  temps="$temps avd:$tavd"
  grep -v -E '^(avd\.ini\.displayname|AvdId|avd\.id|fastboot\.)' "$(avd_dir "$1")/config.ini" > "$avd_home/$tavd.avd/config.ini"
  printf 'avd.ini.displayname=%s\nAvdId=%s\n' "$tavd" "$tavd" >> "$avd_home/$tavd.avd/config.ini"
  printf 'avd.ini.encoding=UTF-8\npath=%s\npath.rel=avd/%s.avd\ntarget=%s\n' "$avd_home/$tavd.avd" "$tavd" \
    "$(sed -n 's/^target=//p' "$avd_home/$1.ini" 2> /dev/null | head -n 1)" > "$avd_home/$tavd.ini"
}
# a temporary simulator of the same type and iOS version as simulator $1, in $taken, for a part after the first
temp_simulator() {
  like=$(xcrun simctl list devices available -j | UDID=$1 node -e '
    for (const [rt, ds] of Object.entries(JSON.parse(require("fs").readFileSync(0, "utf8")).devices))
      for (const d of ds) if (d.udid === process.env.UDID) console.log(d.deviceTypeIdentifier, rt);')
  [ -n "$like" ] || return 1
  taken=$(xcrun simctl create "amk part $part_k of $part_n ($$)" $like) && [ -n "$taken" ] || return 1
  temps="$temps ios:$taken"
}
# waits until adb no longer lists the emulator $1 (up to $2 seconds): it has stopped, or is about to
gone() { tries=0; while [ -n "$(running_emulator "$1" 2> /dev/null || true)" ] && [ "$tries" -lt "$2" ]; do tries=$((tries + 1)); sleep 1; done; }
# deletes the temporary devices this run made: their data goes with them
drop_temps() {
  for t in $temps; do
    case $t in
      ios:*) xcrun simctl shutdown "${t#ios:}" > /dev/null 2>&1 || true; xcrun simctl delete "${t#ios:}" > /dev/null 2>&1 || true ;;
      avd:*)
        n=${t#avd:}
        s=$(running_emulator "$n" 2> /dev/null || true)
        [ -z "$s" ] || "$adb" -s "$s" emu kill > /dev/null 2>&1 || true
        gone "$n" 30
        # an emulator can hold its files for a moment after adb lets it go (on Windows, a file in use can't be deleted)
        tries=0
        until rm -rf "${avd_home:?}/$n.avd" "$avd_home/$n.ini" 2> /dev/null && [ ! -e "$avd_home/$n.avd" ] || [ "$tries" -ge 5 ]; do
          tries=$((tries + 1)); sleep 2
        done ;;
    esac
  done
  temps=""
}
# the same for an emulator that isn't running, from its config.ini
avd_width() {
  awk -F' *= *' '$1 == "hw.lcd.width" { w = $2 } $1 == "hw.lcd.height" { h = $2 } $1 == "hw.lcd.density" { d = $2 }
    END { if (d) print int((w + 0 < h + 0 ? w : h) * 160 / d) }' \
    "$(avd_dir "$1")/config.ini" 2> /dev/null || true
}
# the emulators of the kind $1 (phone or tablet), best first: the running ones, then the others
emulators() {
  {
    for d in $("$adb" devices | awk 'NR > 1 && $2 == "device" && /^emulator-/ { print $1 }'); do
      [ "$(kind_of "$(device_width "$d")")" != "$1" ] || "$adb" -s "$d" emu avd name 2> /dev/null | head -n 1 | tr -d '\r'
    done
    for a in $avds; do [ "$(kind_of "$(avd_width "$a")")" != "$1" ] || echo "$a"; done
  } | awk 'NF && !seen[$0]++'
}
# an Android device of the kind $1 that this run holds, in $taken (its serial): the device ($2, an adb serial) or
# emulator ($3) named for it, once it's free; else the first free emulator of that kind, running or not; else the
# best one, once it's free. Empty when there's none of that kind. An emulator is claimed by its name, however named
take_android() {
  taken="" pick=""
  if [ "$part_k" -gt 1 ]; then
    src=$3
    if [ -n "$2" ]; then
      case $2 in
        emulator-*) src=$("$adb" -s "$2" emu avd name 2> /dev/null | head -n 1 | tr -d '\r') ;;
        *) echo "android: part $part of the flows runs on a copy of the device, which works only for an emulator, not $2"; return 1 ;;
      esac
    fi
    [ -n "$src" ] || src=$(emulators "$1" | head -n 1)
    [ -n "$src" ] || return 0
    temp_avd "$src" || { echo "android: couldn't copy emulator $src for part $part of the flows"; return 1; }
    taken=$(start_emulator "$tavd") || { echo "android: the copy of emulator $src for part $part of the flows didn't start"; return 1; }
    # a new emulator's first boot drops its adb connection during flows ("device offline"), however long it's left;
    # started again, it doesn't (measured: 5 of 6 runs failed on first boots, 6 of 6 passed after a restart). It's
    # stopped through its console, as adb itself can be offline then, and started again
    android_ready "$taken" || { echo "android: the copy of emulator $src for part $part of the flows didn't start"; return 1; }
    "$adb" -s "$taken" emu kill > /dev/null 2>&1 || true
    gone "$tavd" 60
    taken=$(start_emulator "$tavd") || { echo "android: the copy of emulator $src for part $part of the flows didn't start again"; return 1; }
    claim "android-avd-$tavd" "$taken" || true
    echo "android: part $part of the flows runs on a temporary copy of emulator $src, deleted afterwards"
    return 0
  fi
  if [ -n "$2" ]; then
    key=android-$2
    case $2 in emulator-*) key=android-avd-$("$adb" -s "$2" emu avd name 2> /dev/null | head -n 1 | tr -d '\r') ;; esac
    claim_wait "$key" "$2" "$2" || return 1
    taken=$2
    return 0
  fi
  if [ -n "$3" ]; then
    echo "$avds" | grep -qxF "$3" || { echo "android: there's no emulator named $3 (see: emulator -list-avds)"; return 1; }
    names=$3
  else
    names=$(emulators "$1")
  fi
  [ -n "$names" ] || return 0
  first=$(echo "$names" | head -n 1)
  if [ -z "$3" ]; then
    for n in $names; do claim "android-avd-$n" "$(running_emulator "$n")" && { pick=$n; break; }; done
    [ -z "$pick" ] || [ "$pick" = "$first" ] || echo "android: emulator $first is in use by $(holder "android-avd-$first"), so checking on $pick"
  fi
  [ -n "$pick" ] || { claim_wait "android-avd-$first" "$(running_emulator "$first")" "emulator $first" || return 1; pick=$first; }
  taken=$(running_emulator "$pick")
  # one that isn't running starts once the build is done (boot_android): booting while Gradle builds can starve a
  # 16 GB machine of memory, and the build needs only its CPU type, which its settings hold
  [ -n "$taken" ] || taken="avd:$pick"
}
# starts the AVD $1 and prints its serial once adb sees it (up to 5 minutes)
start_emulator() {
  # --cold-boot: not from its snapshot, which keeps whatever filled or broke it (an app that won't install for space)
  set -- "$1" -no-snapshot-save -no-boot-anim
  [ "$cold" = 0 ] || set -- "$@" -no-snapshot-load
  # in a process group of its own, so stopping this run (Ctrl-C, or a tool ending what it started) leaves it running:
  # setsid where there is one (Linux), else job control (macOS's sh)
  if command -v setsid > /dev/null 2>&1; then setsid nohup "$sdk/emulator/emulator" -avd "$@" > /dev/null 2>&1 &
  else (set -m; nohup "$sdk/emulator/emulator" -avd "$@" > /dev/null 2>&1 &); fi
  tries=0
  until serial=$(running_emulator "$1") && [ -n "$serial" ]; do
    tries=$((tries + 1))
    [ "$tries" -le 150 ] || return 1
    sleep 2
  done
  echo "$serial"
}
# the CPU type of emulator $1, from its settings, so it needn't run for the build to know it; else this machine's
avd_abi() {
  dir=${ANDROID_AVD_HOME:-${ANDROID_USER_HOME:-$HOME/.android}/avd}
  conf=$(sed -n 's/^path=//p' "$dir/$1.ini" 2> /dev/null | tr -d '\r' | head -n 1)
  [ -f "$conf/config.ini" ] || conf=$dir/$1.avd
  a=$(sed -n 's/^abi\.type *= *//p' "$conf/config.ini" 2> /dev/null | tr -d '\r' | head -n 1)
  [ -n "$a" ] || case $(uname -m) in arm64 | aarch64) a=arm64-v8a ;; *) a=x86_64 ;; esac
  echo "$a"
}
# the emulators this run took that weren't running, started now that the build is done
boot_android() {
  for v in device tablet; do
    eval "d=\${$v}"
    case $d in avd:*)
      echo "android: starting emulator ${d#avd:}"
      s=$(start_emulator "${d#avd:}") || { echo "android: emulator ${d#avd:} didn't start"; return 1; }
      eval "$v=\$s" ;;
    esac
  done
}

# waits for the Android device $1 to finish starting, for up to 5 minutes
# installs the build on $1, or prints why it didn't. An emulator with the app signed with another key (an earlier
# build of another kind) gets it removed first, with its data: a phone's app and data are left alone
install_on() {
  # a release build replaces a debug build there: the next --debug installs that again
  rm -f "$root/.amk/debug-android-$(printf %s "$1" | tr -c 'A-Za-z0-9._-' _)"
  out=$("$adb" -s "$1" install -r "$apk" 2>&1) && return 0
  case "$1 $out" in
    emulator-*INSTALL_FAILED_UPDATE_INCOMPATIBLE* | emulator-*"signatures do not match"*)
      echo "android: $1 had the app signed with another key: removing it there (an emulator) and installing again" >&2
      "$adb" -s "$1" uninstall "$app_id" > /dev/null 2>&1 || true
      out=$("$adb" -s "$1" install -r "$apk" 2>&1) && return 0 ;;
    emulator-*INSUFFICIENT_STORAGE*)
      echo "android: $1 is out of storage: removing the app and its test app there (an emulator) and installing again" >&2
      "$adb" -s "$1" uninstall "$app_id" > /dev/null 2>&1 || true
      "$adb" -s "$1" uninstall "$app_id.test" > /dev/null 2>&1 || true
      out=$("$adb" -s "$1" install -r "$apk" 2>&1) && return 0
      out="$out (still out of storage: wipe its data in Android Studio's Device Manager, or check again with --cold-boot)" ;;
  esac
  printf '%s\n' "$out" | grep -v '^\s*$' | tail -n 1
  return 1
}
android_ready() {
  tries=0
  # started, and its package service answering (an install right after boot_completed can fail on a busy machine)
  until [ "$("$adb" -s "$1" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ] &&
    "$adb" -s "$1" shell pm path android 2> /dev/null | grep -q package:; do
    tries=$((tries + 1))
    [ "$tries" -le 100 ] || return 1
    sleep 3
  done
}

android_build() { (cd android && SENTRY_DISABLE_AUTO_UPLOAD=true ./gradlew "assemble${variant}Release" --no-daemon -q "$@") > "$evidence/android-build.log" 2>&1; }
android() {
  [ "$build_only" = 1 ] || command -v maestro > /dev/null || { echo "android: Maestro isn't installed (https://maestro.dev)"; status=1; return; }
  same_api android || { status=1; return; }
  step android "$([ "$no_build" = 1 ] && echo devices || echo build)"
  sdk=$(sdk_dir)
  # Gradle finds the SDK through it too: an AI tool started from the Dock or a menu doesn't load the shell's profile
  [ -n "${ANDROID_HOME:-}" ] || export ANDROID_HOME="$sdk"
  adb="$sdk/platform-tools/adb"
  # install's device: one adb lists (a phone, a running emulator), else an emulator's name
  if [ -n "$device_arg" ]; then
    if "$adb" devices 2> /dev/null | grep -q "^$device_arg[[:space:]]"; then AMK_ANDROID_DEVICE=$device_arg; else AMK_ANDROID_AVD=$device_arg; fi
  fi
  # Expo apps without native folders in git: generate android/ first
  if [ "$no_build" = 0 ] && ! sh scripts/amk/prebuild.sh android > "$evidence/prebuild-android.log" 2>&1; then
    echo "android: expo prebuild FAILED, see ${evidence#"$root"/}/prebuild-android.log"; status=1; return
  fi
  # apps with product flavors: check one, the first in build.gradle unless --flavor names another
  if [ -z "$flavor" ]; then
    code=0
    flavors=$(node scripts/amk/android-flavors.js) || code=$?
    case $code in
      0) ;;
      2) echo "android: the app has several flavor dimensions; name the variant with --flavor (for example devFree)"; status=1; return ;;
      *) echo "android: couldn't read the product flavors from build.gradle (see the error above)"; status=1; return ;;
    esac
    flavor=$(echo "$flavors" | head -n 1)
    [ -z "$flavor" ] || echo "android: checking the \"$flavor\" flavor (the app has: $(echo $flavors)); --flavor <name> checks another"
  fi
  variant=$(printf %s "$flavor" | awk '{ print toupper(substr($0, 1, 1)) substr($0, 2) }')
  device="" tablet=""
  if [ "$build_only" = 1 ]; then
    # no device to ask: emulators run this machine's CPU type
    case $(uname -m) in arm64 | aarch64) abi=arm64-v8a ;; *) abi=x86_64 ;; esac
  else
    # --no-build: a build to check, before waiting for a device that's in use
    if [ "$no_build" = 1 ] && [ "$installed" = 0 ] && [ -z "$(apks release)" ]; then
      echo "android: there's no build to check yet: run sh scripts/amk/verify.sh build first"; status=1; return
    fi
    # the devices first: the build only needs the CPU type, and emulators boot while Gradle builds.
    # The flows clear the app's data, so a phone plugged in over USB is used only when AMK_ANDROID_DEVICE names it
    screens=$(screens_for android)
    [ -n "$screens" ] || { echo "android: none of the app's screens is $only$(capped)"; return; }
    # --debug and --installed put the app on one device: phone screens only, said before anything is built
    if [ "$installed" = 1 ]; then
      phones=$(echo "$screens" | grep '^phone-' || true)
      [ -n "$phones" ] || { echo "android: --debug and --installed check phone screens only: run without them for" $screens "(a release build)"; status=1; return; }
      [ "$phones" = "$screens" ] || echo "android: --debug and --installed check phone screens only; tablets need a run without them (a release build)"
      screens=$phones
    fi
    echo "android: checking" $screens
    avds=$("$sdk/emulator/emulator" -list-avds 2> /dev/null || true)
    if echo "$screens" | grep -q '^phone-'; then
      take_android phone "${AMK_ANDROID_DEVICE:-}" "${AMK_ANDROID_AVD:-}" || { status=1; return; }
      # only tablet emulators: one of them
      [ -n "$taken" ] || take_android tablet "" "" || { status=1; return; }
      device=$taken
      if [ -z "$device" ]; then
          phone=$("$adb" devices | awk 'NR > 1 && $2 == "device" { print $1; exit }')
          echo "android: no emulator found (create one in Android Studio)"
          [ -z "$phone" ] || echo "  or check on the phone $phone, which clears the app's data on it: AMK_ANDROID_DEVICE=$phone sh scripts/amk/verify.sh android"
          status=1; return
      fi
      case $device in
        emulator-*) echo "android: checking on $device" ;;
        avd:*) echo "android: checking on emulator ${device#avd:}$([ "$no_build" = 1 ] || echo ', which starts once the build is done')" ;;
        *) echo "android: checking on the phone $device; the flows clear the app's data on it" ;;
      esac
    fi
    if echo "$screens" | grep -q '^tablet-'; then
      take_android tablet "${AMK_ANDROID_TABLET:-}" "${AMK_ANDROID_TABLET_AVD:-}" || { status=1; return; }
      tablet=$taken
      [ -n "$tablet" ] || echo "android: the app runs on tablets, but there's no tablet emulator, so tablets aren't checked (create one in Android Studio: Device Manager > Tablet, or set AMK_ANDROID_TABLET_AVD)"
      [ "$tablet" != "$device" ] || tablet="" # only tablet emulators: the one in use is checked as the phone
      case $tablet in
        "") ;;
        emulator-*) echo "android: tablets on $tablet" ;;
        avd:*) echo "android: tablets on emulator ${tablet#avd:}$([ "$no_build" = 1 ] || echo ', which starts once the build is done')" ;;
        *) echo "android: tablets on $tablet; the flows clear the app's data on it" ;;
      esac
    fi
    [ -n "$device$tablet" ] || return
    first=${device:-$tablet}
    case $first in
      avd:*) abi=$(avd_abi "${first#avd:}") ;;
      *)
        # an emulator that has just started (another one starting too) may not answer for a moment
        tries=0
        until abi=$("$adb" -s "$first" shell getprop ro.product.cpu.abi 2> /dev/null | tr -d '\r') && [ -n "$abi" ]; do
          tries=$((tries + 1))
          [ "$tries" -le 30 ] || { echo "android: device $first isn't connected (see: adb devices)"; status=1; return; }
          sleep 2
        done ;;
    esac
  fi
  # one build of this project at a time; a check without its own build waits for one that's under way
  claim_wait "build-android-$project" "" "the Android build of this project" || { status=1; return; }
  fresh=0
  if [ "$no_build" = 0 ]; then
    stamp=$(build_stamp "$variant $abi") || stamp=""
    if same_build android "$stamp" && [ -n "$(apks release)" ]; then
      echo "android: nothing the app is built from changed since the last check build: checking that one (AMK_REBUILD=1 builds anyway)"
      fresh=1
    fi
  fi
  if [ "$no_build" = 0 ] && [ "$fresh" = 0 ]; then
    # native code for that CPU type only, as run-android --active-arch-only does: much faster than all four. Android
    # Studio's own setting for building for one device holds also in apps that list their CPU types in abiFilters; it
    # would mark the APK test-only, which adb won't install, so it's said it isn't
    set -- -PreactNativeArchitectures="$abi" -Pandroid.injected.build.abi="$abi" -Pandroid.injected.testOnly=false
    # signed with the project's debug key, so the check build installs whatever key its real release needs
    if [ -f android/app/debug.keystore ]; then
      keystore=$(cd android/app && { pwd -W 2> /dev/null || pwd; })/debug.keystore # pwd -W: a Windows path in Git Bash
      set -- "$@" -Pandroid.injected.signing.store.file="$keystore" -Pandroid.injected.signing.store.password=android \
        -Pandroid.injected.signing.key.alias=androiddebugkey -Pandroid.injected.signing.key.password=android
    fi
    # a check build isn't a release: its mapping files and debug symbols stay off the crash reporters
    set -- "$@" --init-script "$(cd scripts/amk && { pwd -W 2> /dev/null || pwd; })/no-symbol-upload.gradle"
    # Gradle would count the JavaScript bundled for the other API (mock or real) as up to date: it's bundled again
    # (React Native's Gradle plugin puts it in generated/*/react/<variant>/, before 0.71 in createBundle<Variant>JsAndAssets/).
    # And each build bundles it afresh: a file an earlier build left there (CodePush's CodePushHash) fails the next with
    # "Duplicate resources"
    rm -rf android/app/build/generated/assets/react android/app/build/generated/res/react
    if [ "$(cat "$root/.amk/last-build-android" 2> /dev/null || echo real)" != "$api" ]; then
      rm -rf android/app/build/generated/assets/createBundle* android/app/build/generated/res/createBundle*
    fi
    deps_copy
    rm -f "$root/.amk/last-build-stamp-android"
    ok=1
    android_build "$@" || ok=0
    # files an earlier build left behind fail it with "Duplicate resources" until a clean
    if [ "$ok" = 0 ] && grep -q 'Duplicate resources' "$evidence/android-build.log"; then
      echo "android: the build failed on files an earlier build left (Duplicate resources): cleaning it and building again"
      (cd android && ./gradlew clean --no-daemon -q) > "$evidence/android-clean.log" 2>&1 || true
      ok=1
      android_build "$@" || ok=0
    fi
    if [ "$ok" = 0 ]; then
      echo "android: release build FAILED, see ${evidence#"$root"/}/android-build.log"; build_errors "$evidence/android-build.log"; status=1; return
    fi
    built_api android
    [ -z "$stamp" ] || echo "$stamp" > "$root/.amk/last-build-stamp-android"
  fi
  unclaim "build-android-$project"
  [ "$build_only" = 0 ] || { echo "android: release build done"; return; }
  if [ "$installed" = 1 ]; then
    tablet=""
    if [ "$debug" = 1 ]; then debug_app android "$device" || { status=1; return; }
    else
      boot_android || { status=1; return; }
      android_ready "$device" || { echo "android: $device didn't finish starting (see: adb devices)"; status=1; return; }
    fi
    metro_ready android || { status=1; return; }
    if [ "$debug" = 1 ]; then app_id=$debug_id; else app_id=$(installed_id android "$device") || { status=1; return; }; fi
  else
    # apps that split APKs by CPU type get one per type: take this device's, else the universal one
    apks=$(apks release)
    [ -n "$apks" ] || { echo "android: there's no build to check yet: run sh scripts/amk/verify.sh build first"; status=1; return; }
    apk=$(echo "$apks" | grep -e "-$abi-" | head -n 1)
    [ -n "$apk" ] || apk=$(echo "$apks" | grep universal | head -n 1)
    [ -n "$apk" ] || apk=$(echo "$apks" | head -n 1)
    # the app ID from the built APK, which includes flavor suffixes such as .dev
    aapt2="$(ls -d "$sdk"/build-tools/*/ 2> /dev/null | sort -V | tail -n 1)aapt2"
    app_id=$("$aapt2" dump badging "$apk" 2> /dev/null | sed -n "s/^package: name='\([^']*\)'.*/\1/p")
    [ -n "$app_id" ] || app_id=$(sed -n 's/.*applicationId *=\{0,1\} *"\([^"]*\)".*/\1/p' android/app/build.gradle* | head -n 1)
    step android installing
    boot_android || { status=1; return; }
    if [ -n "$device" ]; then
      android_ready "$device" || { echo "android: $device didn't finish starting (see: adb devices)"; status=1; return; }
      why=$(install_on "$device") || { echo "android: the app didn't install on $device: $why"; status=1; return; }
    fi
    if [ -n "$tablet" ]; then
      if ! android_ready "$tablet"; then echo "android: $tablet didn't finish starting, so tablets aren't checked"; tablet=""
      elif ! why=$(install_on "$tablet"); then
        echo "android: the app didn't install on the tablet $tablet ($why), so tablets aren't checked"; tablet=""
      fi
    fi
  fi
  if [ "$install_only" = 1 ]; then
    echo "android: installed on $device: the check build (a release build signed with the debug key, with no crash report or source map uploads)"; return
  fi
  for d in $device $tablet; do
    # system "isn't responding" pop-ups (common on busy emulators) cover the app and fail flows; app crashes still fail
    # them. Emulators only: the setting is device-wide and stays, so a phone keeps showing them. An emulator that
    # dozed off gives black screenshots: its screen stays on, and wakes, unlocked
    case $d in emulator-*)
      "$adb" -s "$d" shell settings put global hide_error_dialogs 1
      "$adb" -s "$d" shell svc power stayon true > /dev/null 2>&1 || true
      "$adb" -s "$d" shell input keyevent KEYCODE_WAKEUP > /dev/null 2>&1 || true
      "$adb" -s "$d" shell wm dismiss-keyguard > /dev/null 2>&1 || true
      # stayon holds only while the emulator reports being plugged in, which it doesn't always: a screen timeout of
      # 30 minutes, put back at the end
      was=$("$adb" -s "$d" shell settings get system screen_off_timeout 2> /dev/null | tr -d '\r')
      case $was in '' | *[!0-9]*) ;; *) keep_back "t:$d=$was" ;; esac
      "$adb" -s "$d" shell settings put system screen_off_timeout 1800000 > /dev/null 2>&1 || true
      # online (a new emulator can start with Wi-Fi off, a stopped flow can leave airplane mode on), and upright: a run
      # stopped during a landscape check leaves it turned, and every flow after would start turned
      "$adb" -s "$d" shell 'cmd connectivity airplane-mode disable; svc wifi enable; svc data enable; settings put system user_rotation 0' > /dev/null 2>&1 || true
      large_text emulator "$d"; dark_mode emulator "$d" ;;
    *) large_text real "$d"; dark_mode real "$d" ;;
    esac
    "$adb" -s "$d" shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null 2>&1 || true
  done
  check_screens android "$device" "$tablet" "$app_id" $screens
}

# both release builds at the same time, each in its own log; the --no-build checks on each device come after
build() {
  build_only=1
  # once, before both builds start
  deps_copy
  ios_pid=""
  if [ "$(uname -s)" = Darwin ]; then
    (trap release EXIT; ios; finish ios; exit $status) > "$evidence/build-ios.out" 2>&1 &
    ios_pid=$!
  fi
  (trap release EXIT; android; finish android; exit $status) > "$evidence/build-android.out" 2>&1 &
  android_pid=$!
  [ -z "$ios_pid" ] || wait "$ios_pid" || status=1
  wait "$android_pid" || status=1
  cat "$evidence"/build-*.out
}

# Checking every device at the same time, one subagent each, is faster where the machine has room: about 20 GB of
# memory for four devices and both builds, and Maestro 2.6 or later, which runs several devices at once
plan() {
  set -- $(node -e 'const os = require("os"), fs = require("fs"), s = fs.statfsSync(".");
    console.log(Math.round(os.totalmem() / 2 ** 30), Math.round(s.bavail * s.bsize / 2 ** 30))')
  mem=$1
  case ${AMK_MEMORY_GB:-x} in *[!0-9]*) ;; *) mem=$AMK_MEMORY_GB ;; esac
  case ${AMK_DISK_GB:-x} in *[!0-9]*) ;; *) set -- "$1" "$AMK_DISK_GB" ;; esac
  have="$mem GB of memory, $2 GB free disk, Maestro $(maestro_version)"
  # the devices to check, phones first and the platforms mixed, so a round of two has one of each
  # (each platform's screens are read first: grep -q stops reading at its first match, and a writer still going then
  # says "Broken pipe")
  checks="" ios_screens="" android_screens=$(screens_for android)
  [ "$(uname -s)" != Darwin ] || ios_screens=$(screens_for ios)
  for kind in phone tablet; do
    if echo "$ios_screens" | grep -q "^$kind-"; then checks="$checks ios:$kind"; fi
    if echo "$android_screens" | grep -q "^$kind-"; then checks="$checks android:$kind"; fi
  done
  n=$(echo $checks | wc -w | tr -d ' ')
  # a device under test takes about 6 GB (a simulator or an emulator with Maestro: an iPhone simulator and a phone
  # emulator at once measured 11 GB), and macOS and the rest about 4 GB: 2 devices at once from 16 GB, 4 from 28 GB
  slots=$(( (mem - 4) / 6 ))
  case ${AMK_DEVICES:-x} in *[!0-9]*) ;; *) slots=$AMK_DEVICES ;; esac
  why=""
  case ${AMK_PARALLEL:-} in
    0) why="AMK_PARALLEL=0" ;;
    1) [ "$slots" -ge "$n" ] || slots=$n ;;
    *)
      if [ "$slots" -lt 2 ]; then why=${AMK_DEVICES:+AMK_DEVICES=$AMK_DEVICES}; why=${why:-it needs 16 GB of memory}; fi
      [ "$2" -ge 20 ] || why="${why:+$why and }it needs 20 GB free disk"
      maestro_at_least 2.6.0 || why="${why:+$why and }it needs Maestro 2.6 or later" ;;
  esac
  # room for more devices than kinds: each kind's flows split into parts, each part on a device of its own
  # A part's device is one more: about 6 GB for a simulator, 8 GB for an emulator (measured with 4 GB of guest memory),
  # so parts need room for every kind's devices at once; AMK_DEVICES says how many outright
  flows=$(flow_files | grep -c . || true)
  parts=1
  if [ "$slots" -gt "$n" ] && [ "$flows" -ge 2 ]; then
    parts=$((slots / n))
    case ${AMK_DEVICES:-x} in
      *[!0-9]*)
        per=0
        for c in $checks; do case $c in ios:*) per=$((per + 6)) ;; *) per=$((per + 8)) ;; esac; done
        [ "$parts" -le $(( (mem - 4) / per )) ] || parts=$(( (mem - 4) / per )) ;;
    esac
    [ "$parts" -le "$flows" ] || parts=$flows
    [ "$parts" -ge 1 ] || parts=1
  fi
  [ "$n" -ge 2 ] || [ "$parts" -ge 2 ] || why="there's one device to check"
  # a subagent runs each command in a shell of its own: it has .amk/devices and the session's environment, not a device
  # named on this command line alone. The commands stay plain, as unattended runs allow them
  run="sh scripts/amk/verify.sh"
  named=""
  for v in AMK_IOS_DEVICE AMK_IOS_TABLET AMK_ANDROID_DEVICE AMK_ANDROID_AVD AMK_ANDROID_TABLET AMK_ANDROID_TABLET_AVD; do
    eval "x=\${$v:-}"
    case " ${from_file:-} " in *" $v "*) continue ;; esac
    [ -z "$x" ] || named="$named${named:+, }$v=$x"
  done
  [ -z "$named" ] || echo "plan: if $named was named for this command only, the commands below don't get it: put it in .amk/devices (a line each)"
  if [ -n "$why" ]; then
    echo "plan: $have: one device at a time ($why; AMK_PARALLEL=1 overrides)"
    echo "  $run all${args:+ $args}"
    return
  fi
  # one command per device, a kind's parts next to each other. A real iPhone, iPad or phone can't be copied for a
  # part, so it runs all its flows
  jobs=""
  for c in $checks; do
    p=$parts
    case $c in
      ios:phone) [ -z "${AMK_IOS_DEVICE:-}" ] || [ -n "$(simulators iPhone "$AMK_IOS_DEVICE")" ] || p=1 ;;
      ios:tablet) [ -z "${AMK_IOS_TABLET:-}" ] || [ -n "$(simulators iPad "$AMK_IOS_TABLET")" ] || p=1 ;;
      android:phone) case ${AMK_ANDROID_DEVICE:-emulator-} in emulator-*) ;; *) p=1 ;; esac ;;
      android:tablet) case ${AMK_ANDROID_TABLET:-emulator-} in emulator-*) ;; *) p=1 ;; esac ;;
    esac
    i=1
    while [ "$i" -le "$p" ]; do
      cmd="$run ${c%:*} --no-build --screens ${c#*:}"
      [ "$p" = 1 ] || cmd="$cmd --part $i/$p"
      jobs="$jobs$cmd${args:+ $args}
"
      i=$((i + 1))
    done
  done
  total=$(printf %s "$jobs" | grep -c .)
  rounds=$(( (total + slots - 1) / slots ))
  if [ "$rounds" -gt 1 ]; then echo "plan: $have: $slots devices at a time, in $rounds rounds"
  elif [ "$parts" -gt 1 ]; then echo "plan: $have: check on $total devices at the same time, each kind's flows in parts"
  else echo "plan: $have: check the $n devices at the same time"; fi
  echo "  1. sh scripts/amk/verify.sh quick${args:+ $args}"
  echo "  2. $run build${args:+ $args}"
  r=1
  while [ "$r" -le "$rounds" ]; do
    if [ "$rounds" = 1 ]; then echo "  3. at the same time, each in its own subagent (m-device-checker), which checks its screenshots and reports:"
    elif [ "$r" = 1 ]; then echo "  3. round 1 of $rounds, at the same time, each in its own subagent (m-device-checker), which checks its screenshots and reports:"
    else echo "  $((r + 2)). round $r of $rounds, once round $((r - 1)) has reported, the same way:"; fi
    printf %s "$jobs" | sed -n "$(( (r - 1) * slots + 1 )),$(( r * slots ))p" | sed 's/^/     /'
    r=$((r + 1))
  done
  [ "$(uname -s)" = Darwin ] || echo "  iOS isn't checked here: it needs a Mac with Xcode"
}

# a part beyond the flows (more parts than flows) has nothing to check: no build, and no device made for it
if [ -n "$part" ] && [ -z "$(flow_files)" ]; then
  case $mode in ios | android | all) echo "verify: part $part has no flows: there are fewer flows than parts"; exit 0 ;; esac
fi

# a build that runs out of disk halfway (Xcode, Gradle and simulators fill disks) wastes the whole run: stop before it.
# Not in CI, where a machine lasts one run
case $mode in ios | android | all | build)
  if [ "$no_build" = 0 ] && [ -z "${CI:-}" ]; then
    free=$(node -e 'const s = require("fs").statfsSync("."); console.log(Math.floor(s.bavail * s.bsize / 2 ** 30))')
    case ${AMK_DISK_GB:-x} in *[!0-9]*) ;; *) free=$AMK_DISK_GB ;; esac
    need=5 what="a release build needs about 5"
    # a first iOS build (no pods or no build folder yet) downloads pods and Hermes and boots a simulator: about 6 GB measured
    if [ "$mode" != android ] && [ "$(uname -s)" = Darwin ] && { [ ! -d ios/Pods ] || [ ! -d ios/DerivedData ]; }; then
      need=8 what="a first iOS build (pods, Hermes and a simulator) needs about 8"
    fi
    if [ "$free" -lt "$need" ]; then
      echo "verify: only $free GB of disk is free here, and $what. Free some (Xcode's DerivedData, simulators and emulators you don't use, Gradle's caches), then run it again"
      exit 1
    fi
  fi ;;
esac

# the test backend and account the team's env command points the app at (.amk-test): before a build, or a debug or
# installed check (their JavaScript is the folder's as it is), put back at the end of the run, or by the next run when
# this one is stopped. Its first line names it, on the build and in the report
case $mode in ios | android | all | build)
  env_cmd=$(test_cmd env)
  if [ -n "$env_cmd" ] && { [ "$no_build" = 0 ] || [ "$installed" = 1 ]; }; then
    keep_back e:env
    if test_run env "$env_cmd apply"; then
      env_name="${tc_first:-as set by the env command of .amk-test}"
      echo "verify: test environment: $env_name"
    else
      echo "verify: .amk-test's env command failed (\"$env_cmd apply\"): ${tc_said:-exit $tc_rc}. Its output: ${evidence#"$root"/}/test-commands.log"
      exit 1
    fi
  fi ;;
esac

case $mode in
  quick) quick; finish quick ;;
  ios) ios; finish ios ;;
  android) android; finish android ;;
  all) quick; finish quick; ios; finish ios; android; finish android ;;
  build) build ;;
  plan) plan; exit 0 ;;
  approve) node scripts/amk/shots.js approve "$evidence"; exit $? ;;
  *) echo "verify: unknown mode $mode (quick, ios, android, all, build, plan, approve or install)"; exit 2 ;;
esac

# the run's report, from every screen checked so far: other devices, parts and rounds add theirs. First, the screenshots
# that differ from the approved ones, which the report lists too
case $mode in
  ios | android | all) [ -z "$(find "$evidence" -name .flows 2> /dev/null | head -n 1)" ] || node scripts/amk/shots.js compare "$evidence" || true
    if [ -n "$(find "$evidence" -name .flows 2> /dev/null | head -n 1)" ] && node scripts/amk/report.js "$evidence" > /dev/null 2>&1; then
      echo "Report: ${evidence#"$root"/}/report.md (each flow's result, why one failed, and its screenshots)"
    fi
    if [ "$failed" = 0 ] && find "$evidence" -name .flows -exec cat {} + 2> /dev/null | awk -F '\t' '$2 == "failed" { f = 1 } END { exit !f }'; then
      echo "After a fix to flows only: the same command with --failed runs those again, without a build when nothing the app is built from changed"
    fi ;;
esac
case $mode in
  quick) echo "Evidence: ${evidence#"$root"/}/ (the logs of each check)" ;;
  *) echo "Evidence: ${evidence#"$root"/}/ (open the screenshots: a tool saying 'passed' isn't proof)" ;;
esac
exit $status
