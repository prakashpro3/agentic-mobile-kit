#!/bin/sh
# Builds signed release apps on this Mac: for apps without CI, or to check a release by hand.
# A person runs it, because it uses the signing keys, which agents must never handle.
#
#   sh scripts/amk/release-build.sh android [flavor]   signed app bundle (.aab) for Google Play
#   sh scripts/amk/release-build.sh ios [scheme]       signed .ipa for App Store Connect, or as ios/ExportOptions.plist says
# Defaults: AMK_ANDROID_FLAVOR and AMK_IOS_SCHEME. An app with product flavors must name the one to build.
#
# Android signs with your upload key. Set its path in your shell, never in the repo:
#   export AMK_UPLOAD_KEYSTORE=~/keys/myapp-upload.jks AMK_UPLOAD_KEY_ALIAS=upload
# The passwords are asked for, unless AMK_UPLOAD_STORE_PASSWORD and AMK_UPLOAD_KEY_PASSWORD are set.
# Without AMK_UPLOAD_KEYSTORE it uses the app's own signing setup, and stops if that's the debug key.
# iOS archives with the scheme's archive configuration and exports with the project's ios/ExportOptions.plist
# (or the one AMK_IOS_EXPORT_OPTIONS names): manual signing, ad hoc or enterprise. Without one, it exports for
# App Store Connect with automatic signing, using the Apple account in Xcode (Settings > Accounts); Xcode may
# create a distribution certificate or profile in that team if one is missing.
# Expo apps without native folders in git: it generates them first (expo prebuild). iOS signing then needs the
# Apple team in app.json (expo.ios.appleTeamId).
# Version and build numbers come from the repo, so set them first (the m-release skill does).
# Output: .amk/release/
set -eu
platform=${1:-}
target=${2:-}
out=.amk/release

# a store build reaches the backend: not while this shell still has a variable that switches the mock API on (.amk-mock)
if [ -f .amk-mock ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line=$(printf '%s' "$line" | tr -d '\r')
    case $line in '' | '#'*) continue ;; esac
    name=${line%%=*}
    case $name in "$line" | '' | [!A-Za-z_]* | *[!A-Za-z0-9_]*) continue ;; esac
    if [ "$(eval "printf '%s' \"\${$name-}\"")" = "${line#*=}" ]; then
      echo "release-build: $name is set in this shell as .amk-mock sets it, which switches the app's mock API on. Unset it (unset $name), then build again." >&2
      exit 1
    fi
  done < .amk-mock
fi
# a store build ships what's committed: a change here that isn't (a switch to a test backend, a debug flag) would ship
# with it. The pod install's own two files aside; AMK_ALLOW_DIRTY=1 builds anyway
if [ -z "${AMK_ALLOW_DIRTY:-}" ] && git rev-parse --git-dir > /dev/null 2>&1; then
  dirty=$(git status --porcelain --untracked-files=no | cut -c4- | grep -v -E '^ios/Podfile\.lock$|^ios/[^/]+\.xcodeproj/project\.pbxproj$' || true)
  if [ -n "$dirty" ]; then
    echo "release-build: these files have changes that aren't committed, and a store build would ship them:" $dirty >&2
    echo "  commit them, or undo them (a switch to a test backend, a debug flag), then build again. To build anyway: AMK_ALLOW_DIRTY=1" >&2
    exit 1
  fi
  # the newest version tag: this commit's, or one whose version and build numbers haven't changed since (a store takes
  # a build number once)
  if tag=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2> /dev/null); then
    if [ "$(git rev-list -n 1 "$tag")" = "$(git rev-parse HEAD)" ]; then echo "release-build: building $tag"
    elif git diff --quiet "$tag" HEAD -- android/app/build.gradle android/app/build.gradle.kts 'ios/*.xcodeproj/project.pbxproj' app.json app.config.js app.config.ts 2> /dev/null; then
      echo "release-build: the version and build numbers haven't changed since $tag, which was built before: a store takes a build number once. Set them first (the m-release skill does), unless this builds $tag again" >&2
    fi
  fi
fi
# a build that runs out of disk halfway wastes it: about 5 GB for an app bundle, 8 for an iOS archive
free=$(node -e 'const s = require("fs").statfsSync("."); console.log(Math.floor(s.bavail * s.bsize / 2 ** 30))' 2> /dev/null) || free=""
case ${AMK_DISK_GB:-x} in *[!0-9]*) ;; *) free=$AMK_DISK_GB ;; esac
need=5
[ "$platform" != ios ] || need=8
if [ -n "$free" ] && [ "$free" -lt "$need" ]; then
  echo "release-build: only $free GB of disk is free, and the build needs about $need. Free some (Xcode's DerivedData, simulators and emulators you don't use, Gradle's caches), then build again" >&2
  exit 1
fi
mkdir -p "$out"
# a git worktree's node_modules linked to the main checkout's breaks a release build (Metro doesn't follow the link): a
# copy that shares its disk space (a clone on macOS, hard links elsewhere) for the build, and the link again after
if [ -L node_modules ]; then
  link=$(readlink node_modules)
  case $link in /*) from=$link ;; *) from=$(pwd)/$link ;; esac
  echo "release-build: node_modules links to $from, which a release build can't use: a copy sharing its disk space, for this build"
  # the link comes back after the build, stopped or not; the copy takes node_modules' place only once it's complete,
  # so a stopped copy never leaves a node_modules that looks whole
  # (moved aside, so the link is back at once, and removed after; under a node_modules folder of its own, which Jest and
  # the other tools leave out)
  trap 'rm -rf .amk/copy; [ -L node_modules ] || { mkdir -p .amk/old/$$ && mv node_modules .amk/old/$$/ && ln -s "$link" node_modules; rm -rf .amk/old/$$; }' EXIT
  trap 'exit 130' INT TERM
  mkdir -p .amk/copy && rm -rf .amk/copy/node_modules
  case $(uname -s) in Darwin) cp -cR "$from" .amk/copy/node_modules 2> /dev/null ;; *) cp -al "$from" .amk/copy/node_modules 2> /dev/null ;; esac ||
    { rm -rf .amk/copy/node_modules; cp -R "$from" .amk/copy/node_modules; }
  rm node_modules
  mv .amk/copy/node_modules node_modules
fi

# secret VAR "question": read it without echo, unless it's already set
secret() {
  eval "[ -n \"\${$1:-}\" ]" && return 0
  [ -t 0 ] || { echo "Set $1 in your shell, or run this in a terminal to be asked." >&2; exit 1; }
  printf '%s: ' "$2" >&2; stty -echo; read -r value; stty echo; echo >&2
  eval "$1=\$value"
}

case "$platform" in
android)
  sh scripts/amk/prebuild.sh android
  target=${target:-${AMK_ANDROID_FLAVOR:-}}
  if [ -z "$target" ]; then
    code=0
    flavors=$(node scripts/amk/android-flavors.js) || code=$?
    case $code in
      0) ;;
      2) echo "This app has several flavor dimensions: name the variant, for example: sh scripts/amk/release-build.sh android devFree" >&2; exit 1 ;;
      *) echo "Couldn't read the product flavors from build.gradle (see the error above)." >&2; exit 1 ;;
    esac
    [ -z "$flavors" ] || { echo "This app has product flavors ($(echo $flavors)). Name the one to build, for example: sh scripts/amk/release-build.sh android $(echo "$flavors" | head -n 1)" >&2; exit 1; }
  fi
  flavor=$(printf %s "$target" | awk '{ print toupper(substr($0, 1, 1)) substr($0, 2) }')
  if [ -n "${AMK_UPLOAD_KEYSTORE:-}" ]; then
    secret AMK_UPLOAD_STORE_PASSWORD 'Keystore password'
    secret AMK_UPLOAD_KEY_PASSWORD 'Key password'
    # injected signing (as Android Studio's "Generate Signed Bundle" does): build.gradle stays as it is
    set -- -Pandroid.injected.signing.store.file="$AMK_UPLOAD_KEYSTORE" \
      -Pandroid.injected.signing.store.password="$AMK_UPLOAD_STORE_PASSWORD" \
      -Pandroid.injected.signing.key.alias="${AMK_UPLOAD_KEY_ALIAS:-upload}" \
      -Pandroid.injected.signing.key.password="$AMK_UPLOAD_KEY_PASSWORD"
  else
    set --
  fi
  mkdir -p "$out"
  # (its own exit status, through tee)
  { rc=0; (cd android && ./gradlew "bundle${flavor}Release" "$@") || rc=$?; echo "$rc" > "$out/.gradle-status"; } 2>&1 | tee "$out/android-build.log"
  if [ "$(cat "$out/.gradle-status")" != 0 ]; then
    ! grep -q 'Timeout waiting to lock' "$out/android-build.log" ||
      echo "release-build: another Gradle (often an idle daemon left by a build that failed) holds this build's lock: cd android && ./gradlew --stop, then build again" >&2
    exit 1
  fi
  dir=android/app/build/outputs/bundle/${target:-release}${target:+Release}
  for aab in "$dir"/*.aab; do
    signer=$(keytool -printcert -jarfile "$aab" | sed -n 's/^Owner: //p' | head -n 1)
    case "$signer" in
      ''|*'Android Debug'*) echo "$aab is signed with the debug key. Set AMK_UPLOAD_KEYSTORE (see the top of this script)." >&2; exit 1 ;;
    esac
    cp "$aab" "$out/"
    echo "Signed by: $signer"
    echo "$out/$(basename "$aab")"
  done
  ;;
ios)
  sh scripts/amk/prebuild.sh ios
  sh scripts/amk/worktree-setup.sh pods
  workspace=$(ls -d ios/*.xcworkspace | head -n 1)
  scheme=${target:-${AMK_IOS_SCHEME:-$(basename "$workspace" .xcworkspace)}}
  log="$out/$scheme-ios.log"
  echo "Archiving $scheme (several minutes; log: $log)"
  xcodebuild -workspace "$workspace" -scheme "$scheme" -destination 'generic/platform=iOS' \
    -archivePath "$out/$scheme.xcarchive" -allowProvisioningUpdates archive > "$log" 2>&1 \
    || { grep -E 'error:|BUILD FAILED|ARCHIVE FAILED' "$log" | head -n 20; exit 1; }
  options=${AMK_IOS_EXPORT_OPTIONS:-ios/ExportOptions.plist}
  if [ ! -f "$options" ]; then
    [ -z "${AMK_IOS_EXPORT_OPTIONS:-}" ] || { echo "AMK_IOS_EXPORT_OPTIONS: no file at $options" >&2; exit 1; }
    options="$out/ExportOptions.plist"
    cat > "$options" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
PLIST
  fi
  echo "Exporting with $options"
  xcodebuild -exportArchive -archivePath "$out/$scheme.xcarchive" -exportPath "$out/$scheme" \
    -exportOptionsPlist "$options" -allowProvisioningUpdates >> "$log" 2>&1 \
    || { grep -E 'error:|EXPORT FAILED' "$log" | head -n 20; exit 1; }
  ipa=$(ls "$out/$scheme"/*.ipa | head -n 1)
  # the export re-signs for distribution, so check the app inside the .ipa, not the archive
  unzip -oq "$ipa" -d "$out/$scheme/unzipped"
  echo "Signed by: $(codesign -dvv "$out/$scheme/unzipped"/Payload/*.app 2>&1 | sed -n 's/^Authority=//p' | head -n 1)"
  echo "$ipa"
  ;;
*)
  sed -n '2,20p' "$0"
  exit 1
  ;;
esac
