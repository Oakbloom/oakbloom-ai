// Oakbloom - reads Word (.docx), Excel (.xlsx) and PowerPoint (.pptx, see deck.js) files as text, with nothing but
// Node.js itself: an Office file is a zip of XML files. The text is then attached to the message like a
// text file, so every model can read it.
'use strict';

const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const decks = require('./deck');
const { sniff } = require('./images');

// ---------- PDF: Mozilla's pdf.js in a locked-down Node process (see pdf-runner.mjs) ----------
const PDFJS = path.join(__dirname, '..', 'vendor', 'pdfjs');
const RUNNER = path.join(__dirname, 'pdf-runner.mjs');
function pdfText(name, buf) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--permission', `--allow-fs-read=${PDFJS}`, `--allow-fs-read=${RUNNER}`, RUNNER],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: {} });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${name} took too long to read.`)); }, 90_000);
    child.stdout.setEncoding('utf8');        // a letter such as å may lie across two pieces
    child.stdout.on('data', d => { out += d; if (out.length > 12_000_000) child.kill(); });
    child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', () => {
      clearTimeout(timer);
      let r; try { r = JSON.parse(out); } catch { return reject(new Error(`${name} could not be read${err ? `: ${err.trim().split('\n').pop()}` : '.'}`)); }
      if (!r.ok) return reject(new Error(`${name} could not be read: ${r.error}.`));
      if (r.empty === r.read) return reject(new Error(`${name} has no text in it: it is probably scanned pages (pictures). Add the pages as images instead, or copy the text.`));
      const notes = [];
      if (r.read < r.pages || r.cut) notes.push(`only the start was included (the file has ${r.pages} pages)`);
      if (r.empty) notes.push(`${r.empty} page${r.empty === 1 ? '' : 's'} had no text (probably pictures)`);
      resolve({ text: r.text.trim() + (r.cut || r.read < r.pages ? `\n\n(…the PDF continues after page ${r.read}; the rest could not be read.)` : ''), note: notes.join('; '), pages: r.pages });
    });
    child.stdin.on('error', () => {});       // it ended before it had read the file: 'close' tells why
    child.stdin.end(buf);
  });
}

const MAX_INPUT = 40 * 1024 * 1024;          // the file itself
const MAX_PART = 60 * 1024 * 1024;           // one unpacked XML part (guards against zip bombs)
const MAX_TEXT = 4_000_000;                  // what is kept of one document
const INLINE = 40_000;                       // up to this much text goes into the message in full (about 10k tokens)

// ---------- zip ----------
function unzip(buf) {
  // The central directory lists every entry; find its end record from the back of the file.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a valid Office file (no zip directory)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    entries.set(name, { method, csize, usize, local });
    p += 46 + nlen + xlen + clen;
  }
  return {
    names: [...entries.keys()],
    has: name => entries.has(name),
    size: name => (entries.has(name) ? entries.get(name).usize : 0),
    text(name) { const b = this.bytes(name); return b && b.toString('utf8'); },
    bytes(name) {
      const e = entries.get(name);
      if (!e) return null;
      if (e.usize > MAX_PART) throw new Error(`${name} is too large`);
      const lp = e.local;
      if (buf.readUInt32LE(lp) !== 0x04034b50) throw new Error('damaged zip entry');
      const start = lp + 30 + buf.readUInt16LE(lp + 26) + buf.readUInt16LE(lp + 28);
      const data = buf.subarray(start, start + e.csize);
      if (e.method === 0) return data;
      if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX_PART });
      throw new Error('unsupported zip compression');
    },
  };
}

// ---------- XML helpers (the Office XML is regular enough for this) ----------
const { unxml, attr } = decks;
const clean = s => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// ---------- Word ----------
function docxText(zip) {
  const parts = ['word/document.xml'];
  for (const n of zip.names) if (/^word\/(footnotes|endnotes)\.xml$/.test(n)) parts.push(n);
  const out = [];
  for (const part of parts) {
    const xml = zip.text(part);
    if (!xml) continue;
    out.push(wordBody(xml));
  }
  return clean(out.join('\n\n'));
}
function wordBody(xml) {
  // Tables become Markdown-like rows; paragraphs become lines; headings get "#".
  let s = xml;
  s = s.replace(/<w:tbl>([\s\S]*?)<\/w:tbl>/g, (m, tbl) => {
    const rows = [...tbl.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)].map(r =>
      '| ' + [...r[0].matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)].map(c => paraText(c[0]).replace(/\n+/g, ' ').replace(/\|/g, '/').trim()).join(' | ') + ' |');
    if (rows.length > 1) rows.splice(1, 0, rows[0].replace(/[^|]+/g, ' --- '));
    return `\u0001${rows.join('\n')}\u0001`;
  });
  return s.split('\u0001').map((chunk, i) => (i % 2 ? `\n${chunk}\n` : paraText(chunk))).join('\n');
}
function paraText(xml) {
  const lines = [];
  for (const p of xml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g)) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p[0]);
    const list = /<w:numPr>/.test(p[0]) || (style && /^List/i.test(style[1]));
    let t = '';
    for (const r of p[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) t += r[1] != null ? unxml(r[1]) : r[2] === 'tab' ? '\t' : '\n';
    if (!t.trim()) { lines.push(''); continue; }
    const h = style && /^(?:Heading|Rubrik)(\d)$/i.exec(style[1]);
    lines.push(h ? `${'#'.repeat(Math.min(6, +h[1]))} ${t.trim()}` : style && /^Title$|^Rubrik$/i.test(style[1]) ? `# ${t.trim()}` : list ? `- ${t.trim()}` : t);
  }
  return lines.join('\n');
}

// ---------- Excel ----------
function colIndex(ref) { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
// 2.180.1: Excel keeps a date as a number of days; only the cell's style says that it is one. Which styles are dates or times:
// 'date', 'time' (also hours over 24) or null, by the number a cell's s="…" gives.
function dateStyles(zip) {
  const xml = zip.text('xl/styles.xml') || '', codes = {};
  for (const [tag] of xml.matchAll(/<numFmt\b[^>]*>/g)) codes[attr(tag, 'numFmtId')] = attr(tag, 'formatCode') || '';
  const list = (/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml) || [])[1] || '';
  return [...list.matchAll(/<xf\b[^>]*>/g)].map(([tag]) => {
    const id = Number(attr(tag, 'numFmtId')) || 0;
    if (codes[id] == null) return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? 'date' : (id >= 18 && id <= 21) || (id >= 45 && id <= 47) ? 'time' : null;
    const code = codes[id].split(';')[0].replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '');
    return /general|standard/i.test(code) ? null : /[yd]/i.test(code) ? 'date' : /[hs]/i.test(code) ? 'time' : null;
  });
}
function dateText(v, kind, from1904) {
  const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 2958466) return v;
  const secs = Math.round(n * 86400), two = x => String(x).padStart(2, '0');
  const clock = s => `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}${s % 60 ? `:${two(s % 60)}` : ''}`;
  if (kind === 'time' || n < 1) return clock(secs);
  // (Excel counts a 29 February 1900 that never was: days before 1 March 1900 are one off)
  const d = new Date(Date.UTC(1899, 11, 30) + ((from1904 ? 1462 : n < 61 ? 1 : 0) * 86400 + secs) * 1000);
  return d.toISOString().slice(0, 10) + (secs % 86400 ? ` ${clock(secs % 86400)}` : '');
}
function xlsxText(zip) {
  const shared = [];
  const ss = zip.text('xl/sharedStrings.xml');
  if (ss) for (const si of ss.matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)) shared.push([...(si[1] || '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => unxml(t[1])).join(''));
  const wb = zip.text('xl/workbook.xml') || '';
  const styles = dateStyles(zip), from1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(wb);
  const rels = zip.text('xl/_rels/workbook.xml.rels') || '';
  const target = {};
  for (const r of rels.matchAll(/<Relationship\b[^>]*>/g)) target[attr(r[0], 'Id')] = attr(r[0], 'Target');
  const sheets = [...wb.matchAll(/<sheet\b[^>]*\/?>/g)].map(m => {
    const t = target[attr(m[0], 'r:id')] || '';
    return { name: attr(m[0], 'name') || 'Sheet', path: t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`, hidden: attr(m[0], 'state') === 'hidden' };
  });
  const out = [];
  for (const sh of sheets) {
    const xml = zip.text(sh.path);
    if (!xml) continue;
    const rows = [];
    let maxCol = 0;
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(`<c${c[1]}>`, 'r'); const type = attr(`<c${c[1]}>`, 't');
        const inner = c[2] || '';
        let v = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1];
        if (type === 's' && v != null) v = shared[+v];
        else if (type === 'inlineStr') v = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => unxml(t[1])).join('');
        else if (type === 'b' && v != null) v = v === '1' ? 'TRUE' : 'FALSE';
        else if (v != null) { v = unxml(v); const kind = !type || type === 'n' ? styles[Number(attr(`<c${c[1]}>`, 's')) || 0] : null; if (kind) v = dateText(v, kind, from1904); }
        const f = (/<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(inner) || [])[1];
        if (v == null && f == null) continue;
        const i = ref ? colIndex(ref) : cells.length;
        cells[i] = (v == null ? '' : String(v)) + (f ? ` [=${unxml(f)}]` : '');
        maxCol = Math.max(maxCol, i + 1);
      }
      if (cells.some(x => x != null && x !== '')) rows.push(cells);
      if (rows.length >= 5000) break;
    }
    const lines = rows.map(r => Array.from({ length: maxCol }, (_, i) => csv(r[i] || '')).join(','));
    out.push(`## Sheet: ${sh.name}${sh.hidden ? ' (hidden)' : ''}\n` + (lines.length ? lines.join('\n') : '(empty)'));
  }
  return out.join('\n\n') + (out.length ? '\n\n(Cells with formulas show the last calculated value followed by [=FORMULA].)' : '');
}
const csv = s => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

// ---------- entry ----------
// The whole text of a file (no shortening), and the same shortening for any text (for project files).
async function fullText(name, buf) { return (await extract(name, buf, { full: true })).text; }
function keep(name, text, inline = INLINE) { return shrink(name, { text: String(text), note: '' }, false, inline); }

async function extract(name, buf, { full = false, pictures = false } = {}) {
  if (buf.length > MAX_INPUT) throw new Error(`${name} is too large (max ${MAX_INPUT / 1024 / 1024} MB).`);
  const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1];
  const kind = (ext || '').toLowerCase();
  if (kind === 'pdf') {
    if (buf.subarray(0, 1024).indexOf('%PDF') < 0) throw new Error(`${name} is not a valid PDF.`);
    return shrink(name, await pdfText(name, buf), full);
  }
  if (/^(doc|xls|ppt)$/.test(kind)) throw new Error(`${name} is an old Office format. Open it and save it as .${kind}x first.`);
  if (!/^(docx|docm|xlsx|xlsm|pptx|pptm)$/.test(kind)) throw new Error(`${name}: only PDF, Word, Excel and PowerPoint files (.pdf, .docx, .xlsx, .pptx) can be read.`);
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error(`${name} is not a valid Office file.`);
  const zip = unzip(buf);
  // The pictures of a presentation are kept on the side, and only when it is attached to a chat or a project.
  const deck = kind.startsWith('ppt') ? decks.read(zip, { pictures }) : null;
  let text = kind.startsWith('doc') ? docxText(zip) : kind.startsWith('xls') ? xlsxText(zip) : deck.text;
  if (!text.trim()) throw new Error(`${name} has no text in it.`);
  const pics = deck && deck.pictures.length ? savePictures(name, deck.pictures) : null;
  if (pics) text = `[pics:${pics.id}] The numbered pictures can be seen with view_picture.\n\n${text}`;
  const r = shrink(name, { text: text.slice(0, MAX_TEXT), note: '' }, full);
  return pics ? { ...r, pics } : r;
}

// ---------- pictures of a presentation: kept on disk and looked at one by one ----------
// A picture costs the model up to about 1,170 tokens and 8 seconds, so the message only says where the pictures are;
// the model sees one when it asks for it. Only a chat with such a file gets the tool.
const PIC_POINTS = 1_200_000;                // the same limit as a picture of the browser pane (2.112)
const picsDir = id => { if (!/^[0-9a-f]{12}$/.test(String(id))) throw new Error('there are no such pictures'); return path.join(DOCS_DIR, `${id}-pics`); };
function savePictures(name, list) {
  const id = require('node:crypto').randomBytes(6).toString('hex'), dir = picsDir(id);
  fs.mkdirSync(dir, { recursive: true });
  for (const p of list) fs.writeFileSync(path.join(dir, String(p.n)), p.buf);
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ name, pictures: list.map(p => ({ n: p.n, slide: p.slide })) }));
  // The Core cannot make a picture smaller; the window does it for these and sends them back (putPicture).
  return { id, big: list.filter(p => p.width * p.height > PIC_POINTS).map(p => p.n), points: PIC_POINTS };
}
function picture(id, n) {
  let index; try { index = JSON.parse(fs.readFileSync(path.join(picsDir(id), 'index.json'), 'utf8')); } catch { throw new Error('those pictures are no longer stored'); }
  const p = index.pictures.find(x => x.n === Number(n));
  if (!p) throw new Error(`"${index.name}" has pictures 1-${index.pictures.length}`);
  return { ...p, name: index.name, file: path.join(picsDir(id), String(p.n)), get buf() { return fs.readFileSync(this.file); } };
}
function putPicture(id, n, buf) {
  if (!sniff(buf)) throw new Error('not a picture');
  fs.writeFileSync(picture(id, n).file, buf);
}
const PIC_DEFS = [{ type: 'function', function: { name: 'view_picture', description: 'See a numbered picture of an attached presentation.',
  parameters: { type: 'object', properties: { pics: { type: 'string', description: 'The id from [pics:id]' }, number: { type: 'integer' } }, required: ['pics', 'number'] } } }];
function viewPicture(a, allowed) {
  try {
    const id = String(a.pics || '').replace(/^\[?pics:|\]$/g, '');
    if (!allowed.includes(id)) throw new Error(`there are no pictures "${a.pics}" in this chat`);
    const p = picture(id, a.number);
    return { ok: true, image: p.buf, text: `Picture ${p.n} of "${p.name}", on slide ${p.slide}. The screenshot follows.`, summary: `slide ${p.slide}`, sources: [] };
  } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message, sources: [] }; }
}
const textsOf = messages => messages.flatMap(m => ((m.data && m.data.files) || []).map(f => String(f.text || '')));
const picsIn = texts => [...new Set(texts.flatMap(t => [...t.matchAll(/\[pics:([0-9a-f]{12})\]/g)].map(x => x[1])))];

// ---------- large documents: kept on disk and searched by the model ----------
// A 450-page manual does not fit in what the model can read at once (Qwen4: 32k tokens). Such a document is
// saved in data/docs; the message gets an overview with its start, and the model reads the rest with
// search_document and read_document (pages of a PDF, numbered parts of other files).
let DOCS_DIR = null;
function configure(dataDir) { DOCS_DIR = path.join(dataDir, 'docs'); }
function shrink(name, r, full, inline = INLINE) {
  if (full || r.text.length <= inline) return r;
  const id = require('node:crypto').randomBytes(6).toString('hex');
  fs.mkdirSync(DOCS_DIR, { recursive: true });
  fs.writeFileSync(path.join(DOCS_DIR, `${id}.json`), JSON.stringify({ name, created: new Date().toISOString(), text: r.text }));
  const parts = split(r.text);
  const unit = parts.pdf ? 'pages' : 'parts';
  const start = r.text.slice(0, 8000);
  const overview = `[doc:${id}] Large document "${name}": ${parts.list.length} ${unit}, ${Math.round(r.text.length / 1000)}k characters. ` +
    `It is too long to include in full; below is only its start. To answer about it, use search_document (doc "${id}") to find the right ${unit} ` +
    `and read_document to read them.\n\n${start}\n\n(…the document continues.)`;
  return { text: overview, note: `${parts.list.length} ${unit}: too long to include in full, so the model searches it and reads the ${unit} it needs`, doc: id };
}
function load(id) {
  if (!/^[0-9a-f]{12}$/.test(String(id))) throw new Error(`there is no document "${id}"`);
  try { return JSON.parse(fs.readFileSync(path.join(DOCS_DIR, `${id}.json`), 'utf8')); } catch { throw new Error(`there is no document "${id}" (it may have been removed)`); }
}
function split(text) {
  const marks = [...text.matchAll(/^--- Page (\d+) ---$/gm)];
  if (marks.length) {
    return { pdf: true, list: marks.map((m, i) => ({ n: +m[1], text: text.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : text.length).trim() })) };
  }
  // Other files: parts of about 4,000 characters, cut at paragraph breaks.
  const list = []; let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + 4000);
    if (end < text.length) { const b = text.lastIndexOf('\n\n', end); if (b > i + 1500) end = b; }
    list.push({ n: list.length + 1, text: text.slice(i, end).trim() }); i = end;
  }
  return { pdf: false, list };
}
const words = s => (String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
function search(id, query, max = 5) { const doc = load(id); return searchIn(doc.name, split(doc.text), query, max); }
// `more`: how the rest of a page is read (a PDF on the web has no read_document).
function searchIn(name, { pdf, list }, query, max = 5, more = 'with read_document') {
  const terms = [...new Set(words(query).filter(w => w.length >= 2))];
  if (!terms.length) throw new Error('give some words to search for');
  const lower = list.map(p => p.text.toLowerCase());
  const df = terms.map(t => lower.filter(x => x.includes(t)).length);
  const scored = list.map((p, i) => {
    let score = 0, hits = 0;
    terms.forEach((t, k) => { if (!df[k]) return; const c = lower[i].split(t).length - 1; if (c) { hits++; score += Math.log(1 + c) * Math.log(1 + list.length / df[k]); } });
    return { p, i, score: score * (1 + hits), hits };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.min(8, max));
  const unit = pdf ? 'Page' : 'Part';
  if (!scored.length) return { text: `No ${unit.toLowerCase()}s of "${name}" contain ${terms.map(t => `"${t}"`).join(', ')}. Try other words (synonyms, the document's own terms, or English/Swedish).`, count: 0 };
  const out = scored.map(({ p, i }, rank) => {
    // The best match comes as the whole page (models often answer from the excerpts alone and skip
    // read_document); the others as a passage.
    if (rank === 0 && p.text.length <= 6000) return `## ${unit} ${p.n} (whole ${unit.toLowerCase()})\n${p.text}`;
    // The passage around the place where most of the words are close together.
    // Rare words count most (a word on every page says little about where the answer is).
    const L = lower[i]; let best = 0, bestN = -1;
    const weight = terms.map((t, k) => (df[k] ? Math.log(1 + list.length / df[k]) : 0));
    for (let pos = 0; pos < L.length; pos += 100) {
      const win = L.slice(pos, pos + 800);
      const n = terms.reduce((sum, t, k) => sum + (win.includes(t) ? weight[k] : 0), 0);
      if (n > bestN + 1e-9) { bestN = n; best = pos; }
    }
    const from = Math.max(0, best - 100);
    return `## ${unit} ${p.n}\n${from ? '…' : ''}${p.text.slice(from, from + 900).trim()}${from + 900 < p.text.length ? '…' : ''}`;
  });
  return { text: `Best matches in "${name}" for ${terms.join(' ')} (most relevant first; read whole ${unit.toLowerCase()}s ${more}):\n\n${out.join('\n\n')}`, count: scored.length, best: scored[0].p.n };
}
function read(id, from, to) {
  const doc = load(id), { pdf, list } = split(doc.text);
  const a = Math.max(1, parseInt(from, 10) || 1), b = Math.min(Math.max(a, parseInt(to, 10) || a), a + 5);
  const pick = list.filter(p => p.n >= a && p.n <= b);
  if (!pick.length) throw new Error(`"${doc.name}" has ${pdf ? 'pages' : 'parts'} 1–${list.length ? list[list.length - 1].n : 0}`);
  let text = pick.map(p => `## ${pdf ? 'Page' : 'Part'} ${p.n}\n${p.text || '(no text)'}`).join('\n\n');
  if (text.length > 24000) text = text.slice(0, 24000) + '\n…(cut: read fewer pages at a time)';
  return { text, count: pick.length, last: list[list.length - 1].n };
}

const DEFS = [
  { type: 'function', function: { name: 'search_document',
    description: 'Search a large attached document (one marked [doc:id]) for words and get the best matching pages or parts with a passage of each. ' +
      'Use the words the document itself would use; search again with other words if nothing fits.',
    parameters: { type: 'object', properties: { doc: { type: 'string', description: 'The document id from [doc:id]' }, query: { type: 'string', description: 'Words to look for' } }, required: ['doc', 'query'] } } },
  { type: 'function', function: { name: 'read_document',
    description: 'Read whole pages (of a PDF) or parts (of other files) of a large attached document, at most 6 at a time.',
    parameters: { type: 'object', properties: { doc: { type: 'string' }, from: { type: 'integer', description: 'First page or part' }, to: { type: 'integer', description: 'Last page or part (default: same as from)' } }, required: ['doc', 'from'] } } },
];
function toolLabel(name, a) {
  if (name === 'search_document') return `Searching the document: ${String(a.query || '').slice(0, 80)}`;
  if (name === 'read_document') return `Reading the document: ${a.to && a.to !== a.from ? `pages ${a.from}–${a.to}` : `page ${a.from}`}`;
  return null;
}
function toolExecute(name, a, allowed) {
  try {
    if (!allowed.includes(String(a.doc))) throw new Error(`there is no document "${a.doc}" in this chat`);
    if (name === 'search_document') { const r = search(a.doc, a.query); return { ok: true, text: r.text, summary: r.count ? `${r.count} match${r.count === 1 ? '' : 'es'}` : 'nothing found', sources: [] }; }
    if (name === 'read_document') { const r = read(a.doc, a.from, a.to); return { ok: true, text: r.text, summary: `${r.count} page${r.count === 1 ? '' : 's'}`, sources: [] }; }
  } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message, sources: [] }; }
  return null;
}
// The large documents attached somewhere in a chat (their ids), from the stored messages.
function idsIn(messages) {
  const ids = new Set();
  for (const m of messages) for (const f of (m.data && m.data.files) || []) for (const x of String(f.text || '').matchAll(/\[doc:([0-9a-f]{12})\]/g)) ids.add(x[1]);
  return [...ids];
}

// Removes stored documents nothing refers to any more. Only ones older than minAgeMs: a document of a file
// just attached is stored before the message that refers to it is sent.
function sweep(keepIds, minAgeMs = 60 * 60 * 1000) {
  let removed = 0, bytes = 0;
  let names = []; try { names = fs.readdirSync(DOCS_DIR); } catch { return { removed, bytes }; }
  for (const n of names) {
    const m = /^([0-9a-f]{12})(?:\.json|-pics)$/.exec(n); if (!m || keepIds.has(m[1])) continue;
    const f = path.join(DOCS_DIR, n);
    try { const st = fs.statSync(f); if (Date.now() - st.mtimeMs < minAgeMs) continue; fs.rmSync(f, { recursive: true }); removed++; bytes += st.size; } catch {}
  }
  return { removed, bytes };
}
// 2.27.1: the whole text of a kept document (for showing a pasted text in full).
function textOf(id) { return String(load(id).text || ''); }
// The pages of a PDF from the web (tools.js): [{ n, text }].
async function pdfPages(name, buf) { const { text } = await pdfText(name, buf); const s = split(text); return s.list.length ? s.list : [{ n: 1, text }]; }
module.exports = { pdfPages, searchIn, PIC_DEFS, viewPicture, picture, putPicture, picsIn, textsOf, textOf, sweep, extract, fullText, keep, unzip, configure, search, read, idsIn, DEFS, toolLabel, toolExecute };
