// Oakbloom Core - making Word and Excel files (2.22), in plain Node: no packages, no programs. PowerPoint: pptx.js, PDF: pdf.js.
// makeDocx(markdown) builds a .docx from Markdown (headings, paragraphs, bold/italic/code, links, lists, tables,
// quotes, code blocks, page breaks); makeXlsx(sheets) builds an .xlsx from rows (numbers, text, dates, formulas).
'use strict';
const zlib = require('node:zlib');
const { makePptx } = require('./pptx');
const { makePdf } = require('./pdf');
const { spans, blocks } = require('./markdown');

// ---------- zip (stored entries deflated; CRC-32 own table, works on every Node) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(files) {
  const parts = [], central = [];
  let off = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const [name, content] of files) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = zlib.deflateRawSync(raw, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nameBuf, comp); central.push(c, nameBuf);
    off += h.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

// Text that is safe inside XML (also drops control characters Word refuses).
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---------- Word ----------
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const FONT = 'Calibri', MONO = 'Consolas';

// Inline Markdown (markdown.js) -> Word's runs.
function inline(text, ctx, base = {}) {
  const run = f => {
    // (in the order Word's own format asks for)
    const pr = [f.link && ctx && '<w:rStyle w:val="Hyperlink"/>', f.code && `<w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/>`,
      f.b && '<w:b/>', f.i && '<w:i/>', f.s && '<w:strike/>', f.code && '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>'].filter(Boolean).join('');
    const body = f.text.split('\n').map((p, i) => (i ? '<w:br/>' : '') + `<w:t xml:space="preserve">${esc(p)}</w:t>`).join('');
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${body}</w:r>`;
  };
  let out = '', link = null;
  for (const f of spans(text, base)) {
    const l = (ctx && f.link) || null;
    if (l !== link) { if (link) out += '</w:hyperlink>'; if (l) out += `<w:hyperlink r:id="${ctx.link(l.url)}" w:history="1">`; link = l; }
    out += run(f);
  }
  return out + (link ? '</w:hyperlink>' : '');
}

function para(runs, { style, num, align, keepNext, spacingAfter } = {}) {
  const pr = [style && `<w:pStyle w:val="${style}"/>`, keepNext && '<w:keepNext/>', num && `<w:numPr><w:ilvl w:val="${num.level}"/><w:numId w:val="${num.id}"/></w:numPr>`,
    spacingAfter != null && `<w:spacing w:after="${spacingAfter}"/>`, align && `<w:jc w:val="${align}"/>`].filter(Boolean).join('');
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${runs}</w:p>`;
}

function table(rows, ctx) {
  const cols = Math.max(...rows.map(r => r.cells.length));
  const width = 9070;   // text width of the A4 page with 2.5 cm margins, in twentieths of a point (2.32.6: was Letter's, so tables stuck out)
  // Columns share the width by how much text they hold (min 8 %).
  const lens = Array.from({ length: cols }, (_, c) => Math.max(3, ...rows.map(r => String(r.cells[c] || '').length)));
  const total = lens.reduce((a, b) => a + Math.min(b, 60), 0);
  const ws = lens.map(l => Math.max(Math.round(width * 0.08), Math.round(width * Math.min(l, 60) / total)));
  const grid = `<w:tblGrid>${ws.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const body = rows.map((r, ri) => {
    const head = ri === 0 && r.head;
    const cells = Array.from({ length: cols }, (_, c) => {
      const t = r.cells[c] == null ? '' : r.cells[c];
      const align = r.align && r.align[c];
      return `<w:tc><w:tcPr><w:tcW w:w="${ws[c]}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E8F1EC"/>' : ''}</w:tcPr>` +
        para(inline(t, ctx, head ? { b: true } : {}), { style: 'TableText', align: align === 'right' ? 'right' : align === 'center' ? 'center' : null }) + '</w:tc>';
    }).join('');
    return `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="OakTable"/><w:tblW w:w="${width}" w:type="dxa"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>${grid}${body}</w:tbl>` + para('', { spacingAfter: 0 });
}

// Markdown -> the body of word/document.xml, plus the lists' numbering and the links.
function docxBody(md, ctx) {
  const ids = new Map();
  return blocks(md).map(b => {
    if (b.type === 'code') return b.lines.map(c => para(`<w:r><w:t xml:space="preserve">${esc(c)}</w:t></w:r>`, { style: 'Code' })).join('\n') + '\n' + para('', { spacingAfter: 0 });
    if (b.type === 'break') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    if (b.type === 'heading') {
      const style = b.level === 1 && !ctx.hadTitle && !ctx.title ? 'Title' : `Heading${Math.min(b.level, 4)}`;
      if (style === 'Title') ctx.hadTitle = true;
      return para(inline(b.text, ctx), { style, keepNext: true });
    }
    if (b.type === 'rule') return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr></w:pPr></w:p>';
    if (b.type === 'table') return table(b.rows, ctx);
    if (b.type === 'item') {
      if (!ids.has(b.list)) ids.set(b.list, ctx.newList(b.list.ordered, b.list.start));
      return para(inline(b.text, ctx), { style: 'ListParagraph', num: { id: ids.get(b.list), level: b.level } });
    }
    return para(inline(b.text, ctx), b.type === 'quote' ? { style: 'Quote' } : {});
  }).join('\n');
}

function docxStyles() {
  const h = (id, name, size, color, before, after, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/>${extra}</w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  return XML + `<w:styles ${W_NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="1F3B2D"/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>' +
    h('Heading1', 'heading 1', 32, '2F6B4F', 360, 120, '<w:outlineLvl w:val="0"/>') + h('Heading2', 'heading 2', 26, '2F6B4F', 280, 100, '<w:outlineLvl w:val="1"/>') +
    h('Heading3', 'heading 3', 23, '1F3B2D', 220, 80, '<w:outlineLvl w:val="2"/>') + h('Heading4', 'heading 4', 22, '404040', 200, 60, '<w:outlineLvl w:val="3"/>') +
    '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style>' +
    `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F5F5F2"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="144"/></w:pPr><w:rPr><w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>` +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="A9C9B6"/></w:pBdr><w:ind w:left="288"/></w:pPr><w:rPr><w:i/><w:color w:val="404040"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F6E9C"/><w:u w:val="single"/></w:rPr></w:style>' +
    '<w:style w:type="table" w:styleId="OakTable"><w:name w:val="Oakbloom Table"/><w:tblPr><w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="BFC8C2"/>`).join('') +
    '</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '</w:styles>';
}

function docxNumbering(lists) {
  const abs = (id, ordered) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>` +
    [0, 1, 2].map(l => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][l] : 'bullet'}"/>` +
      `<w:lvlText w:val="${ordered ? `%${l + 1}.` : ['•', '◦', '▪'][l]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + l * 360}" w:hanging="360"/></w:pPr>` +
      (ordered ? '' : '<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr>') + '</w:lvl>').join('') + '</w:abstractNum>';
  return XML + `<w:numbering ${W_NS}>${abs(0, false)}${abs(1, true)}` +
    lists.map((l, k) => `<w:num w:numId="${k + 1}"><w:abstractNumId w:val="${l.ordered ? 1 : 0}"/>` +
      (l.ordered ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${l.start}"/></w:lvlOverride><w:lvlOverride w:ilvl="1"><w:startOverride w:val="1"/></w:lvlOverride>` : '') + '</w:num>').join('') +
    '</w:numbering>';
}

function makeDocx(markdown, { title = '' } = {}) {
  // Models often give a title and also start the text with a # title: one title is enough (2.32.6, Qwen4).
  if (/^\s*#\s+\S/.test(String(markdown))) title = '';
  const links = [], lists = [];
  const ctx = {
    title,
    link(url) { const id = `rLink${links.length + 1}`; links.push({ id, url }); return id; },
    newList(ordered, start) { lists.push({ ordered, start }); return lists.length; },
  };
  let body = '';
  if (title) body += para(inline(title, ctx), { style: 'Title' });
  body += docxBody(markdown, ctx);
  const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>';
  const docTitle = title || (/^\s*#\s+(.+)$/m.exec(markdown) || [])[1] || '';
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return zip([
    ['[Content_Types].xml', XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'],
    ['_rels/.rels', XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>'],
    ['docProps/core.xml', XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(String(docTitle).replace(/[*_`#]/g, '').slice(0, 200))}</dc:title><dc:creator>Oakbloom AI</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', XML + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Oakbloom AI</Application></Properties>'],
    ['word/_rels/document.xml.rels', XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
      links.map(l => `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l.url)}" TargetMode="External"/>`).join('') + '</Relationships>'],
    ['word/document.xml', XML + `<w:document ${W_NS}><w:body>${body}${sect}</w:body></w:document>`],
    ['word/styles.xml', docxStyles()],
    ['word/numbering.xml', docxNumbering(lists)],
  ]);
}

// ---------- Excel ----------
function colName(n) { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
function excelDate(s) {
  const m = DATE_RE.exec(s); if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  // 2.180.1: not a day that does not exist (2026-02-31 became 3 March), nor one before Excel's own calendar: those stay text.
  const d = new Date(t), serial = t / 86400000 + 25569;
  if (Number.isNaN(t) || serial < 61 || d.getUTCMonth() + 1 !== +m[2] || d.getUTCDate() !== +m[3] || +(m[4] || 0) > 23 || +(m[5] || 0) > 59) return null;
  return { serial, time: !!m[4] };
}
// Style ids in styles.xml: 0 normal, 1 bold header, 2 date, 3 date+time, 4 percent, 5 money-like 2 decimals, 6 wrapped text
function cell(v, ref, head) {
  if (v == null || v === '') return head ? `<c r="${ref}" s="1"/>` : '';
  if (typeof v === 'object' && !Array.isArray(v)) {
    // { value, format: "percent" | "money" | "date" } or { formula: "=SUM(A1:A3)" }
    if (v.formula) return `<c r="${ref}"${head ? ' s="1"' : v.format === 'percent' ? ' s="4"' : v.format === 'money' ? ' s="5"' : ''}><f>${esc(String(v.formula).replace(/^=/, ''))}</f>${typeof v.value === 'number' ? `<v>${v.value}</v>` : ''}</c>`;
    const s = v.format === 'percent' ? 4 : v.format === 'money' ? 5 : null;
    if (s && typeof v.value === 'number') return `<c r="${ref}" s="${s}"><v>${v.value}</v></c>`;
    return cell(v.value, ref, head);
  }
  if (typeof v === 'boolean') return `<c r="${ref}" t="b"${head ? ' s="1"' : ''}><v>${v ? 1 : 0}</v></c>`;
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${head ? ' s="1"' : ''}><v>${v}</v></c>`;
  const s = String(v);
  if (!head && s.startsWith('=') && s.length > 1) return `<c r="${ref}"><f>${esc(s.slice(1))}</f></c>`;
  if (!head) {
    const d = excelDate(s.trim());
    if (d) return `<c r="${ref}" s="${d.time ? 3 : 2}"><v>${+d.serial.toFixed(6)}</v></c>`;
    const pct = /^(-?\d+(?:[.,]\d+)?)\s?%$/.exec(s.trim());
    if (pct) return `<c r="${ref}" s="4"><v>${parseFloat(pct[1].replace(',', '.')) / 100}</v></c>`;
    if (/^-?\d+(\.\d+)?$/.test(s.trim()) && !/^0\d/.test(s.trim()) && s.trim().length < 16) return `<c r="${ref}"><v>${Number(s.trim())}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${head ? ' s="1"' : s.length > 60 ? ' s="6"' : ''}><is><t xml:space="preserve">${esc(s.slice(0, 32767))}</t></is></c>`;
}
// 2.129: small models type a total in as a number, so it does not follow when a row is changed. In a row that starts with
// Total, Sum or Summa, a number that is exactly the sum of the numbers right above it is written as =SUM(…).
const TOTAL = /^\s*(?:grand\s+|sub)?(?:total(?:t|s|er|a)?|sum|summa|delsumma|totalsumma)\b/i;
const numOf = v => (typeof v === 'number' ? v : v && typeof v === 'object' && !v.formula && typeof v.value === 'number' ? v.value
  : typeof v === 'string' && /^\s*-?\d{1,15}(\.\d+)?\s*$/.test(v) ? Number(v) : null);
const isTotal = row => { const label = (row || []).find(v => v != null && v !== ''); return typeof label === 'string' && TOTAL.test(label); };
// `asTyped`: the user spoke of formulas, so what the model typed stays. `made` collects the cells that were changed.
// `wrong` collects the typed totals that are not that sum (seen: Gemma 4 E4B wrote 9100 under 8200, 4000 and 900).
function withTotals(rows, { wrong, made, asTyped } = {}) {
  const top = rows.length && rows[0].every(v => typeof v === 'string') ? 1 : 0;   // years as headings are not part of a sum
  return rows.map((row, ri) => {
    if (ri < 2 || !isTotal(row)) return row;
    return row.map((v, ci) => {
      const n = numOf(v); if (n == null) return v;
      let from = ri; const above = [];
      while (from > top && !isTotal(rows[from - 1]) && numOf(rows[from - 1][ci]) != null) { from--; above.push(numOf(rows[from][ci])); }
      const sum = above.reduce((a, b) => a + b, 0);
      if (above.length < 2) return v;
      if (Math.abs(sum - n) > 0.005 + Math.abs(n) * 1e-9) { if (wrong) wrong.push({ cell: colName(ci) + (ri + 1), n, sum: +sum.toFixed(6), formula: `=SUM(${colName(ci)}${from + 1}:${colName(ci)}${ri})` }); return v; }
      if (asTyped) return v;
      const formula = `=SUM(${colName(ci)}${from + 1}:${colName(ci)}${ri})`;
      if (made) made.push(`${colName(ci)}${ri + 1} ${formula}`);
      return { formula, value: n, format: v && v.format };
    });
  });
}
// The number Excel sees in a typed cell (see cell above).
const typedNumber = v => {
  if (v && typeof v === 'object' && !v.formula) return typedNumber(v.value);
  const n = numOf(v); if (n != null) return n;
  const s = typeof v === 'string' ? v.trim() : '', d = excelDate(s), pct = /^(-?\d+(?:[.,]\d+)?)\s?%$/.exec(s);
  return d ? d.serial : pct ? parseFloat(pct[1].replace(',', '.')) / 100 : null;
};
// 2.203: what the formulas come to (lib/formulas.js): written into the file, for programs that only show it, and told to the model.
// The rows as they are written, with [{ cell, value | error, total }] for the formulas.
function counted(list) {
  const rows = list.map(s => rowsOf(s)), at = require('./formulas').calculator(list.map((s, i) => ({ name: s.name, rows: rows[i] })), typedNumber), found = [];
  const out = rows.map((rs, si) => rs.map((r, ri) => r.map((v, ci) => {
    const f = v && typeof v === 'object' ? v.formula : typeof v === 'string' && /^=./.test(v) ? v : null; if (!f) return v;
    const x = at(si, ri, ci); if (x === null) return v;
    if (r !== list[si].rows[ri] && numOf((list[si].rows[ri] || [])[ci]) != null) return { ...v, value: x };       // a total Oakbloom made a formula of: its number is known
    found.push({ cell: (list.length > 1 ? `${list[si].name}!` : '') + colName(ci) + (ri + 1), ...(typeof x === 'number' ? { value: x } : x), total: isTotal(r) });
    return typeof x === 'number' ? { ...(typeof v === 'object' ? v : {}), formula: f, value: x } : v;
  })));
  return { rows: out, found };
}
// The same in words, for the model.
function valuesNote(all, mend) {
  const bad = all.filter(x => x.error), good = all.filter(x => !x.error), said = [...good.filter(x => x.total), ...good.filter(x => !x.total)].slice(0, 12);
  return [said.length ? `The formulas give ${said.map(x => `${x.cell} = ${+x.value.toFixed(4)}`).join(', ')}${good.length > said.length ? ' and so on' : ''}.` : '',
    bad.length ? `Excel will show an error: ${bad.slice(0, 5).map(x => `${x.cell}, ${x.error}`).join('; ')}. ${mend}` : ''].filter(Boolean).join(' ');
}
const rowsOf = (sheet, how) => withTotals((sheet.rows || []).slice(0, 100000).map(r => (Array.isArray(r) ? r : [r])), { asTyped: sheet.asTyped, ...how });
const hasHeader = (sheet, rows) => sheet.header !== false && rows.length > 1 && rows[0].every(v => typeof v === 'string' && !v.startsWith('='));
const filterEnd = rows => (rows.length > 2 && isTotal(rows[rows.length - 1]) ? rows.length - 1 : Math.max(1, rows.length));   // 2.129: a total row stays at the bottom when the list is sorted
function sheetXml(sheet, rows) {
  const cols = Math.min(16384, Math.max(1, ...rows.map(r => r.length)));
  const head = hasHeader(sheet, rows);
  const widths = Array.from({ length: cols }, (_, c) => Math.min(60, Math.max(8, ...rows.slice(0, 500).map(r => {
    const v = r[c]; if (v == null) return 0;
    const t = typeof v === 'object' ? String(v.value ?? v.formula ?? '') : String(v);
    return String(t).startsWith('=') ? 12 : t.length * 1.1 + 2;
  }))));
  const data = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => cell(v, colName(ci) + (ri + 1), head && ri === 0)).join('')}</row>`).join('');
  const last = `${colName(cols - 1)}${Math.max(1, rows.length)}`;
  return XML + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' + `<dimension ref="A1:${last}"/>` +
    `<sheetViews><sheetView workbookViewId="0">${head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : ''}</sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${data}</sheetData>` + (head ? `<autoFilter ref="A1:${colName(cols - 1)}${filterEnd(rows)}"/>` : '') +
    '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    '<pageSetup paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>';   // printed: all columns on one page
}
function sheetName(n, i, used) {
  let s = String(n || `Sheet${i + 1}`).replace(/[\[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`;
  let k = 2; const base = s;
  while (used.has(s.toLowerCase())) s = `${base.slice(0, 28)} ${k++}`;
  used.add(s.toLowerCase());
  return s;
}
function makeXlsx(sheets) {
  if (!Array.isArray(sheets) || !sheets.length) throw new Error('give at least one sheet with rows');
  const used = new Set();
  const list = sheets.slice(0, 50).map((s, i) => ({ ...s, name: sheetName(s.name, i, used) }));
  const done = counted(list);
  const files = [
    ['[Content_Types].xml', XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
    ['_rels/.rels', XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
    ['docProps/core.xml', XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Oakbloom AI</dc:creator></cp:coreProperties>'],
    ['xl/workbook.xml', XML + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>' +
      list.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets>' +
      // Filters need their hidden defined name for Excel to keep them.
      (list.some(s => hasHeader(s, rowsOf(s))) ?
        '<definedNames>' + list.map((s, i) => {
          const rows = rowsOf(s); if (!hasHeader(s, rows)) return '';
          const cols = Math.max(1, ...rows.map(r => r.length));
          return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(s.name.replace(/'/g, "''"))}'!$A$1:$${colName(cols - 1)}$${filterEnd(rows)}</definedName>`;
        }).join('') + '</definedNames>' : '') +
      '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'],
    ['xl/_rels/workbook.xml.rels', XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', XML + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F1EC"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9DB8A8"/></bottom><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ...list.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s, done.rows[i])]),
  ];
  return zip(files);
}

// ---------- the model's tool ----------
const DEF = { type: 'function', function: {
  name: 'create_document',
  description: 'Create a Word (.docx), PDF, Excel (.xlsx) or PowerPoint (.pptx) file; the same path replaces it. ' +
    '.docx and .pdf: "markdown" holds the whole document (# headings, **bold**, lists, | tables |, > quotes, [links](https://…), \\pagebreak). ' +
    '.pptx: "markdown" holds the slides: "# Title" starts each slide (the first is the title slide), then 3-6 short bullets, a numbered list or a | table |; two ## headings make two columns; "Notes: …" last on a slide is speaker notes. Only what the slide shows: no "Slide 1:" or "Title:" labels. ' +
    '.xlsx: "sheets", first row the header; numbers as numbers, dates "2026-12-31", percentages "12.5%", formulas "=SUM(B2:B9)".',
  parameters: { type: 'object', properties: {
    path: { type: 'string', description: 'A clear name in the user\'s language, e.g. "budget-2027.xlsx"' },
    markdown: { type: 'string' },
    title: { type: 'string', description: '.docx, .pdf: title at the top, if the text has no # title' },
    sheets: { type: 'array', items: { type: 'object', properties: {
      name: { type: 'string' }, rows: { type: 'array', items: { type: 'array', items: {} } } }, required: ['rows'] } },
  }, required: ['path'] } } };

// Builds the file for create_document; returns { buffer, summary } or { error }.
function build(args) {
  const p = String(args && args.path || '').trim();
  if (!/\.(docx|pdf|xlsx|pptx)$/i.test(p)) return { error: 'the path must end in .docx (Word), .pdf, .xlsx (Excel) or .pptx (PowerPoint). A web page, game, drawing (.svg), program or other text file is written with write_file (call use_workspace first if you do not have write_file)' };
  try {
    if (/\.(docx|pdf)$/i.test(p)) {
      const md = String(args.markdown || args.content || '').trim();
      if (!md && !args.title) return { error: 'give the document text in "markdown"' };
      if (md.length > 1_000_000) return { error: 'the document is too long (max 1 million characters)' };
      const words = md.split(/\s+/).filter(Boolean).length, title = args.title ? String(args.title) : '';
      if (/\.pdf$/i.test(p)) {
        const r = makePdf(md, { title });
        return { buffer: r.buffer, kind: 'pdf', summary: `PDF, ${r.pages} page${r.pages > 1 ? 's' : ''}, about ${words.toLocaleString('en-GB')} words` };
      }
      const buffer = makeDocx(md, { title });
      return { buffer, kind: 'word', summary: `Word document, about ${words.toLocaleString('en-GB')} words` };
    }
    if (/\.pptx$/i.test(p)) {
      const md = String(args.markdown || args.content || (Array.isArray(args.slides) ? args.slides.map(s => typeof s === 'string' ? s : `# ${s.title || ''}\n${s.markdown || s.content || (s.bullets || []).map(b => `- ${b}`).join('\n')}`).join('\n\n') : '')).trim();
      if (!md) return { error: 'give the slides in "markdown": "# Title" starts each slide' };
      if (md.length > 400_000) return { error: 'the presentation is too long' };
      const r = makePptx(md, { title: args.title ? String(args.title) : '', zip });
      return { buffer: r.buffer, kind: 'powerpoint', summary: `PowerPoint presentation, ${r.slides} slide${r.slides > 1 ? 's' : ''}` };
    }
    let sheets = args.sheets;
    if (typeof sheets === 'string') { try { sheets = JSON.parse(sheets); } catch { return { error: '"sheets" must be a list of {"name", "rows"}' }; } }
    if (!Array.isArray(sheets) && args.rows) sheets = [{ name: 'Sheet1', rows: args.rows }];
    if (!Array.isArray(sheets) || !sheets.length || !sheets.every(s => s && Array.isArray(s.rows))) return { error: 'give "sheets": a list of {"name": "…", "rows": [[…], …]}' };
    if (args.typedTotals) sheets = sheets.map(s => ({ ...s, asTyped: true }));
    const buffer = makeXlsx(sheets);
    const cells = sheets.reduce((n, s) => n + s.rows.length, 0);
    // Said to the model only when it happens; it knows if the row is meant to be something else (an average, say).
    const wrong = [], made = []; for (const s of sheets) rowsOf(s, { wrong, made });
    const changed = made.length ? `Totals written as formulas: ${made.slice(0, 5).join(', ')}${made.length > 5 ? ' and more' : ''}.` : '';
    const check = wrong.length ? `Check the total${wrong.length > 1 ? 's' : ''}: ${wrong.slice(0, 5).map(w => `${w.cell} says ${w.n}, but the numbers above it add up to ${w.sum} (${w.formula})`).join('; ')}. If it is meant to be their sum, create the file again with the formula.` : '';
    const all = counted(sheets.slice(0, 50).map((s, i) => ({ ...s, name: s.name || `Sheet${i + 1}` }))).found;
    const values = valuesNote(all, 'Make the file again with that mended.');
    const note = [changed, check, values].filter(Boolean).join('\n');
    return { buffer, kind: 'excel', note, summary: `Excel workbook, ${sheets.length} sheet${sheets.length > 1 ? 's' : ''}, ${cells.toLocaleString('en-GB')} rows` };
  } catch (e) { return { error: e.message }; }
}

module.exports = { makeDocx, makeXlsx, build, DEF, zip, crc32, valuesNote };
