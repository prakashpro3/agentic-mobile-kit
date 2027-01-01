// Run: node --test tests/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const tmpDir = require('./tmp');
const png = require('./png');

const KIT = path.join(__dirname, '../stacks/react-native/template');
const SCRIPT = path.join(KIT, 'scripts/amk/client-note.js');
const { zip, unzip } = require(SCRIPT);
const write = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, stdio: 'ignore' });
const tag = (dir, v) => { git(dir, 'commit', '-q', '--allow-empty', '-m', v); git(dir, 'tag', `v${v}`); };
const part = (file, name) => unzip(fs.readFileSync(file)).parts.get(name).toString('utf8');
function app() {
  const dir = tmpDir('amk-client-note-');
  git(dir, 'init', '-q');
  write(dir, 'specs/_templates/client-note.md', fs.readFileSync(path.join(KIT, 'specs/_templates/client-note.md')));
  return dir;
}

test('client-note: a change goes into the note of the release not tagged yet, else next/; the plain document has its cover, headings, lists and screenshots, without an empty section', () => {
  const dir = app();
  let r = run(dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /release-notes[\\/]next[\\/]client\.md/);
  assert.match(fs.readFileSync(path.join(dir, 'release-notes/next/client.md'), 'utf8'), /^# <App name>$/m);
  write(dir, 'release-notes/1.3.0/client.md', '# App\n');
  assert.match(run(dir).stdout, /release 1\.3\.0: release-notes[\\/]1\.3\.0[\\/]client\.md/);
  tag(dir, '1.3.0');
  assert.match(run(dir).stdout, /the next release/);
  write(dir, 'release-notes/1.2.0/client.md', '# App\n');
  assert.match(run(dir).stdout, /the next release/, 'an older release nobody tagged');

  write(dir, 'release-notes/next/screens/cart.png', png(30, 60, 3, png.solid(30, 60, 3, [200, 10, 10])));
  write(dir, 'release-notes/next/client.md', '<!-- a note -->\nRelease note\n8 December 2026\n\n# Shop\n\n## What\'s new\n\n- **Cart:** totals & taxes.\n\n## What\'s fixed\n\n## Screens\n\n**1. Cart** (Android)\nThe cart.\n![Cart](screens/cart.png)\n');
  r = run(dir, 'docx');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 screenshot\(s\), in a plain look/);
  const out = path.join(dir, 'release-notes/next/release-note.docx');
  const doc = part(out, 'word/document.xml');
  assert.match(doc, /<w:pStyle w:val="Title"\/><\/w:pPr><w:r><w:t xml:space="preserve">Release note</);
  assert.match(doc, /<w:br w:type="page"\/>/);
  assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Shop</);
  assert.match(doc, /<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">Cart:<\/w:t><\/w:r><w:r><w:t xml:space="preserve"> totals &amp; taxes\.</);
  assert.doesNotMatch(doc, /What's fixed/, 'an empty section');
  assert.match(doc, /<w:pPr><w:keepNext\/><\/w:pPr><w:r><w:t xml:space="preserve">The cart\.</, 'kept with its screenshot');
  assert.match(doc, /<wp:extent cx="2651760" cy="5303520"\/>/, 'a phone screenshot 7.4 cm wide');
  assert.match(part(out, 'word/_rels/document.xml.rels'), /Id="rIdAmkNote1" [^>]*Target="media\/amk-note-1\.png"/);
  assert.ok(unzip(fs.readFileSync(out)).parts.has('word/media/amk-note-1.png'));
  assert.match(part(out, '[Content_Types].xml'), /Extension="png"/);
});

test('client-note: in the look of the previous release\'s document: its cover, changed by the note\'s lines (one across runs), its paragraphs\' look, its screenshot size and border; its old screenshots go', () => {
  const dir = app();
  const run1 = t => `<w:r><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="36"/></w:rPr><w:t>${t}</w:t></w:r>`;
  const body = '<w:p><w:r><w:drawing><a:blip r:embed="rIdLogo"/></w:drawing></w:r></w:p>'
    + `<w:p w14:paraId="1"><w:pPr><w:pStyle w:val="Normal" /></w:pPr>${run1('4-')}${run1('December-2026')}</w:p>`
    + '<w:p><w:r><w:rPr><w:b w:val="1" /></w:rPr><w:t>Android: 1.1.7</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:pStyle w:val="Heading1" /></w:pPr><w:r><w:rPr><w:b w:val="1" /></w:rPr><w:t>Old app</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:pStyle w:val="ListParagraph" /><w:numPr><w:ilvl w:val="0" /><w:numId w:val="11" /></w:numPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Barlow"/><w:b w:val="1" /></w:rPr><w:t>Bold:</w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Barlow"/><w:b w:val="0" /></w:rPr><w:t> plain</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:spacing w:before="240" /></w:pPr><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="400"/><wp:effectExtent l="1" t="1" r="1" b="1"/><pic:spPr><a:ln w="19050"><a:solidFill/></a:ln></pic:spPr><a:blip r:embed="rIdOld"/></wp:inline></w:drawing></w:r></w:p>'
    + '<w:sectPr><w:pgSz w:w="11906"/></w:sectPr>';
  write(dir, 'release-notes/1.1.7/4 December 2026 Release Note.docx', zip([
    ['[Content_Types].xml', Buffer.from('<Types><Default Extension="png" ContentType="image/png"/></Types>')],
    ['word/document.xml', Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`)],
    ['word/styles.xml', Buffer.from('<w:styles><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>')],
    ['word/_rels/document.xml.rels', Buffer.from('<Relationships><Relationship Id="rIdLogo" Type="x/image" Target="/media/logo.png"/><Relationship Id="rIdOld" Type="x/image" Target="media/old.png"/><Relationship Id="rId1" Type="x/styles" Target="styles.xml"/></Relationships>')],
    ['media/logo.png', Buffer.from('logo')],
    ['word/media/old.png', Buffer.from('old')],
  ]));
  tag(dir, '1.1.7');
  write(dir, 'release-notes/next/screens/a.png', png(20, 40, 3, png.solid(20, 40, 3, [0, 0, 0])));
  write(dir, 'release-notes/next/client.md', '4-December-2026 => 18-December-2026\nAndroid: 1.1.7 => Android: 1.1.8\nNot there => x\n\n# App\n\n## What\'s new\n\n- **New:** thing\n\n**1. A**\n![A](screens/a.png)\n');
  const r = run(dir, 'docx');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /in the look of release-notes[\\/]1\.1\.7[\\/]4 December 2026 Release Note\.docx/);
  assert.match(r.stdout, /^ {2}4-December-2026$/m, 'the cover\'s text, for the lines');
  assert.match(r.stdout, /Not on the cover, so not changed: Not there\./);
  const out = path.join(dir, 'release-notes/next/release-note.docx');
  const doc = part(out, 'word/document.xml');
  assert.match(doc, /<w:pStyle w:val="Normal" \/><\/w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial"\/><w:sz w:val="36"\/><\/w:rPr><w:t xml:space="preserve">18-December-2026</, 'across runs: one run, in the first one\'s look');
  assert.match(doc, /<w:t>Android: 1\.1\.8<\/w:t>/);
  assert.match(doc, /r:embed="rIdLogo"/);
  assert.match(doc, /<w:pStyle w:val="Heading1" \/><\/w:pPr><w:r><w:rPr><w:b w:val="1" \/><\/w:rPr><w:t xml:space="preserve">App</, 'a heading as bold as the old one');
  assert.match(doc, /<w:numId w:val="11" \/><\/w:numPr><\/w:pPr><w:r><w:rPr><w:rFonts w:ascii="Barlow"\/><w:b w:val="1" \/><\/w:rPr><w:t xml:space="preserve">New:<\/w:t><\/w:r><w:r><w:rPr><w:rFonts w:ascii="Barlow"\/><w:b w:val="0" \/><\/w:rPr><w:t xml:space="preserve"> thing</);
  assert.match(doc, /<w:pPr><w:spacing w:before="240" \/><\/w:pPr><w:r><w:drawing><wp:inline [^>]*><wp:extent cx="100" cy="200"\/><wp:effectExtent l="1" t="1" r="1" b="1"\/>/, 'fits the old screenshot\'s box');
  assert.match(doc, /<a:ln w="19050"><a:solidFill\/><\/a:ln><\/pic:spPr>/);
  assert.doesNotMatch(doc, /Old app/);
  assert.match(doc, /<w:sectPr><w:pgSz w:w="11906"\/><\/w:sectPr><\/w:body>/);
  const { parts, comment } = unzip(fs.readFileSync(out));
  assert.ok(parts.has('media/logo.png'));
  assert.ok(!parts.has('word/media/old.png'), 'the old screenshot');
  assert.doesNotMatch(parts.get('word/_rels/document.xml.rels').toString(), /rIdOld/);
  assert.strictEqual(comment, 'agentic-mobile-kit client-note');
});

test('client-note: never over a tagged release\'s document, nor over one saved again outside the kit', () => {
  const dir = app();
  write(dir, 'release-notes/next/client.md', '# App\n\n- a line\n');
  assert.strictEqual(run(dir, 'docx').status, 0);
  const out = path.join(dir, 'release-notes/next/release-note.docx');
  assert.strictEqual(run(dir, 'docx').status, 0, 'its own document is made again');
  fs.writeFileSync(out, zip([...unzip(fs.readFileSync(out)).parts]));
  let r = run(dir, 'docx');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /changed outside the kit/);
  fs.renameSync(path.join(dir, 'release-notes/next'), path.join(dir, 'release-notes/2.0.0'));
  fs.unlinkSync(path.join(dir, 'release-notes/2.0.0/release-note.docx'));
  tag(dir, '2.0.0');
  assert.strictEqual(run(dir, 'docx', '2.0.0').status, 0, 'a tagged release without one yet');
  r = run(dir, 'docx', '2.0.0');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /belongs to release 2\.0\.0, which is tagged: it stays as it is\. Only if that release never shipped .*docx 2\.0\.0 --again/);
  // tagged, never shipped, released again (m-release): made again with --again
  assert.strictEqual(run(dir, 'docx', '2.0.0', '--again').status, 0);
  assert.strictEqual(run(dir, 'docx', '9.9.9').status, 2);
});
