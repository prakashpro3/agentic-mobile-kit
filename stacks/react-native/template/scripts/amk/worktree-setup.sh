#!/bin/sh
# Makes this checkout ready to build. A new git worktree isn't: it has only the files git tracks, so node_modules,
# ios/Pods and the build folders are missing. First its own node_modules, then the iOS pods: pods made while
# node_modules was a link point outside the checkout, and break the build once node_modules is a real folder.
#   sh scripts/amk/worktree-setup.sh        node_modules, then the iOS pods (on a Mac)
#   sh scripts/amk/worktree-setup.sh pods   the iOS pods, only when they don't match this checkout (ios-build.sh and
#                                           release-build.sh run it before building)
set -eu
top=$(git rev-parse --show-toplevel 2> /dev/null) && cd "$top"

# the pods, installed when there are none, when they don't match ios/Podfile.lock (CocoaPods' own check, which
# otherwise fails the build minutes in), or when they point outside this folder
pods() {
  [ "$(uname -s)" = Darwin ] && [ -f ios/Podfile ] || return 0
  why=""
  if [ ! -d ios/Pods ]; then why="there are none yet"
  elif ! cmp -s ios/Podfile.lock ios/Pods/Manifest.lock; then why="they don't match ios/Podfile.lock"
  elif [ -f ios/Pods/Pods.xcodeproj/project.pbxproj ] && node -e '
    const fs = require("fs"); const path = require("path");
    const text = fs.readFileSync("ios/Pods/Pods.xcodeproj/project.pbxproj", "utf8");
    const out = [...text.matchAll(/path = "?((?:\.\.\/)+[^";]*node_modules[^";]*)/g)]
      .some(m => !path.resolve("ios/Pods", m[1]).startsWith(process.cwd() + path.sep));
    process.exit(out ? 0 : 1);'; then why="they point outside this folder (made while node_modules was a link)"
  fi
  [ -n "$why" ] || return 0
  if [ -L node_modules ]; then
    echo "worktree-setup: the iOS pods need installing ($why), but node_modules is a link, which pods mustn't be made against: run sh scripts/amk/worktree-setup.sh"
    return 1
  fi
  echo "worktree-setup: installing the iOS pods: $why"
  sh scripts/amk/pod-install.sh
  changed=$(git status --porcelain -- ios/Podfile.lock 'ios/*.xcodeproj/project.pbxproj' | awk '{ print $2 }' | tr '\n' ' ')
  [ -z "$changed" ] || echo "worktree-setup: the pod install changed ${changed% }: this machine's changes, unless ios/Podfile changed; leave them out of commits otherwise (git checkout -- <file> undoes one)"
}

if [ "${1:-}" = pods ]; then pods; exit; fi

# the kit's files the main checkout keeps out of git (its git hooks, skills, tool settings), which a worktree Claude
# Code or git made has none of: without them git runs no kit hooks here
node scripts/amk/specs.js kit-files | sed 's/^/worktree-setup: /' || true
# its own builds take some 20 GB on top of the main checkout's: said before one runs out of disk halfway
free=$(node -e 'const s = require("fs").statfsSync("."); console.log(Math.floor(s.bavail * s.bsize / 2 ** 30))' 2> /dev/null) || free=""
case ${AMK_DISK_GB:-x} in *[!0-9]*) ;; *) free=$AMK_DISK_GB ;; esac
if [ -n "$free" ] && [ "$free" -lt 25 ]; then
  echo "worktree-setup: only $free GB of disk is free, and this folder's own iOS and Android builds take about 20 GB more: free some (Xcode's DerivedData, simulators and emulators you don't use, Gradle's caches), or build in one folder at a time"
fi

# node_modules: a copy of the main checkout's when the dependencies are the same (sharing its disk space where the disk
# can), else its own install. A link (verify.sh quick makes one, for lint and tests) can't build the app: Metro and
# Xcode's bundle step don't follow it
main=$(cd "$(git rev-parse --git-common-dir 2> /dev/null || echo .git)/.." 2> /dev/null && pwd -P) || main=$(pwd -P)
same=1
for f in package.json package-lock.json yarn.lock pnpm-lock.yaml bun.lock bun.lockb; do
  { [ -f "$f" ] || [ -f "$main/$f" ]; } || continue
  # line endings aside: with Git for Windows' core.autocrlf, two checkouts of one file can differ in them only
  git diff --no-index --quiet --ignore-cr-at-eol -- "$main/$f" "$f" > /dev/null 2>&1 || same=0
done
if [ -d node_modules ] && [ ! -L node_modules ]; then
  echo "worktree-setup: node_modules is this folder's own already"
elif [ "$main" != "$(pwd -P)" ] && [ "$same" = 1 ] && [ -d "$main/node_modules" ] && [ ! -L "$main/node_modules" ]; then
  echo "worktree-setup: node_modules: a copy of the main checkout's (the same dependencies), sharing its disk space where the disk can"
  # made under a temporary name and moved into place once complete, so a stopped copy never looks whole
  # under a node_modules folder of its own, which Jest and the other tools leave out if a stop leaves it behind
  mkdir -p .amk/copy && rm -rf .amk/copy/node_modules .amk/node_modules-copy
  case $(uname -s) in Darwin) cp -cR "$main/node_modules" .amk/copy/node_modules 2> /dev/null ;; *) cp -al "$main/node_modules" .amk/copy/node_modules 2> /dev/null ;; esac ||
    { rm -rf .amk/copy/node_modules; cp -R "$main/node_modules" .amk/copy/node_modules; }
  rm -f node_modules
  mv .amk/copy/node_modules node_modules
else
  rm -f node_modules
  echo "worktree-setup: installing this folder's dependencies$([ "$same" = 1 ] || echo ", which differ from the main checkout's")"
  sh scripts/amk/install-deps.sh
fi
pods
