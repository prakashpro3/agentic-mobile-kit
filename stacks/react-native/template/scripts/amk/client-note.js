#!/usr/bin/env node
// The client's release note, which a team has only if it wants one: each change that's done and tested goes into its
// release's release-notes/<folder>/client.md (in the client's words), and this makes the Word document from it, in the
// look of the previous release's: its cover, and its own paragraphs copied for headings, text, lists and screenshots.
//   node scripts/amk/client-note.js                   where this release's note is (made when it isn't there yet), and
//                                                     what to write in it
//   node scripts/amk/client-note.js docx [<folder>]   its Word document: release-notes/<folder>/release-note.docx
//     --again   its version was tagged but never shipped (m-release releases it again): its document is made again
// The folder: a version's (release-notes/1.4.0/) newer than the newest version tag (it hasn't shipped, so a change goes
// into it), else next/, which m-release renames to the version's. The previous release's document: the newest .docx in
// an earlier version's folder, else release-notes/template.docx, else a plain look. An earlier release's document, and
// one changed outside the kit (saved in Word), are never overwritten.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Buffer } = require('buffer');
const { execFileSync } = require('child_process');

const NOTES = 'release-notes';
const MARK = 'agentic-mobile-kit client-note'; // the zip's comment: a document saved again in Word has none
const read = f => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } };
const isVersion = v => /^\d+(\.\d+){1,3}$/.test(v);
const byVersion = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const versions = () => (fs.existsSync(NOTES) ? fs.readdirSync(NOTES, { withFileTypes: true }).filter(d => d.isDirectory() && isVersion(d.name)).map(d => d.name).sort(byVersion) : []);
const tagged = v => { try { return Boolean(execFileSync('git', ['tag', '-l', `v${v}`, v], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return false; } };

// a version after the newest tag: one before it shipped, even if nobody tagged it
function folder() {
  let tags = '';
  try { tags = execFileSync('git', ['tag', '-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
  const last = tags.split('\n').map(t => t.trim().replace(/^v/, '')).filter(isVersion).sort(byVersion).pop() || '0';
  const open = versions().filter(v => byVersion(v, last) > 0 && fs.existsSync(path.join(NOTES, v, 'client.md'))).pop();
  return path.join(NOTES, open || 'next');
}

// ---------- zip, which a .docx is ----------
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files, comment = '') {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const packed = zlib.deflateRawSync(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x800, 8); dir.writeUInt16LE(8, 10); dir.writeUInt16LE(0x21, 14);
    dir.writeUInt32LE(crc32(data), 16); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(head, n, packed);
    central.push(dir, n);
    offset += 30 + n.length + packed.length;
  }
  const c = Buffer.from(comment);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.reduce((s, b) => s + b.length, 0), 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(c.length, 20);
  return Buffer.concat([...locals, ...central, end, c]);
}
function unzip(buf) { // → { parts: Map name → Buffer, comment }
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a .docx (zip) file');
  const parts = new Map();
  let p = buf.readUInt32LE(e + 16);
  for (let i = buf.readUInt16LE(e + 10); i > 0; i--) {
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + buf.readUInt32LE(p + 20));
    parts.set(buf.toString('utf8', p + 46, p + 46 + nameLen), buf.readUInt16LE(p + 10) === 8 ? zlib.inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return { parts, comment: buf.toString('utf8', e + 22, e + 22 + buf.readUInt16LE(e + 20)) };
}

// ---------- the note's Markdown: the cover's lines (above the first heading), then headings, text, lists, pictures ----------
function parse(md) {
  const cover = [];
  const blocks = [];
  for (const raw of md.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const l = raw.trim();
    let m;
    if (!l) continue;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(l))) blocks.push({ kind: 'h', level: m[1].length, text: m[2] });
    else if (!blocks.length) cover.push(l);
    else if ((m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(l))) blocks.push({ kind: 'image', alt: m[1], src: m[2] });
    else if ((m = /^[-*]\s+(.*)$/.exec(l))) blocks.push({ kind: 'bullet', text: m[1] });
    else blocks.push({ kind: 'p', text: l });
  }
  // a heading with nothing under it (no fix in this release, say) isn't shown
  return { cover, blocks: blocks.filter((b, i) => b.kind !== 'h' || (blocks[i + 1] && !(blocks[i + 1].kind === 'h' && blocks[i + 1].level <= b.level))) };
}
function imageSize(b) { // PNG's header, or JPEG's frame
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) { i++; continue; }
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return [9, 20];
}

// ---------- Word's XML ----------
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// the elements at the top of a piece of XML (a body's paragraphs and tables, with what's inside them)
function children(xml) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (const m of xml.matchAll(/<(\/?)[\w:]+[^>]*?(\/?)>/g)) {
    if (m[1]) { if (--depth === 0) out.push(xml.slice(start, m.index + m[0].length)); } else if (m[2]) { if (!depth) out.push(m[0]); } else if (depth++ === 0) start = m.index;
  }
  return out;
}
// a paragraph's text, its line breaks as \n
const textOf = p => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:br(?: [^>]*)?\/>|<w:cr\/>/g)].map(m => (m[0].startsWith('<w:t') ? m[1] : '\n')).join('').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const pPrOf = p => ((/^<w:p(?: [^>]*)?>(<w:pPr>[\s\S]*?<\/w:pPr>)/.exec(p) || [])[1] || '').replace(/<w:sectPr[\s\S]*?<\/w:sectPr>/, '');
const rPrsOf = p => [...p.matchAll(/<w:r(?: [^>]*)?>(<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?<w:t[ >]/g)].map(m => m[1] || '');
const rPrOf = p => rPrsOf(p)[0] || '';
const B = /<w:b(?: [^>]*)?\/>/;
const isBold = r => /<w:b(?: w:val="(?:1|true|on)")? ?\/>/.test(r);
const addBold = r => (B.test(r) ? r.replace(B, '<w:b/>').replace(/<w:bCs(?: [^>]*)?\/>/, '<w:bCs/>')
  : (r || '<w:rPr></w:rPr>').replace(/^(<w:rPr>(?:<w:rStyle [^>]*\/>)?(?:<w:rFonts [^>]*\/>)?)/, '$1<w:b/><w:bCs/>'));
// how a kind of paragraph looks: the first one's settings, and its kind's runs, plain and bold
const looks = (paras, pPr = paras.length ? pPrOf(paras[0]) : '') => {
  const all = paras.flatMap(rPrsOf);
  return { pPr, plain: all.find(r => !isBold(r)) ?? all[0] ?? '', bold: all.find(isBold) ?? addBold(all[0] || '') };
};
const runs = (text, l) => text.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(t => (/^\*\*.*\*\*$/.test(t)
  ? `<w:r>${l.bold}<w:t xml:space="preserve">${esc(t.slice(2, -2))}</w:t></w:r>`
  : `<w:r>${l.plain}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`)).join('');
const keepNext = pPr => (/<w:keepNext ?\/>/.test(pPr) ? pPr : pPr ? pPr.replace(/^(<w:pPr>(?:<w:pStyle [^>]*\/>)?)/, '$1<w:keepNext/>') : '<w:pPr><w:keepNext/></w:pPr>');

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const PLAIN = { // a document of its own, when there's no earlier one to look like
  '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/_rels/document.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  'word/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="2400" w:after="480"/></w:pPr><w:rPr><w:b/><w:sz w:val="56"/></w:rPr></w:style>'
    + [[1, 36, 360], [2, 30, 300], [3, 26, 240]].map(([n, sz, before]) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`).join('')
    + '</w:styles>',
  'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
};

// what a document looks like: its parts, its cover (what's before its first heading), and a paragraph of each kind
// after it (each heading level, text, a list item, a screenshot), to copy
function look(parts) {
  const doc = parts.get('word/document.xml').toString('utf8');
  const styles = (parts.get('word/styles.xml') || '').toString('utf8');
  const heads = { 1: 'Heading1', 2: 'Heading2', 3: 'Heading3', title: 'Title' };
  for (const s of styles.match(/<w:style [\s\S]*?<\/w:style>/g) || []) {
    const m = /<w:name w:val="(heading (\d)|Title)"/i.exec(s);
    const id = (/w:styleId="([^"]+)"/.exec(s) || [])[1];
    if (m && id) heads[m[2] || 'title'] = id;
  }
  const levelOf = p => { const id = (/^<w:p(?: [^>]*)?><w:pPr><w:pStyle w:val="([^"]+)"/.exec(p) || [])[1]; return [1, 2, 3].find(n => heads[n] === id) || 0; };
  const kids = children((/<w:body>([\s\S]*)<\/w:body>/.exec(doc) || [])[1] || '');
  const sectPr = kids.length && kids[kids.length - 1].startsWith('<w:sectPr') ? kids.pop() : '';
  const first = kids.findIndex(k => k.startsWith('<w:p') && levelOf(k));
  const rest = kids.slice(Math.max(first, 0)).filter(k => k.startsWith('<w:p'));
  const of = which => { const ps = rest.filter(which); return ps.length ? looks(ps) : null; };
  const pic = rest.find(p => p.includes('<w:drawing>'));
  const has = (p, x) => p.includes(x);
  return {
    parts, heads, sectPr,
    head: (/^[\s\S]*?<w:body>/.exec(doc) || [''])[0],
    cover: first > 0 ? kids.slice(0, first) : [],
    h: Object.fromEntries([1, 2, 3].map(n => [n, of(p => levelOf(p) === n)])),
    p: of(p => !levelOf(p) && !has(p, '<w:numPr>') && !has(p, '<w:drawing>') && textOf(p).trim()),
    bullet: of(p => !levelOf(p) && has(p, '<w:numPr>') && textOf(p).trim()),
    pic: pic && {
      pPr: pPrOf(pic),
      box: (/<wp:extent cx="(\d+)" cy="(\d+)"/.exec(pic) || []).slice(1).map(Number),
      effect: (/<wp:effectExtent [^>]*\/>/.exec(pic) || [''])[0],
      line: (/<a:ln[ >][\s\S]*?<\/a:ln>|<a:ln [^>]*\/>/.exec(pic) || [''])[0],
    },
  };
}
// the previous release's document: the newest .docx in an earlier version's folder, else release-notes/template.docx
function previous(dir) {
  const here = path.basename(dir);
  for (const v of versions().filter(x => !isVersion(here) || byVersion(x, here) < 0).reverse()) {
    const f = fs.readdirSync(path.join(NOTES, v)).filter(x => /\.docx$/i.test(x) && !x.startsWith('~$')).sort()[0];
    if (f) return path.join(NOTES, v, f);
  }
  const t = path.join(NOTES, 'template.docx');
  return fs.existsSync(t) ? t : null;
}

function docx(dir, again = false) {
  const md = read(path.join(dir, 'client.md'));
  if (md === null) { console.error(`${dir}/client.md isn't there: node scripts/amk/client-note.js makes it.`); return 1; }
  const out = path.join(dir, 'release-note.docx');
  if (fs.existsSync(out)) {
    if (!again && isVersion(path.basename(dir)) && tagged(path.basename(dir))) { console.error(`${out} belongs to release ${path.basename(dir)}, which is tagged: it stays as it is. Only if that release never shipped and is being released again (the user says so): docx ${path.basename(dir)} --again`); return 1; }
    if (unzip(fs.readFileSync(out)).comment !== MARK) { console.error(`${out} was changed outside the kit (saved in Word?), so it isn't made again over those changes. Move it aside or delete it (ask the user), then run this again; make later changes in client.md.`); return 1; }
  }
  const from = previous(dir);
  const t = look(from ? unzip(fs.readFileSync(from)).parts : new Map(Object.entries(PLAIN).map(([k, v]) => [k, Buffer.from(v)])));
  const { cover, blocks } = parse(md);
  const changes = cover.map(l => /^(.+?)\s*=>\s*(.*)$/.exec(l)).filter(Boolean).map(m => [m[1], m[2]]);
  const lines = cover.filter(l => !/=>/.test(l));
  const text = t.p || looks([]);
  const xml = [];
  const notFound = [];
  // the cover: the previous note's, with each "<its text> => <this release's>" line applied; without one, these lines
  if (from && t.cover.length) {
    let kids = t.cover;
    for (const [old, neu] of changes) {
      let found = false;
      const inRuns = x => x.replace(/(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g, (m, a, b, c) => (b.includes(esc(old)) ? (found = true, a + b.split(esc(old)).join(esc(neu)) + c) : m));
      kids = kids.map(inRuns);
      for (const [name, data] of t.parts) if (/^word\/(header|footer)\d*\.xml$/.test(name)) t.parts.set(name, Buffer.from(inRuns(data.toString('utf8'))));
      // across runs (Word splits a date into several): the paragraph again, as one run in its first run's look
      if (!found) kids = kids.map(k => (!found && k.startsWith('<w:p') && !k.includes('<w:drawing>') && textOf(k).includes(old) ? (found = true, `<w:p>${pPrOf(k)}<w:r>${rPrOf(k)}<w:t xml:space="preserve">${esc(textOf(k).replace(old, () => neu)).split('\n').join('</w:t><w:br/><w:t xml:space="preserve">')}</w:t></w:r></w:p>`) : k));
      if (!found) notFound.push(old);
    }
    xml.push(...kids);
  } else {
    notFound.push(...changes.map(c => c[0]));
    lines.forEach((l, i) => { const k = i ? text : looks([], `<w:pPr><w:pStyle w:val="${t.heads.title}"/></w:pPr>`); xml.push(`<w:p>${k.pPr}${runs(l, k)}</w:p>`); });
    if (lines.length) xml.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  }
  const images = [];
  const missing = [];
  blocks.forEach((b, i) => {
    // text right before a screenshot stays on its page
    const beforePic = [blocks[i + 1], blocks[i + 2]].some((n, k) => n && n.kind === 'image' && (k === 0 || blocks[i + 1].kind === 'p'));
    if (b.kind === 'h') {
      const h = t.h[b.level] || looks([], `<w:pPr><w:pStyle w:val="${t.heads[b.level]}"/></w:pPr>`);
      xml.push(`<w:p>${h.pPr}${runs(b.text, h)}</w:p>`);
    } else if (b.kind === 'bullet') {
      xml.push(t.bullet ? `<w:p>${t.bullet.pPr}${runs(b.text, t.bullet)}</w:p>`
        : `<w:p><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:r>${text.plain}<w:t>•</w:t><w:tab/></w:r>${runs(b.text, text)}</w:p>`);
    } else if (b.kind === 'p') {
      xml.push(`<w:p>${beforePic ? keepNext(text.pPr) : text.pPr}${runs(b.text, text)}</w:p>`);
    } else {
      const src = path.resolve(dir, b.src);
      if (!fs.existsSync(src)) { missing.push(b.src); return; }
      const data = fs.readFileSync(src);
      const n = images.length + 1;
      const name = `amk-note-${n}.${/\.jpe?g$/i.test(src) ? 'jpeg' : 'png'}`;
      images.push({ name, data });
      const [w, h] = imageSize(data);
      const [bw, bh] = t.pic && t.pic.box.length ? t.pic.box : [2651760, 5951600]; // 7.4 x 16.5 cm, a phone's screenshot
      const scale = Math.min(bw / w, bh / h);
      const cx = Math.round(w * scale);
      const cy = Math.round(h * scale);
      xml.push(`<w:p>${t.pic ? t.pic.pPr : '<w:pPr><w:jc w:val="center"/></w:pPr>'}<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>${t.pic ? t.pic.effect : ''}<wp:docPr id="${9000 + n}" name="Screenshot ${n}" descr="${esc(b.alt)}"/>`
        + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${9000 + n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>`
        + `<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdAmkNote${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${t.pic ? t.pic.line : ''}</pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
    }
  });
  if (missing.length) { console.error(`Not there (paths are from ${dir}/): ${missing.join(', ')}. Copy the screenshots there, or take their lines out of client.md.`); return 1; }

  const { parts } = t;
  const document = `${t.head}${xml.join('')}${t.sectPr}</w:body></w:document>`;
  parts.set('word/document.xml', Buffer.from(document));
  // pictures: the previous note's that this one doesn't show go, with their files; this one's come in
  const used = new Set([...document.matchAll(/r:(?:embed|id|link)="([^"]+)"/g)].map(m => m[1]));
  let rels = parts.get('word/_rels/document.xml.rels').toString('utf8');
  rels = rels.replace(/<Relationship [^>]*\/>/g, r => {
    const id = (/Id="([^"]+)"/.exec(r) || [])[1];
    if (!/\/image"/.test(r) || (used.has(id) && !id.startsWith('rIdAmkNote'))) return r;
    const target = (/Target="([^"]+)"/.exec(r) || [])[1] || '';
    parts.delete(target.startsWith('/') ? target.slice(1) : path.posix.join('word', target));
    return '';
  });
  rels = rels.replace('</Relationships>', `${images.map((im, i) => `<Relationship Id="rIdAmkNote${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${im.name}"/>`).join('')}</Relationships>`);
  parts.set('word/_rels/document.xml.rels', Buffer.from(rels));
  for (const im of images) parts.set(`word/media/${im.name}`, im.data);
  let types = parts.get('[Content_Types].xml').toString('utf8');
  for (const [ext, type] of [['png', 'image/png'], ['jpeg', 'image/jpeg']]) {
    if (images.some(im => im.name.endsWith(ext)) && !new RegExp(`Extension="${ext}"`, 'i').test(types)) types = types.replace('</Types>', `<Default Extension="${ext}" ContentType="${type}"/></Types>`);
  }
  parts.set('[Content_Types].xml', Buffer.from(types));
  fs.writeFileSync(out, zip([...parts], MARK));

  console.log(`${out}: ${blocks.filter(b => b.kind === 'h').length} heading(s), ${images.length} screenshot(s), ${from ? `in the look of ${from}` : 'in a plain look (no earlier release\'s .docx in release-notes/: the user\'s last note to the client, copied to release-notes/template.docx, gives it that look)'}.`);
  if (from && t.cover.length) {
    console.log(`Its cover is that document's${cover.length ? ', changed by the lines above client.md\'s first heading' : ''}. The cover's text, for those lines ("<text on it> => <this release's>": the date, each app's version):`);
    for (const l of t.cover.flatMap(k => textOf(k).split('\n'))) if (l.trim()) console.log(`  ${l.trim()}`);
    if (lines.length) console.log(`Not used, as the cover is that document's: ${lines.join('; ')}.`);
  }
  if (notFound.length) console.log(`Not on the cover, so not changed: ${notFound.join('; ')}.`);
  console.log('Open it and look through it before it goes to the client. It is made again from client.md each time: change client.md, not the document.');
  return 0;
}

function where() {
  const dir = folder();
  const file = path.join(dir, 'client.md');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, (read('specs/_templates/client-note.md') || '# What\'s new\n\n# What\'s fixed\n').replace(/<date>/g, new Date().toISOString().slice(0, 10)));
  }
  const name = path.basename(dir);
  console.log(`The client's release note for ${name === 'next' ? 'the next release' : `release ${name}`}: ${file}. Add the change that was just done and tested, in the client's words (from its spec: what they can do now, not how it was built):`);
  console.log('  - a line under What\'s new (a feature) or What\'s fixed (a bug); what they should test, and any known issue, under those headings;');
  console.log(`  - a section for each screen it changed, numbered on from the last: "**<n>. <screen>** (iPhone, or Android)", a sentence on what's on it, then its screenshot, copied from the check that passed (.amk/evidence/<id>/<device>/screenshots/) into ${dir}/screens/, as ![<screen>](screens/<file>.png). A screen that needs data the test account has none of: ask the user which environment and account has it, after the first empty one.`);
  console.log(`Then, if the user wants the Word document now (m-release offers it too): node scripts/amk/client-note.js docx ${name}. Say in the PR that the client's release note has this change.`);
  return 0;
}

if (require.main === module) {
  const again = process.argv.includes('--again');
  const [cmd, arg] = process.argv.slice(2).filter(a => a !== '--again');
  if (cmd === 'docx' && (!arg || fs.existsSync(path.join(NOTES, arg)))) process.exitCode = docx(arg ? path.join(NOTES, arg) : folder(), again);
  else if (!cmd) process.exitCode = where();
  else { console.error(`Usage: node scripts/amk/client-note.js [docx [<folder in ${NOTES}/>] [--again]]`); process.exitCode = 2; }
}
module.exports = { zip, unzip, parse, children, imageSize, folder };
