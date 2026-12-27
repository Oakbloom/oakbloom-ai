// Oakbloom - what is in a PowerPoint file: the text of each slide, its charts and SmartArt written out as text (exact
// numbers, and far fewer tokens than a picture), and its pictures (2.113). docs.js opens the zip and keeps the pictures.
'use strict';

const path = require('node:path').posix;
const crypto = require('node:crypto');
const { sniff } = require('./images');

const MAX_PICTURES = 60;
const MAX_PICTURE_BYTES = 30 * 1024 * 1024;
const MIN_POINTS = 48;                       // smaller than this is a bullet or an icon
const MIN_EMU = 360_000;                     // the same for how it is shown on the slide: 1 cm
const MAX_ROWS = 100;                        // of one chart

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (m, hex, dec, name) =>
  { if (name) return ENT[name.toLowerCase()]; const n = parseInt(hex || dec, hex ? 16 : 10); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; });
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? unxml(m[1]) : null; };
const texts = (xml, tag = 'a:t') => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => unxml(m[1]));
const block = (xml, tag) => { const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml || ''); return m ? m[1] : ''; };
// Paragraphs as lines; a line break inside one is a space, and the automatic slide number is left out.
const paragraphs = xml => [...xml.replace(/<a:fld\b[^>]*type="slidenum"[\s\S]*?<\/a:fld>/g, '').replace(/<a:br\b/g, '<a:t> </a:t><a:br').matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)]
  .map(p => texts(p[1]).join('')).filter(t => t.trim());
const line = (s, max = 200) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

// The files a part points to: id -> { type: 'image' | 'chart' | …, path }.
function relations(zip, part) {
  const out = new Map();
  const xml = zip.text(path.join(path.dirname(part), '_rels', `${path.basename(part)}.rels`)) || '';
  for (const [tag] of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    if (attr(tag, 'TargetMode') === 'External') continue;
    const target = attr(tag, 'Target') || '';
    out.set(attr(tag, 'Id'), { type: (attr(tag, 'Type') || '').split('/').pop(), path: target.startsWith('/') ? target.slice(1) : path.join(path.dirname(part), target) });
  }
  return out;
}

// The slides in the order they are shown (the file names keep the order they were made in).
function slidesOf(zip) {
  const rels = relations(zip, 'ppt/presentation.xml');
  const list = block(zip.text('ppt/presentation.xml'), 'p:sldIdLst');
  const shown = [...list.matchAll(/<p:sldId\b[^>]*>/g)].map(m => (rels.get(attr(m[0], 'r:id')) || {}).path).filter(p => p && zip.has(p));
  if (shown.length) return shown;
  const number = n => Number(/(\d+)\.xml$/.exec(n)[1]);
  return zip.names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => number(a) - number(b));
}

// ---------- charts ----------
const cell = v => line(v).replace(/\|/g, '/');
// A calculated 0.30000000000000004 is written 0.3.
const number = v => (v.trim() !== '' && Number.isFinite(Number(v)) ? String(Number(Number(v).toPrecision(10))) : v);
function dateOf(v) {
  const d = new Date(Date.UTC(1899, 11, 30) + Number(v) * 86400000);
  return Number.isNaN(d.getTime()) ? v : d.toISOString().slice(0, 10);
}
// The values a chart keeps from its Excel sheet: <c:pt idx="0"><c:v>…</c:v></c:pt>, with gaps where a cell was empty.
function points(xml) {
  const level = /<c:lvl>[\s\S]*?<\/c:lvl>/.exec(xml);          // grouped categories: the innermost level
  const date = /[yd]/i.test(block(xml, 'c:formatCode').replace(/"[^"]*"|\[[^\]]*\]|general|standard/gi, ''));
  const isNumber = /<c:num(?:Cache|Lit)>/.test(xml);
  const out = [];
  for (const m of (level ? level[0] : xml).matchAll(/<c:pt\b([^>]*)>([\s\S]*?)<\/c:pt>/g)) {
    const v = unxml(block(m[2], 'c:v'));
    out[Number(attr(m[1], 'idx'))] = !isNumber ? v : date ? dateOf(v) : number(v);
  }
  return out;
}
function table(head, columns) {
  const count = Math.max(0, ...columns.map(c => c.length));
  const rows = Array.from({ length: Math.min(count, MAX_ROWS) }, (_, i) => columns.map(c => cell(c[i] ?? '')).join(' | '));
  if (count > MAX_ROWS) rows.push(`(${count - MAX_ROWS} more rows)`);
  return [head.map(cell).join(' | '), ...rows].join('\n');
}
function chartText(xml) {
  const kinds = [...new Set([...block(xml, 'c:plotArea').matchAll(/<c:(\w+?)(?:3D)?Chart>/g)].map(m => (m[1] === 'bar' && /<c:barDir val="col"/.test(xml) ? 'column' : m[1])))];
  const title = line(texts(block(xml.split('<c:plotArea>')[0], 'c:title')).join(''));
  const axes = [...xml.matchAll(/<c:(?:cat|val|date)Ax>[\s\S]*?<\/c:(?:cat|val|date)Ax>/g)].map(m => line(texts(block(m[0], 'c:title')).join(''))).filter(Boolean);
  const series = [...xml.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)].map(([s], i) => ({
    name: line(unxml(block(block(s, 'c:tx'), 'c:v'))) || `Series ${i + 1}`,
    x: points(block(s, 'c:cat') || block(s, 'c:xVal')), y: points(block(s, 'c:val') || block(s, 'c:yVal')), size: points(block(s, 'c:bubbleSize')) }));
  if (!series.some(s => s.y.length)) return '';
  const head = `Chart (${kinds.join(' and ') || 'unknown kind'})${title ? `: ${title}` : ''}${axes.length ? ` [axes: ${axes.join('; ')}]` : ''}`;
  // Series that share their categories become one table; those of a scatter chart have their own.
  const same = series.every(s => !s.size.length && (!s.x.length || s.x.join('\n') === series[0].x.join('\n')));
  if (same) return `${head}\n${table([series[0].x.length ? 'Category' : 'Row', ...series.map(s => s.name)], [series[0].x.length ? series[0].x : series[0].y.map((_, i) => i + 1), ...series.map(s => s.y)])}`;
  return [head, ...series.map(s => `${s.name}\n${table(['x', 'y', ...(s.size.length ? ['size'] : [])], [s.x, s.y, ...(s.size.length ? [s.size] : [])])}`)].join('\n');
}
// The newer kinds (waterfall, treemap, funnel, histogram …) have a format of their own.
function chartExText(xml) {
  const kinds = [...new Set([...xml.matchAll(/<cx:series\b[^>]*>/g)].map(m => attr(m[0], 'layoutId')).filter(Boolean))];
  const title = line(texts(block(xml, 'cx:title')).join(''));
  const columns = [...block(xml, 'cx:chartData').matchAll(/<cx:(str|num)Dim\b([^>]*)>([\s\S]*?)<\/cx:\1Dim>/g)].map(m => {
    const values = [];
    for (const p of block(m[3], 'cx:lvl').matchAll(/<cx:pt\b([^>]*)>([\s\S]*?)<\/cx:pt>/g)) values[Number(attr(p[1], 'idx'))] = m[1] === 'num' ? number(unxml(p[2])) : unxml(p[2]);
    return { name: m[1] === 'num' ? 'Value' : 'Category', values };
  });
  if (!columns.some(c => c.values.length)) return '';
  return `Chart (${kinds.join(' and ') || 'unknown kind'})${title ? `: ${title}` : ''}\n${table(columns.map(c => c.name), columns.map(c => c.values))}`;
}
function smartArtText(xml) {
  const items = [...xml.matchAll(/<dgm:pt\b[\s\S]*?<\/dgm:pt>/g)].map(m => line(paragraphs(m[0]).join(' '))).filter(Boolean);
  return items.length ? `Diagram (SmartArt):\n${items.map(t => `- ${t}`).join('\n')}` : '';
}

// ---------- pictures ----------
// Width and height from the first bytes of the file, or null.
function sizeOf(buf) {
  const type = sniff(buf);
  if (type === 'image/png') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (type === 'image/gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  if (type === 'image/webp') {
    const kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }; }
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (type === 'image/jpeg') {
    for (let i = 2; i + 9 < buf.length && buf[i] === 0xff;) {
      const mark = buf[i + 1];
      if (mark === 0xff) { i++; continue; }
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}
// The pictures shown on a slide: { path, alt }. Not its background, picture bullets or icons.
function picturesOn(xml, rels) {
  const found = new Map();
  const add = (id, alt) => { const r = rels.get(id); if (r && r.type === 'image' && !found.has(r.path)) found.set(r.path, { path: r.path, alt }); };
  const body = xml.replace(/<p:bg>[\s\S]*?<\/p:bg>|<a:buBlip>[\s\S]*?<\/a:buBlip>/g, '');
  const rest = body.replace(/<p:pic(?:\s[^>]*)?>[\s\S]*?<\/p:pic>/g, pic => {
    const shown = /<a:ext\s[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(block(pic, 'p:spPr'));
    if (shown && Math.max(+shown[1], +shown[2]) < MIN_EMU) return '';
    add(attr((/<a:blip\b[^>]*>/.exec(pic) || [''])[0], 'r:embed'), line(attr((/<p:cNvPr\b[^>]*>/.exec(pic) || [''])[0], 'descr')));
    return '';
  });
  for (const [tag] of rest.matchAll(/<a:blip\b[^>]*>/g)) add(attr(tag, 'r:embed'), '');       // shapes filled with a picture
  return [...found.values()];
}

// { text, pictures: [{ n, slide, buf, width, height }] }. Without `pictures` only their descriptions are in the text.
function read(zip, { pictures = false } = {}) {
  const slides = slidesOf(zip).map((part, i) => {
    const xml = zip.text(part) || '', rels = relations(zip, part);
    return { n: i + 1, xml, rels, shown: picturesOn(xml, rels) };
  });
  // A picture on many slides is a logo or decoration.
  const uses = new Map();
  for (const s of slides) for (const p of s.shown) uses.set(p.path, (uses.get(p.path) || 0) + 1);
  const logo = p => uses.get(p) >= 3 && uses.get(p) > slides.length / 3;
  const kept = new Map(), numbers = new Map(), list = [];      // by path; by content (the same picture under two names)
  const numberOf = (file, slide) => {
    if (kept.has(file)) return kept.get(file);
    let n = null;
    const buf = zip.size(file) <= MAX_PICTURE_BYTES ? zip.bytes(file) : null, size = buf && sizeOf(buf);
    if (size && Math.min(size.width, size.height) >= MIN_POINTS) {
      const hash = crypto.createHash('sha1').update(buf).digest('hex');
      n = numbers.get(hash) || null;
      if (!n && list.length < MAX_PICTURES) { n = list.length + 1; numbers.set(hash, n); list.push({ n, slide, buf, ...size }); }
    } else if (size) n = 0;                                     // tiny
    kept.set(file, n);
    return n;
  };
  const text = slides.map(({ n, xml, rels, shown }) => {
    const parts = [paragraphs(xml).join('\n')];
    for (const r of rels.values()) {
      const make = { chart: chartText, chartEx: chartExText, diagramData: smartArtText }[r.type];
      const t = make && zip.has(r.path) ? make(zip.text(r.path)) : '';
      if (t) parts.push(t);
    }
    for (const p of shown) {
      if (logo(p.path)) continue;
      const number = pictures ? numberOf(p.path, n) : null;
      if (number) parts.push(`(Picture ${number}${p.alt ? `: ${p.alt}` : ''})`);
      else if (number === null && (pictures || p.alt)) parts.push(`(Picture that cannot be shown${p.alt ? `: ${p.alt}` : ''})`);
    }
    const notes = [...rels.values()].find(r => r.type === 'notesSlide');
    const said = notes && zip.has(notes.path) ? line(paragraphs(zip.text(notes.path)).join(' '), 20_000) : '';
    if (said) parts.push(`(Speaker notes: ${said})`);
    const body = parts.filter(Boolean).join('\n');
    return { body, text: `## Slide ${n}${/<p:sld\b[^>]*\sshow="0"/.test(xml) ? ' (hidden)' : ''}\n${body}` };
  });
  return { text: text.some(s => s.body) ? text.map(s => s.text).join('\n\n') : '', pictures: list };
}

module.exports = { read, sizeOf, unxml, attr };
