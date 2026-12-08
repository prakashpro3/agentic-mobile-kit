<!-- The client's release note for one release, in their words: what they can do now and what was fixed, never how it
was built. Each change that's done and tested adds to it. `node scripts/amk/client-note.js docx` makes the Word document.

Above the first heading, the cover. With the previous release's document (a .docx in an earlier version's folder, or
release-notes/template.docx), its cover is used, and a line "<text on it> => <this release's>" changes it: the date and
each app's version (`docx` prints the cover's text). Without one, these lines are the cover. -->
Release note
<date>
Android <version>, iOS <version>

# <App name>

## What's new

## What's fixed

## What to test

## Known issues

<!-- A section for each screen the release changed, numbered on:
**1. <Screen>** (Android)
A sentence on what's on it and what the client can do there.
![<Screen>](screens/01-<screen>.png)
-->
