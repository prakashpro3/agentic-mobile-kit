#!/bin/sh
# Builds the iOS app for the simulator without code signing (CI and local checks).
# CONFIGURATION=Release builds a self-contained app (JS bundled; no Metro needed), with the configuration the scheme
# archives with: apps with one per environment (for example "Release Staging") get theirs.
# AMK_IOS_SCHEME picks the scheme (default: the one named like the workspace).
# Output goes to ios/DerivedData: ios/build holds React Native codegen files from pod install.
# `ios-build.sh device <UDID>` builds for that iPhone or iPad instead, signed by Xcode's automatic signing for the team
# in AMK_IOS_TEAM, with the Apple account in Xcode: the first time, Xcode registers the device with the team and makes a
# development profile for it. The project's own signing settings stay as they are.
set -eu
config=${CONFIGURATION:-Debug}
# its own node_modules and pods that match it, which a new git worktree has neither of: said here, not minutes into the
# build by an error that doesn't name the cause; pods that don't match are installed (worktree-setup.sh pods)
if [ -L node_modules ]; then
  echo "ios-build: node_modules is a link ($(readlink node_modules)), which Xcode's JavaScript bundle step can't build from: run sh scripts/amk/worktree-setup.sh (its own copy, sharing the disk space where it can, then the iOS pods)"
  exit 1
fi
sh scripts/amk/worktree-setup.sh pods
workspace=$(ls -d ios/*.xcworkspace 2>/dev/null | head -n 1)
[ -n "$workspace" ] || { echo "No ios/*.xcworkspace found. Run sh scripts/amk/pod-install.sh first."; exit 1; }
scheme=${AMK_IOS_SCHEME:-$(basename "$workspace" .xcworkspace)}
if [ "$config" = Release ]; then
  file=$(ls ios/*.xcodeproj/xcshareddata/xcschemes/"$scheme".xcscheme ios/*.xcworkspace/xcshareddata/xcschemes/"$scheme".xcscheme 2> /dev/null | head -n 1)
  [ -z "$file" ] || config=$(awk '/<ArchiveAction/ { a = 1 } a && /buildConfiguration/ { split($0, q, "\""); print q[2]; exit }' "$file")
  [ -n "$config" ] || config=Release
fi

# A check build isn't a release: with no dSYMs, and dSYMs looked for in a folder that never exists, the app's
# crash-reporter build phases (Crashlytics, PostHog, Sentry, …) find nothing to upload under the real app's version
check_build() { xcodebuild "$@" DEBUG_INFORMATION_FORMAT=dwarf DWARF_DSYM_FOLDER_PATH="$(pwd)/ios/DerivedData/no-dsyms" SENTRY_DISABLE_AUTO_UPLOAD=true; }

if [ "${1:-}" = device ]; then
  [ -n "${AMK_IOS_TEAM:-}" ] || { echo "Set AMK_IOS_TEAM to the Apple team to sign with (Xcode > Settings > Accounts lists them)."; exit 1; }
  # signed for development whatever the project signs its releases with (a distribution profile doesn't install)
  check_build -workspace "$workspace" -scheme "$scheme" -configuration "$config" -destination "id=$2" \
    -derivedDataPath ios/DerivedData -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    DEVELOPMENT_TEAM="$AMK_IOS_TEAM" CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY="Apple Development" \
    PROVISIONING_PROFILE_SPECIFIER= -quiet build
  echo "iOS device build OK ($scheme, $config, team $AMK_IOS_TEAM)"
  exit 0
fi

# only this Mac's simulator architecture: a Release build would otherwise compile Intel and Apple silicon both,
# and fail to link libraries that ship without an Intel simulator slice. Not when the project or a pod excludes it
# for the simulator (Google's ML Kit pods exclude arm64): then Xcode builds what the project allows.
arch=x86_64
[ "$(sysctl -n hw.optional.arm64 2> /dev/null)" != 1 ] || arch=arm64
set -- ARCHS="$arch"
! grep -rqsE "EXCLUDED_ARCHS\[sdk=iphonesimulator\*\]\"? = [^;]*$arch" ios/*.xcodeproj/project.pbxproj "ios/Pods/Target Support Files" || set --

check_build -workspace "$workspace" -scheme "$scheme" -configuration "$config" \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath ios/DerivedData "$@" CODE_SIGNING_ALLOWED=NO -quiet build
echo "iOS simulator build OK ($scheme, $config)"
