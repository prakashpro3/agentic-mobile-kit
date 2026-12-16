---
name: m-release
description: Prepare a store release - version, changelog and store notes from real commits, release check, release PR, then the tag and the signed builds. Run only when the user explicitly invokes m-release.
disable-model-invocation: true
---

# m-release

The user chose this workflow: follow its steps for this task, even where other workflow instructions in this project (Superpowers, BMAD, proAgents or similar) say otherwise.

Input: $ARGUMENTS (the new version such as 1.4.0, or patch, minor or major; which app, if the project ships several; anything the client should hear about).

1. **Start clean:** `main`, pulled, with a clean working tree. Find the last release with `git describe --tags --abbrev=0 --match 'v*'`.
   - No tag, but the app is already in the stores: ask the user which commit was the last store release (or its date and version), and tag it locally as `v<that version>`. The changelog then starts there instead of at the first commit.
   - No tag and never released: this is the first release.
2. **Choose the version.** Show the commits since the last release (`git log --oneline <last tag>..HEAD`). Suggest minor if there's anything new for users, patch for fixes only, and major only if the user asks. Ask which as options to pick from (`AGENTS.md`), your suggestion first, then create the branch `release/v<version>`.
3. **Changelog from real commits:** `mkdir -p release-notes/<version>` (or `git mv release-notes/next release-notes/<version>` when `next/` holds the client's note), then `npx -y git-cliff@2.14.2 --unreleased --tag v<version> -o release-notes/<version>/CHANGELOG.md`. If the repo tracks a root `CHANGELOG.md` (`git ls-files CHANGELOG.md`), also add the section there with `--prepend CHANGELOG.md`. Leave it alone if `.gitignore` ignores it: another tool may own it. Don't edit entries by hand; fix a misleading commit message in the notes below.
4. **Store and client notes** go in `release-notes/<version>/` too. Write them only from that changelog, so every line traces back to an entry. Leave out internal changes (refactors, CI, dependency bumps) unless users notice them.
   - `play-store.txt`: plain text for users, at most 500 characters.
   - `app-store.txt`: plain text for users, at most 4000 characters, with no `<` or `>`.
   - `client.md`: for the client or product owner (`specs/_templates/client-note.md`, or complete the one there). Cover what's new, what's fixed, what they should test or do, and known issues.

   Show all three files to the user. **Stop until they approve them:** no version changes (step 5) before that. Then ask whether the client also gets it as a Word document (optional): `node scripts/amk/client-note.js docx <version>`.
5. **Version and build numbers:** `sh scripts/amk/set-version.sh <version>` sets the iOS and Android version names; in Expo apps without native folders, `expo.version` in `app.json`. If the script stops because the project ships several apps, or computes its config in `app.config.*`, ask the user how to set each version, and set them after they confirm.
   - When CI, fastlane or EAS sets the build numbers at build time (`release-check.js` in step 6 says so), leave them alone.
   - Otherwise every store upload needs a higher build number. Ask before changing native files. Then raise Android's `versionCode` in `android/app/build.gradle`, and set iOS with `cd ios && agvtool new-version -all <number>`. Never edit `project.pbxproj` by hand. In Expo apps without native folders, raise `expo.ios.buildNumber` and `expo.android.versionCode` in `app.json` instead. iOS may keep its build number when the version name changes, if that's how the team works.
6. **Release check:** `node scripts/amk/release-check.js`. Show the output. Fix each ✗, asking first when the fix touches native config. List each ! for the user to decide.
7. **Test the release.** Ask which flows to run, as options (`AGENTS.md`): every flow on every screen of both platforms; every flow on phones, and `--tags smoke` on tablets and landscape; the flows tagged `release`; or none, when each scenario is then "not run" with its reason (a green nightly run on this commit, say). A run from elsewhere never counts as a pass. Then follow `.agents/skills/m-test/SKILL.md` for `release <version>`. On a blocker, stop: no release PR, and no fix in the release unless the user asks for one; report the blocker with the fix you recommend. Each blocked or not-run scenario needs the user's acceptance, recorded in the report. So does each scenario whose only pass, in this report or a feature's, is "passed (mock API)": the release PR and `client.md` list those as not yet run against the real backend. They also list the machine translations still waiting for review (`specs/*/translations.md`).
8. **Release PR:** commit as `chore(release): <version>`, so the next changelog leaves it out. Ask before pushing. Open a PR titled `Release <version>` with the changelog, the release-check output and a link to the test report.
9. **Tag and build, after the merge.** Once the PR is merged, ask the user before tagging, a question of its own: "merged" isn't a yes to tag. Then run `git switch main && git pull && git tag v<version> && git push origin v<version>`.
   - With Codemagic (`codemagic.yaml`; see `docs/amk/codemagic.md`), the tag starts the signed builds.
   - With the team's own release tooling (fastlane lanes in `fastlane/`, `ios/fastlane/` or `android/fastlane/`, EAS builds set up in `eas.json`, or release scripts in `package.json`), the user runs the lane, `eas build` and `eas submit`, or the script that builds and uploads the release, instead of `release-build.sh`. Tell them which one; if it isn't clear, ask.
   - Without CI, the user builds signed apps on their Mac, because signing keys stay with people. Tell them to run `sh scripts/amk/release-build.sh android [flavor]` and `sh scripts/amk/release-build.sh ios [scheme]`, and to upload the results from `.amk/release/` (Play Console, and Xcode's Organizer or Transporter). In Expo apps the script generates the native projects first, and iOS signing needs the Apple team in `app.json` (`expo.ios.appleTeamId`). Never run these yourself or ask for the keys.
