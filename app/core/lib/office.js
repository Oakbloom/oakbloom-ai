// Oakbloom Core - making Word and Excel files (2.22), in plain Node: no packages, no programs. PowerPoint: pptx.js, PDF: pdf.js.
// makeDocx(markdown) builds a .docx from Markdown (headings, paragraphs, bold/italic/code, links, lists, tables,
// quotes, code blocks, page breaks); makeXlsx(sheets) builds an .xlsx from rows (numbers, text, dates, formulas).
'use strict';
const zlib = require('node:zlib');
const { makePptx } = require('./pptx');
const { makePdf } = require('./pdf');
const { textLang } = require('./textlang.cjs');
const { spans, blocks, pictures } = require('./markdown'), docpics = require('./docpics');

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
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
  ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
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
  // 2.224: and never less than its longest word, when there is room for that (seen: "Månd-ag" and "Lörda-g" in a plan's first column).
  const word = Array.from({ length: cols }, (_, c) => 260 + 125 * Math.min(22, Math.max(1, ...rows.flatMap(r => String(r.cells[c] || '').replace(/[*_`]|\]\([^)]*\)/g, '').split(/[\s\/-]+/).map(w => w.length))))), fits = word.reduce((a, b) => a + b, 0) <= width;
  const least = word.map(w => Math.max(Math.round(width * 0.08), fits ? w : 0)), share = lens.map(l => width * Math.min(l, 60) / total), spare = share.map((s, c) => Math.max(0, s - least[c])), room = Math.max(0, width - least.reduce((a, b) => a + b, 0)), all = spare.reduce((a, b) => a + b, 0) || 1;
  const ws = least.map((l, c) => Math.round(l + room * spare[c] / all));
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

// 2.204: a picture in the text, as wide as the text at most and no higher than the page.
function drawing(p, alt, ctx) {
  const s = docpics.size(p, 453, 660), side = p.turn % 180, emu = n => Math.round(n * 12700), n = ctx.picture(p), name = `name="Picture ${ctx.shown}" descr="${esc(alt)}"`;
  const w = emu(side ? s.h : s.w), h = emu(side ? s.w : s.h), more = Math.max(0, w - h) >> 1, wide = Math.max(0, h - w) >> 1;
  const over = side ? `<wp:effectExtent l="${wide}" t="${more}" r="${wide}" b="${more}"/>` : '';     // Word keeps the size from before the turn, and the room it takes beside it
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/>${over}<wp:docPr id="${ctx.shown}" ${name}/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${ctx.shown}" ${name}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm${p.turn ? ` rot="${p.turn * 60000}"` : ''}><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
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
    if (b.type === 'image') { const p = ctx.pics.get(b.src); return para(p ? drawing(p, b.alt, ctx) : inline(b.alt || b.src, ctx)); }
    if (b.type === 'item') {
      if (!ids.has(b.list)) ids.set(b.list, ctx.newList(b.list.ordered, b.list.start));
      return para(inline(b.text, ctx), { style: 'ListParagraph', num: { id: ids.get(b.list), level: b.level } });
    }
    return para(inline(b.text, ctx), b.type === 'quote' ? { style: 'Quote' } : {});
  }).join('\n');
}

function docxStyles(lang) {
  const h = (id, name, size, color, before, after, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/>${extra}</w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  return XML + `<w:styles ${W_NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="${lang}"/></w:rPr></w:rPrDefault>` +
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

function makeDocx(markdown, { title = '', pics = new Map() } = {}) {
  // Models often give a title and also start the text with a # title: one title is enough (2.32.6, Qwen4).
  if (/^\s*#\s+\S/.test(String(markdown))) title = '';
  const links = [], lists = [], media = [];
  const ctx = {
    title, pics, shown: 0,
    picture(p) { ctx.shown++; if (!media.includes(p)) media.push(p); return `rPic${media.indexOf(p) + 1}`; },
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
      (media.length ? '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' : '') +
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
      links.map(l => `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l.url)}" TargetMode="External"/>`).join('') +
      media.map((p, i) => `<Relationship Id="rPic${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/picture${i + 1}.${p.type}"/>`).join('') + '</Relationships>'],
    ...media.map((p, i) => [`word/media/picture${i + 1}.${p.type}`, p.data]),
    ['word/document.xml', XML + `<w:document ${W_NS}><w:body>${body}${sect}</w:body></w:document>`],
    ['word/styles.xml', docxStyles(textLang(`${title}\n${markdown}`) || 'en-GB')],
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
// A column that is not added up: a rate or a price for one, by its heading or because a formula multiplies it (seen: the hourly rate).
const perOne = (rows, ci, total) => /\b(?:rate|price|per|each|unit|average|mean|percent|share|year|date|no|nr|pris|sats|snitt|andel|år|datum|styck|st)\b|(?:pris|lön|sats|rate)$|%|[/à@]/i.test(String(rows[0][ci] ?? ''))
  || rows.some(r => r.some(x => { const t = String(x && x.formula || (typeof x === 'string' && x[0] === '=' ? x : '')), m = /\$?\b([A-Z]{1,2})\$?\d+\s*\*\s*\$?([A-Z]{1,2})\$?\d+\b/i.exec(t), me = colName(ci); if (!m || m[1] === m[2] || ![m[1], m[2]].includes(me)) return false;
    // Two columns multiplied: the one beside a total is the number of things; with no total for either, that is the left one.
    const other = [...(m[1] === me ? m[2] : m[1]).toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1; return counts(total[other]) || other < ci; }));
const counts = v => numOf(v) != null || !!(v && v.formula) || (typeof v === 'string' && /^=./.test(v));
const isTotal = row => { const label = (row || []).find(v => v != null && v !== ''); return typeof label === 'string' && TOTAL.test(label); };
// `asTyped`: the user spoke of formulas, so what the model typed stays. `made` collects the cells that were changed.
// `wrong` collects the typed totals that are not that sum (seen: Gemma 4 E4B wrote 9100 under 8200, 4000 and 900).
// 2.204: one comma too many, and the sum of the hours stood under the rate, with nothing under the hours (seen 3 times in 25 files, and the
// answer was silent). Both columns hold numbers, so the sum goes to the column it adds up.
function unshifted(rows, moved) {
  return rows.map((row, ri) => {
    if (ri < 3 || !isTotal(row)) return row;
    let out = null;
    row.forEach((v, ci) => {
      const m = /^=?\s*SUM\(\s*\$?([A-Z]{1,3})\$?\d+\s*:\s*\$?\1\$?\d+\s*\)$/i.exec(String(v && v.formula || (typeof v === 'string' && v[0] === '=' ? v : ''))), to = m ? [...m[1].toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : -1;
      const nums = c => [1, 2].every(k => !isTotal(rows[ri - k]) && counts(rows[ri - k][c])), at = (out || row)[to];
      if (to < 0 || to === ci || !(at == null || at === '') || !nums(ci) || !nums(to)) return;
      out = out || [...row]; out[to] = v; out[ci] = null; if (moved) moved.push(`${colName(ci)}${ri + 1} added up column ${colName(to)}, so it now stands in ${colName(to)}${ri + 1}`);
    });
    return out || row;
  });
}
// 2.206: a formula that takes a cell of an empty row, a row of only air between two parts of the table, meant the row beside it (seen: what
// is left of a budget was income - costs - the empty row over the savings: 13001 for 9801, and the answer said so). Small models count such
// rows too low, never too high: mended when the cell right under it holds a number that the formula does not use yet, and the one right over
// it does not; otherwise told (nowhere). An empty cell in a row with a name may be
// there for the user to fill in, so it stays.
const REFS = /("(?:[^"]|"")*")|('(?:[^']|'')+'!|[\p{L}\w.]+!)?(?<![\p{L}\w.])\$?([A-Z]{1,3})\$?(\d{1,7})(?:\s*:\s*\$?([A-Z]{1,3})\$?(\d{1,7}))?(?![\w(.])/gu;
const colOf = l => [...l.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function aimed(rows, { mended, nowhere } = {}) {
  const air = i => !rows[i] || rows[i].every(v => v == null || (typeof v === 'string' && !v.trim()));
  const f = v => String(v && v.formula || (typeof v === 'string' && /^=./.test(v) ? v : ''));
  return rows.map((row, ri) => {
    let out = null;
    row.forEach((v, ci) => {
      const text = f(v); if (!text || /\b(?:IF\w*|IS\w+|COUNT\w*|OFFSET|INDEX)\s*\(/i.test(text)) return;
      const me = colName(ci) + (ri + 1), uses = (t, c, r) => [...t.matchAll(REFS)].some(m => m[3] && !m[2] && (m[5] ? colOf(m[3]) <= c && c <= colOf(m[5]) && +m[4] - 1 <= r && r <= +m[6] - 1 : colOf(m[3]) === c && +m[4] - 1 === r));
      const now = text.replace(REFS, (m, quoted, sheet, col, n, to) => {
        const c = colOf(col || 'A'), r = n - 1; if (quoted || sheet || to || !air(r)) return m;
        const free = [r - 1, r + 1].filter(k => rows[k] && k !== ri && counts(rows[k][c]) && !uses(text, c, k) && !uses(f(rows[k][c]), ci, ri)), was = col + n;
        if (free.length !== 1 || free[0] !== r + 1) { if (nowhere) nowhere.push(`${me} takes ${was}`); return m; }
        const at = col + (free[0] + 1), name = rows[free[0]].find(x => typeof x === 'string' && x.trim() && x[0] !== '=');
        if (mended) mended.push(`${me} took the empty ${was}, and now takes ${at}${name ? ` (${name.trim().slice(0, 40)})` : ''}`);
        return m.replace(/\d+$/, String(free[0] + 1));
      });
      if (now === text) return;
      out = out || [...row]; out[ci] = typeof v === 'string' ? now : { ...v, formula: now };
      delete (typeof out[ci] === 'object' ? out[ci] : {}).value;
    });
    return out || row;
  });
}
// 2.209: one formula in a long column that points a row off, while those over and under it all follow one pattern (seen: a loan's balance,
// =E15-D15 among =E14-D14 and =E17-D17 under it: every month after it was wrong, and the answer said that it ended at exactly 0). It gets
// the pattern when the two over and under it have it, one more beside them, and only the row of a cell sets it apart. 2.224: and when it is what
// most of the stretch has (seen: 9 of 59 rows wrong, in threes, and the one right row between them was made like its neighbours). In a long
// stretch where at least 8 of 10 have one pattern, all the others get it, also side by side.
function inStep(rows, { stepped } = {}) {
  const f = v => String(v && v.formula || (typeof v === 'string' && /^=./.test(v) ? v : ''));
  const shape = (t, ri, free) => t.replace(REFS, (m, quoted, sheet) => (quoted ? m : (sheet || '') + m.slice((sheet || '').length).replace(/(\$?)([A-Za-z]{1,3})(\$?)(\d+)/g, (_, a, c, b, n) => a + c.toUpperCase() + b + (b ? n : free ? '?' : `[${n - 1 - ri}]`)))).replace(/^=/, '').replace(/\s+/g, '');
  const at = (r, c) => (rows[r] ? f(rows[r][c]) : ''), out = rows.slice(), runs = new Map();
  // the rows above and below without a break that differ from this one at most in the rows they point at, and the pattern most of them have
  const runOf = (ri, ci) => {
    const k = `${ci}:${ri}`; if (runs.has(k)) return runs.get(k);
    const free = shape(at(ri, ci), ri, true), same = r => at(r, ci) && shape(at(r, ci), r, true) === free; let a = ri, b = ri; while (same(a - 1)) a--; while (same(b + 1)) b++;
    const by = new Map(); for (let r = a; r <= b; r++) { const x = shape(at(r, ci), r), e = by.get(x) || { n: 0, r }; e.n++; by.set(x, e); }
    const [most, { n, r: like }] = [...by].sort((x, y) => y[1].n - x[1].n)[0], run = { a, b, most, n, like, size: b - a + 1 };
    for (let r = a; r <= b; r++) runs.set(`${ci}:${r}`, run); return run;
  };
  rows.forEach((row, ri) => row.forEach((v, ci) => {
    const t = f(v); if (!t || !at(ri - 1, ci) || !at(ri + 1, ci)) return;
    const { a, b, most: want, n, like, size } = runOf(ri, ci); if (shape(t, ri) === want || ri === a || ri === b || n * 2 <= size) return;
    const beside = [ri - 1, ri + 1].every(r => shape(at(r, ci), r) === want) && [ri - 2, ri + 2].some(r => at(r, ci) && shape(at(r, ci), r) === want);
    if (!beside && !(size >= 10 && n >= size * 0.8)) return;
    const now = at(like, ci).replace(REFS, (m, quoted, sheet) => (quoted ? m : (sheet || '') + m.slice((sheet || '').length).replace(/(\$?[A-Za-z]{1,3})(\$?)(\d+)/g, (_, c, b, n) => c + b + (b ? n : +n + ri - like))));
    if (stepped) stepped.push(`${colName(ci)}${ri + 1} was ${t.replace(/^=?/, '=')}, and is now ${now.replace(/^=?/, '=')} like the rows around it`);
    if (out[ri] === row) out[ri] = [...row];
    out[ri][ci] = typeof v === 'string' ? now : { ...v, formula: now }; if (typeof v !== 'string') delete out[ri][ci].value;
  }));
  return out;
}
// 2.209: a list of facts, each its own kind of thing ("Rate 4.35% · Term (months) 60 · Monthly payment 5293.84 · Total interest 32630.61"):
// nothing there is the sum of what stands over it (seen: 60 months added to a payment, and the model made the file three times).
const FACT = /%|(?<!\p{L})(?:rate|term|months?|years?|days|periods?|number of|no\. of|per|monthly|price each|ränta|räntesats|löptid|månader|år|dagar|antal|per månad|månadskostnad|månadsbetalning)(?!\p{L})/iu;
function facts(rows, ri, ci) {
  const alone = r => r && typeof r[0] === 'string' && r[0].trim() && r.every((v, i) => i === 0 || i === ci || v == null || v === '' || (typeof v === 'string' && !counts(v)));
  let n = 0, up = ri; while (up > 1 && ri - up < 2 && (rows[up - 1] || []).every(x => x == null || (typeof x === 'string' && !x.trim()))) up--;   // 2.224: over the same empty rows as withTotals
  for (let r = up - 1; r >= 0 && alone(rows[r]) && rows[r][ci] != null && rows[r][ci] !== ''; r--) if (!isTotal(rows[r]) && (FACT.test(rows[r][0].replace(/\([^)]*\)/g, '').replace(Math.abs(numOf(rows[r][ci])) > 100 ? /%/g : /$^/, '')) || /%\s*$/.test(String(rows[r][ci])))) n++;   // 2.224: "Savings (10%)" 3200 is an amount
  return alone(rows[ri]) && n > 0;
}
function withTotals(rows, { wrong, made, asTyped, empty, moved, mended, nowhere, stepped, fixed } = {}) {
  rows = aimed(inStep(unshifted(rows, moved), { stepped }), { mended, nowhere });
  const top = rows.length && rows[0].every(v => typeof v === 'string') ? 1 : 0;   // years as headings are not part of a sum
  const done = rows.map((row, ri) => {
    if (ri < 2 || !isTotal(row)) return row;
    return row.map((v, ci) => {
      const n = numOf(v);
      if (n == null) {                          // 2.204: a total row that leaves a column of numbers out (seen: hours added up, the pay not)
        if (empty && (v == null || v === '') && ci && !perOne(rows, ci, row) && [1, 2].every(k => ri - k >= top && !isTotal(rows[ri - k]) && counts(rows[ri - k][ci])) && row.some((x, i) => i !== ci && counts(x))) empty.push(colName(ci) + (ri + 1));
        return v;
      }
      // 2.224: over one or two empty rows too (seen: 22200 typed for 22,199, with air above it, and nobody said a word)
      let from = ri, air = 0; const above = []; while (air < 2 && from > top + 2 && (rows[from - 1] || []).every(x => x == null || (typeof x === 'string' && !x.trim()))) { from--; air++; } const end = ri - air;
      while (from > top && !isTotal(rows[from - 1]) && numOf(rows[from - 1][ci]) != null) { from--; above.push(numOf(rows[from][ci])); }
      // 2.224: an income on top of the costs is no part of them (seen: "add up to 50999", with the income in it, for 18,999).
      const named = r => String((r || []).find(x => x != null && x !== '') ?? ''); if (!INCOME.test(named(row)) && above.every(x => x >= 0)) while (above.length > 2 && INCOME.test(named(rows[from]))) { from++; above.pop(); }
      if (above.length < 2) return v;
      // costs written with a minus, and their total: without the income, with or without a minus, and maybe without the savings at either end
      if (above.some(x => x < 0) && /expens|cost|outgo|spend|utgift|kostnad/i.test(named(row))) {
        const at = above.map((x, k) => [x, end - 1 - k]).filter(([x]) => x < 0), is = x => Math.abs(x - Math.abs(n)) <= 0.005;
        for (let a = 0; a < at.length; a++) { let s = 0; for (let b = a; b < at.length; b++) { s -= at[b][0]; if (is(s)) return v; } }
        const sum = +(-at.reduce((s, [x]) => s + x, 0)).toFixed(6) * (n < 0 ? -1 : 1);
        if (wrong && at.length > 1) wrong.push({ cell: colName(ci) + (ri + 1), n, sum, formula: `=${n < 0 ? '' : '-'}SUM(${colName(ci)}${at[at.length - 1][1] + 1}:${colName(ci)}${at[0][1] + 1})` }); return v;
      }
      // 2.224: with formulas over these numbers the sum is more than them: not told (seen: "add up to 11080 (=SUM(D4:D5))" where D2 and D3 were formulas).
      const more = from > top && !isTotal(rows[from - 1]) && numOf(rows[from - 1][ci]) == null && counts(rows[from - 1][ci]);
      // a column of what is left after each row is not added up (seen: a loan's remaining debt, rightly 0 in the total's row)
      const standing = /(?<!\p{L})(?:remaining|balance|debt|left|cumulative|running|saldo|kvar\p{L}*|återstående|skuld|ackumuler\p{L}*)(?!\p{L})/iu.test(String(rows[0][ci] ?? ''));
      // 2.204: the rows right above it alone may be what it adds up (the costs of a budget, with the income over them).
      const near = x => Math.abs(x - n) <= 0.005 + Math.abs(n) * 1e-9; let sum = above.reduce((a, b) => a + b, 0);
      if (!near(sum)) { let part = above[0]; for (let k = 1; k < above.length; k++) { part += above[k]; if (near(part)) { sum = part; from = end - k - 1; break; } } }
      // None is right: the one that comes closest says more than the sum with the income in it (seen: 19000 for 18999).
      // (2.224: not in a list with more columns of numbers: there every row counts)
      if (!near(sum) && rows[end - 1].filter(counts).length < 2) { let part = above[0], best = Math.abs(sum - n), at = from; for (let k = 1; k < above.length; k++) { part += above[k]; if (Math.abs(part - n) < best && Math.abs(part - n) <= Math.abs(n) * 0.15) { best = Math.abs(part - n); sum = part; at = end - k - 1; } } from = at; }
      if (!near(sum) && facts(rows, ri, ci)) return v;
      // 2.224: a typed total a hair beside its sum is that sum, rounded or counted wrong (seen: 19000 over 18999; the answer was put right, the file not).
      // Any other number may be the truer one, from amounts that stand there rounded: that is told.
      if (!near(sum) && !more && !standing && !asTyped && above.length > 2 && Math.abs(n - sum) <= Math.abs(sum) * 0.003 && n % 10 === 0 && +sum.toFixed(6) % 10 !== 0) {
        const formula = `=SUM(${colName(ci)}${from + 1}:${colName(ci)}${ri})`; if (fixed) fixed.push(`${colName(ci)}${ri + 1} said ${n} and is now ${formula}, ${+sum.toFixed(6)}`);
        return { formula, value: +sum.toFixed(6), was: n, format: v && v.format };
      }
      if (!near(sum)) { if (wrong && !more && !standing) wrong.push({ cell: colName(ci) + (ri + 1), n, sum: +sum.toFixed(6), formula: `=SUM(${colName(ci)}${from + 1}:${colName(ci)}${ri})` }); return v; }
      if (asTyped) return v;
      const formula = `=SUM(${colName(ci)}${from + 1}:${colName(ci)}${ri})`;
      if (made) made.push(`${colName(ci)}${ri + 1} ${formula}`);
      return { formula, value: n, format: v && v.format };
    });
  });
  return asTyped ? done : whatIsLeft(done, fixed, wrong);
}
// 2.224: "Left over 9800", typed, is the income less the total above (and what stands between them): written as that, so it follows a change, and
// it follows a total that was just put right. Only when exactly one number of the column above makes it come out.
function whatIsLeft(rows, fixed, wrong) {
  const val = v => (v && typeof v === 'object' && v.formula ? (typeof v.value === 'number' ? v.value : null) : numOf(v)), label = r => (r || []).find(v => v != null && v !== '');
  return rows.map((row, ri) => {
    if (ri < 3 || !LEFT.test(String(label(row) ?? ''))) return row;
    return row.map((v, ci) => {
      const n = numOf(v); if (n == null) return v;
      // costs with a minus: what is left is the sum of them all (seen: 10,801 under numbers that come to 9,801)
      const list = []; for (let r = ri - 1; r > 0 && (val(rows[r][ci]) != null || rows[r].every(x => x == null || x === '')); r--) if (val(rows[r][ci]) != null) list.push(r);
      if (list.length > 2 && !list.some(r => isTotal(rows[r])) && list.filter(r => val(rows[r][ci]) < 0).length > 1 && list.some(r => val(rows[r][ci]) > 0)) {
        const sum = +list.reduce((a, r) => a + val(rows[r][ci]), 0).toFixed(6), formula = `=SUM(${colName(ci)}${list[list.length - 1] + 1}:${colName(ci)}${ri})`;
        if (Math.abs(sum - n) <= 0.005) return { formula, value: sum, format: v && v.format };
        if (wrong) wrong.push({ cell: colName(ci) + (ri + 1), n, sum, formula }); return v;
      }
      let t = ri - 1; while (t > 1 && !(isTotal(rows[t]) && rows[t][ci] && rows[t][ci].formula)) t--; if (t <= 1) return v;
      const total = rows[t][ci], between = []; for (let r = t + 1; r < ri; r++) if (val(rows[r][ci]) != null) between.push(r);
      const first = +(/SUM\([A-Z]+(\d+)/.exec(total.formula) || [])[1] - 1, sum = total.was ?? val(total), ways = [];
      for (let r = 0; r < first; r++) { const x = val(rows[r][ci]); if (x == null || isTotal(rows[r])) continue; for (const some of between.length ? [between, []] : [[]]) if (Math.abs(x - sum - some.reduce((a, b) => a + val(rows[b][ci]), 0) - n) <= 0.005) ways.push([r, some]); }
      // ("Savings goal" among the income rows, over the costs)
      if (!ways.length) for (let r = 0; r < first; r++) for (let q = 0; q < first; q++) { const x = val(rows[r][ci]), y = val(rows[q][ci]); if (q === r || x == null || !y || isTotal(rows[r]) || isTotal(rows[q])) continue; for (const some of between.length ? [between, []] : [[]]) if (Math.abs(x - sum - y - some.reduce((a, b) => a + val(rows[b][ci]), 0) - n) <= 0.005) ways.push([r, [q, ...some]]); }
      if (ways.length !== 1) return v;
      const col = colName(ci), [r, some] = ways[0], formula = `=${[r, t, ...some].map(x => col + (x + 1)).join('-')}`, now = +(n + sum - val(total)).toFixed(6);
      if (fixed && now !== n) fixed.push(`${col}${ri + 1} said ${n} and is now ${formula}, ${now}`);
      return { formula, value: now, format: v && v.format };
    });
  });
}
// 2.224: what cannot be meant, in any sheet: pieces of the call itself in a cell ('Savings",4800],['), and a payment plan whose rows do not add up
// (seen: 59 of 60 rows typed by hand where the payment was not principal and interest, and 22,944 left at the end; the answer promised 0).
function oddRows(rows, worth = () => null) {
  const out = [], bits = [], val = (r, c) => { const v = rows[r][c]; return v && v.formula ? worth(r, c) : numOf(v); };
  rows.forEach((r, ri) => r.forEach((v, ci) => { if (typeof v === 'string' && v[0] !== '=' && /\]\s*,\s*\[|"\s*,\s*-?\d[\d.]*\s*\]/.test(v)) bits.push(`${colName(ci)}${ri + 1}`); }));
  if (bits.length) out.push(`Broken pieces of your call stand as text in ${bits.slice(0, 4).join(', ')}: a quote or a bracket was wrong there. Check the rows and make the file again under the same name.`);
  const dots = rows.findIndex((r, i) => i && r.some(v => /^\s*(?:\.{3}|…)\s*$/.test(String(v ?? ''))) && r.every(v => v == null || v === '' || /^\s*(?:\.{3}|…)\s*$/.test(String(v))));
  if (dots > 0) out.push(`Rows are left out: row ${dots + 1} is only "...". Let one program with openpyxl work out every row and save the workbook itself, under the same name; do not type the rows.`);
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const at = re => rows[h].findIndex(v => typeof v === 'string' && re.test(v) && !/rate|total|cumul|sats|ack|extra|%|#|(?<!\p{L})(?:no|nr|number|nummer|date|datum|day|dag|opening|start|starting|begin|beginning|before|ingående|början|före|ib)(?!\p{L})/iu.test(v)), p = at(/^\s*(?:monthly |loan )?(?:payment|betalning|annuitet|månadsbetalning|att betala|månadskostnad)/i), a = at(/^\s*(?:principal|amorti[sz]ation|amortering|capital)/i), i = at(/^\s*(?:interest|ränta)/i), b = at(/balance|remaining|restskuld|skuld|saldo|återstående/i);
    if (a < 0 || i < 0 || p < 0) continue;
    const list = []; for (let r = h + 1; r < rows.length && !isTotal(rows[r]); r++) { const x = [p, a, i].map(c => val(r, c)); if (x.every(n => n != null)) list.push([r, ...x, b < 0 ? null : val(r, b)]); }
    if (list.length < 6) break;
    const off = list.filter(([, x, y, z]) => Math.abs(Math.abs(x) - Math.abs(y) - Math.abs(z)) > 0.02 + Math.abs(x) * 0.0005), jump = list.filter((l, k) => k && l[4] != null && list[k - 1][4] != null && l[0] === list[k - 1][0] + 1 && Math.abs(list[k - 1][4] - Math.abs(l[2]) - l[4]) > 1 + Math.abs(l[4]) * 0.0005);
    const say = (n, what) => `The plan does not add up: in ${n} of ${list.length} rows ${what}. Let one program with openpyxl work out every row and save the workbook itself, under the same name; do not type the rows.`;
    if (off.length > 1) { const [r, x, y, z] = off[0]; out.push(say(off.length, `the payment is not principal plus interest (row ${r + 1}: ${y} + ${z} is not ${x})`)); }
    else if (jump.length > 1) out.push(say(jump.length, `what is left is not the row above less the principal (row ${jump[0][0] + 1}: ${jump[0][4]})`));
    else { const low = list.find((l, k) => k && l[4] != null && list[0][4] > 0 && l[4] < -1 - Math.abs(l[1]) * 0.05); if (low) out.push(say(1, `what is left goes below zero (row ${low[0] + 1}: ${low[4]})`).replace(/: in 1 of \d+ rows /, ': '));
      // interest made up by hand: three times the rate in one month of what it is in another (seen: 0.5 % of the debt at first, 32 % at the end)
      else { const rates = list.filter((l, k) => k && l[0] === list[k - 1][0] + 1 && list[k - 1][4] > 0.02 * list[0][4] && Math.abs(l[3]) >= 1).map(l => { const was = list.find(x => x[0] === l[0] - 1)[4]; return [Math.abs(l[3]) / was, l, was]; }).sort((x, y) => x[0] - y[0]), hi = rates[rates.length - 1];
        if (rates.length > 5 && hi[0] > 3 * rates[0][0]) out.push(say(1, `the interest does not follow the debt (row ${hi[1][0] + 1}: ${hi[1][3]} on ${hi[2]}, ${(hi[0] * 100).toFixed(1)} %, and ${(rates[0][0] * 100).toFixed(1)} % in row ${rates[0][1][0] + 1})`).replace(/: in 1 of \d+ rows /, ': ')); } }
    break;
  }
  return out;
}
// 2.224: the same look at a sheet that a program wrote: totals typed as numbers that are not the sum above them, and formulas kept as text.
// worth(row, column): what a formula comes to, or null.
function inPrograms(rows, worth = () => null) {
  const wrong = [], texts = [], odd = []; withTotals(rows.map((r, ri) => (isTotal(r) ? r : r.map((v, ci) => (v && v.formula ? worth(ri, ci) ?? v : v)))), { wrong, asTyped: true });
  rows.forEach((r, ri) => r.forEach((v, ci) => { if (v && v.formula && /(?<![\p{L}\p{N}_\]'.])\[(?:\$?[A-Z]{1,3}\$?\d+|[A-Z]+\()/iu.test(v.formula)) odd.push(`${colName(ci)}${ri + 1} (=${v.formula.slice(0, 30)})`); }));
  rows.forEach((r, ri) => r.forEach((v, ci) => { if (typeof v === 'string' && /^\s*["']?=\s*(?:[A-Z]{2,}\(|[A-Z]{1,2}\d+\s*[-+*/])/.test(v)) texts.push(`${colName(ci)}${ri + 1} (${v.trim().slice(0, 30)})`); }));
  const off = wrong.filter(w => { const m = /^([A-Z]+)(\d+)$/.exec(w.cell); return !perOne(rows, colOf(m[1]), rows[m[2] - 1]); });
  return { texts, odd, strange: oddRows(rows, worth), wrong: off, income: incomeLeftOut(rows) };
}
// The number Excel sees in a typed cell (see cell above).
const typedNumber = v => {
  if (v && typeof v === 'object' && !v.formula) return typedNumber(v.value);
  const n = numOf(v); if (n != null) return n;
  const s = typeof v === 'string' ? v.trim() : '', d = excelDate(s), pct = /^(-?\d+(?:[.,]\d+)?)\s?%$/.exec(s);
  return d ? d.serial : pct ? parseFloat(pct[1].replace(',', '.')) / 100 : null;
};
// 2.203: what the formulas come to (lib/formulas.js): written into the file, for programs that only show it, and told to the model.
// 2.209: "Remaining" as the sum of the costs alone, with the income in the row right above the first of them (seen: -22,199 where 9,801 was left).
const LEFT = /^\s*(?:(?:money|amount|what(?:'s| is))\s+)?(?:remaining|left(?:[ -]?over)?|balance|kvar|återstår|saldo)(?![\p{L}\p{N}])/iu, INCOME = /^\s*(?:(?:monthly|total|net|månads)[\s-]*)?(?:income|salary|wages?|inkomst(?:er)?|nettolön|lön)(?![\p{L}\p{N}]|\s+tax)/iu;
function incomeLeftOut(rows) {
  const found = [], label = r => (Array.isArray(r) ? r.find(v => v != null && v !== '') : null);
  rows.forEach((r, ri) => { if (LEFT.test(String(label(r) ?? ''))) r.forEach((v, ci) => {
    const f = String((v && typeof v === 'object' ? v.formula : v) ?? '').replace(/\$/g, ''), m = /^\s*=?\s*SUM\(\s*([A-Z]{1,3})(\d+)\s*:\s*([A-Z]{1,3})(\d+)\s*\)\s*$/i.exec(f), me = colName(ci);
    if (!m || m[1].toUpperCase() !== me || m[3].toUpperCase() !== me || +m[4] > ri || +m[2] < 2) return;
    const above = rows[+m[2] - 2]; if (Array.isArray(above) && INCOME.test(String(label(above) ?? '')) && numOf(above[ci]) > 0) found.push({ cell: me + (ri + 1), formula: f.trim(), income: me + (+m[2] - 1) });
  }); });
  return found;
}

// The rows as they are written, with [{ cell, value | error, total }] for the formulas.
function counted(list) {
  const rows = list.map(s => rowsOf(s)), at = require('./formulas').calculator(list.map((s, i) => ({ name: s.name, rows: rows[i] })), typedNumber), found = [];
  const out = rows.map((rs, si) => rs.map((r, ri) => r.map((v, ci) => {
    const f = v && typeof v === 'object' ? v.formula : typeof v === 'string' && /^=./.test(v) ? v : null; if (!f) return v;
    const x = at(si, ri, ci); if (x === null) return v;
    if (r !== list[si].rows[ri] && numOf((list[si].rows[ri] || [])[ci]) != null) return { ...v, value: x };       // a total Oakbloom made a formula of: its number is known
    found.push({ cell: (list.length > 1 ? `${list[si].name}!` : '') + colName(ci) + (ri + 1), ...(typeof x === 'number' ? { value: x } : x), total: isTotal(r), says: inNames(f, rows[si], ri), missed: at.missed.get(`${si}/${ri}/${ci}`) });
    return typeof x === 'number' ? { ...(typeof v === 'object' ? v : {}), formula: f, value: x } : v;
  })));
  return { rows: out, found };
}
// 2.216: a formula with the names of the rows it takes in place of the cells, "0.1*[Rent]": a row counted wrong is seen at once. Null when it says nothing more.
function inNames(f, rows, at) {
  if (rows.length > 40 || /[!"\[]/.test(f)) return null;
  const name = n => { const r = rows[n - 1], t = Array.isArray(r) ? r.find(x => typeof x === 'string' && x.trim() && !/^=/.test(x)) : null; return t ? t.trim().slice(0, 30) : 'an empty row'; }, own = rows[at] && name(at + 1);
  let n = 0; const text = f.replace(/^=/, '').replace(/\$?\b([A-Z]{1,2})\$?(\d{1,3})(?::\$?([A-Z]{1,2})\$?(\d{1,3}))?\b/g, (m, c, r, c2, r2) => { if (+r === at + 1) return m; n++; return r2 && r2 !== r ? `[${name(+r)} … ${name(+r2)}]` : `[${name(+r)}]`; });
  // a sum that stops one row early: the number right below its last row is in no part of the formula
  const out = []; for (const [, c, , r2] of f.matchAll(/\bSUM\(\$?([A-Z]{1,2})\$?(\d{1,3}):\$?\1\$?(\d{1,3})\)/gi)) { const b = +r2 + 1, col = [...c.toUpperCase()].reduce((x, k) => x * 26 + k.charCodeAt(0) - 64, 0) - 1; if (b < at + 1 && typeof (rows[b - 1] || [])[col] === 'number' && !new RegExp(`\\b\\$?${c}\\$?${b}\\b`, 'i').test(f)) out.push(`${name(b)} ${rows[b - 1][col]}`); }
  return n ? `${own} = ${text}${out.length ? `, WITHOUT ${out.join(' and ')} in the next row` : ''}` : null;
}
// 2.224: a condition that no cell can meet, and how it is written so that it does.
function missedNote(all, mend) {
  const m = all.filter(x => x.missed); if (!m.length) return '';
  const w = m[0].missed, month = /^(\d{4})-(\d\d)-?[*?]+$/.exec(w), next = month && (month[2] === '12' ? [+month[1] + 1, 1] : [+month[1], +month[2] + 1]);
  return `${m.slice(0, 4).map(x => x.cell).join(', ')}${m.length > 4 ? ' and so on' : ''} finds no row: the cells hold numbers or dates, and text with * never fits those ("${w}"). ${month ? `For a month write ">="&DATE(${month[1]},${+month[2]},1) and "<"&DATE(${next.join(',')},1) as two conditions (SUMIFS). ` : ''}${mend}`;
}
// The same in words, for the model.
function valuesNote(all, mend) {
  const bad = all.filter(x => x.error), good = all.filter(x => !x.error), sums = good.filter(x => x.total).slice(0, 8), rest = good.filter(x => !x.total), room = 12 - sums.length;
  // 2.209: of a long table the first and the last: a balance that does not end where it should is seen in its last row.
  const said = [...sums, ...(rest.length <= room ? rest : [...rest.slice(0, Math.ceil(room / 2)), ...rest.slice(-Math.floor(room / 2))])];
  const told = new Set();       // the same row in the next column is said once
  return [said.length ? `The formulas give ${said.map(x => `${x.cell} = ${+x.value.toFixed(4)}${x.says && !told.has(x.says) ? ` (${told.add(x.says) && x.says})` : ''}`).join(', ')}${good.length > said.length ? ' and so on' : ''}.${said.some(x => x.says) ? ' Check that each formula takes the rows it should; if one is wrong, make the file again.' : ''}` : '',
    missedNote(all, mend), bad.length ? `Excel will show an error: ${bad.slice(0, 5).map(x => `${x.cell}, ${x.error}`).join('; ')}. ${mend}` : ''].filter(Boolean).join(' ');
}
// 2.206: where the numbers stand, by name, when a formula must be written again: the model counted the rows wrong once already.
function whereThings(sheets) {
  const out = []; sheets.forEach((s, si) => (s.rows || []).forEach((r, ri) => { if (!Array.isArray(r)) return; const ci = r.findIndex((v, i) => i && counts(v)), name = r.slice(0, ci).find(x => typeof x === 'string' && x.trim()); if (ci > 0 && name) out.push(`${sheets.length > 1 ? `${s.name || `Sheet${si + 1}`}!` : ''}${colName(ci)}${ri + 1} ${name.trim().slice(0, 40)}`); }));
  return out.length && out.length <= 40 ? ` The numbers stand here: ${out.join(', ')}.` : '';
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
    '.docx and .pdf: "markdown" holds the whole document (# headings, **bold**, lists, | tables |, > quotes, [links](https://…), \\pagebreak, pictures ![…](chart.png)). ' +
    '.pptx: "markdown" holds the slides: "# Title" starts each slide (the first is the title slide), then 3-6 short bullets, a numbered list or a | table |; two ## headings make two columns; "Notes: …" last on a slide is speaker notes. Only what the slide shows: no "Slide 1:" or "Title:" labels. ' +
    '.xlsx: "sheets" alone, first row the header; numbers as numbers, dates "2026-12-31", percentages "12.5%", every calculated cell a formula "=SUM(B2:B9)".',
  parameters: { type: 'object', properties: {
    path: { type: 'string', description: 'A clear name in the user\'s language, e.g. "budget-2027.xlsx"' },
    markdown: { type: 'string' },
    title: { type: 'string', description: '.docx, .pdf: title at the top, if the text has no # title' },
    sheets: { type: 'array', items: { type: 'object', properties: {
      name: { type: 'string' }, rows: { type: 'array', items: { type: 'array', items: {} } } }, required: ['rows'] } },
  }, required: ['path'] } } };

// 2.204: a workbook asked for with its table as text ("markdown", as for Word; seen with Gemma 4 12B, 4 of 4): each table is a sheet, named
// by the heading above it. Rows with commas, semicolons or tabs between do too. null: no table there.
function sheetsIn(text) {
  if (typeof text !== 'string') return null;
  const plain = c => { const t = spans(c).map(p => p.text).join('').trim(), n = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t) ? t.replace(/,/g, '') : /^-?\d{1,3}(?:[ \u00a0]\d{3})*,\d{1,2}$/.test(t) ? t.replace(/[ \u00a0]/g, '').replace(',', '.') : t; return /^-?\d{1,15}(?:\.\d+)?$/.test(n) && !/^-?0\d/.test(n) ? Number(n) : t; };
  const out = []; let name = '';
  for (const b of blocks(text)) { if (b.type === 'heading') name = plain(b.text); else if (b.type === 'table') { out.push({ name: String(name || `Sheet${out.length + 1}`), rows: b.rows.map(r => r.cells.map(plain)) }); name = ''; } }
  if (out.length) return out;
  // Headings between the lines name the sheets ("## Sheet: Hours").
  const all = text.replace(/^\s*```\w*\s*$/gm, '').split('\n').filter(l => l.trim()), H = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/;
  if (all.some(l => H.test(l))) {
    const parts = []; for (const l of all) { const h = H.exec(l); if (h) parts.push({ name: h[1].replace(/^(?:sheet|blad)\s*\d*\s*[:–-]\s*/i, ''), lines: [] }); else { if (!parts.length) parts.push({ name: '', lines: [] }); parts[parts.length - 1].lines.push(l); } }
    const got = parts.filter(p => p.lines.length).map(p => { const s = sheetsIn(p.lines.join('\n')); return s && { name: String(plain(p.name) || s[0].name), rows: s[0].rows }; });
    return got.length && got.every(Boolean) ? got : null;
  }
  const lines = all;
  for (const d of ['\t', ';', ',']) {
    const rows = lines.map(l => { const r = [], re = new RegExp(`(?:^|${d})(?: *"((?:[^"]|"")*)" *(?=${d}|$)|([^${d}]*))`, 'g'); let m; while ((m = re.exec(l))) { r.push(m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]); if (re.lastIndex >= l.length) break; if (!m[0]) re.lastIndex++; } return r; });
    if (lines.length > 1 && rows[0].length > 1 && rows.every(r => r.length === rows[0].length)) return [{ name: 'Sheet1', rows: rows.map(r => r.map(plain)) }];
  }
  return null;
}

// The sheets of a workbook as the model gave them, the same for the file and for the card that asks about it (2.204).
// - A cell given as {"content": "Rent"} is that text (seen: every label of a budget was empty, and the file was called saved). One that
//   cannot be read is an error, never an empty cell.
// - A table in "markdown" counts when "sheets" is empty, or when "sheets" has bare rows with no headings and the table has them.
const PLAIN = ['content', 'text', 'v', 'label', 'data', 'cell', 'val', 'number'];
// - Rows of nothing, such as [{"name": null, "value": null}, …], are no rows (seen: the right table in "markdown", and 1,100 such rows beside it).
const blank = v => v === null || v === undefined || v === '' || (typeof v === 'object' && Object.values(v).every(blank));
// "=[B2]*C2" and "=[SUM(B2:B5)]" (seen): the cell or the sum itself, in square brackets that Excel does not know there.
const bare = f => (typeof f === 'string' && f[0] === '=' ? f.replace(/(?<![\w\]'.])\[(\$?[A-Z]{1,3}\$?\d{1,7})\]/gi, '$1').replace(/^=\s*\[([^\[\]]+)\]$/, '=$1') : f);
// A formula that no program can read: a quote, a bracket or a parenthesis that is never closed (seen: "=B2-B8']]}],title:"). Excel calls the
// whole workbook damaged then, so it is not written.
function unreadable(f) {
  let depth = [], q = ''; for (const c of String(f)) { if (q) { if (c === q) q = ''; continue; } if (c === '"' || c === "'") q = c; else if ('([{'.includes(c)) depth.push(')]}'['([{'.indexOf(c)]); else if (')]}'.includes(c) && depth.pop() !== c) return true; }
  return !!q || depth.length > 0 || /^=\s*$/.test(f);
}
function sheetsOf(args) {
  const got = sheetsAsGiven(args); if (!got) return got;
  return got.map(s => (s && Array.isArray(s.rows) ? { ...s, rows: s.rows.map((r, i) => (Array.isArray(r) ? r.map((v, c) => {
    const f = v && typeof v === 'object' ? v.formula : typeof v === 'string' && /^=./.test(v) ? v : null; if (typeof f !== 'string' || !f) return v;
    // 2.205: "= 3,200" in a column of notes (seen): a number as people write it, not a formula, and an error in Excel. The number is kept, as text.
    const n = /^=?\s*(-?\d[\d\s]*(?:[.,\s][\d\s]+)*(?:\s*(?:%|kr|SEK|€|\$))?)\s*$/i.exec(f); if (n && /[,\s]/.test(n[1])) return n[1];
    const b = bare(f[0] === '=' ? f : `=${f}`); if (unreadable(b)) throw new Error(`the formula in ${colName(c)}${i + 1} cannot be read: ${f.slice(0, 80)}. Nothing was written. Give the sheet again with that formula written the way Excel has it, such as =B2-B8`);
    return typeof v === 'object' ? { ...v, formula: b } : b; }) : r)) } : s));
}
function sheetsAsGiven(args) {
  let sheets = args.sheets;
  if (typeof sheets === 'string' && sheets.trim()) { try { sheets = JSON.parse(sheets); } catch { throw new Error('"sheets" must be a list of {"name", "rows"}'); } }
  const has = l => Array.isArray(l) && l.some(s => s && Array.isArray(s.rows) && s.rows.some(r => !blank(r))), words = r => Array.isArray(r) && r.length > 0 && r.every(v => typeof v === 'string' && !/^=|^\s*-?[\d.,]+\s*$/.test(v));
  if (!has(sheets) && Array.isArray(args.rows) && args.rows.length) sheets = [{ name: 'Sheet1', rows: args.rows }];
  const table = sheetsIn(args.markdown || args.content);
  if (table && (!has(sheets) || (sheets.length === 1 && table.length === 1 && words(table[0].rows[0]) && !words(sheets[0].rows[0]) && table[0].rows.length > sheets[0].rows.length))) return table;
  if (!has(sheets)) return Array.isArray(sheets) && sheets.length ? sheets.map(s => (s && Array.isArray(s.rows) && s.rows.length ? { ...s, rows: [[null]] } : s)) : null;
  const cell = (v, r, c) => {
    if (!v || typeof v !== 'object') return bare(v);
    if (!Array.isArray(v)) {
      if (v.formula) return { ...v, formula: bare(v.formula) }; if (v.value !== undefined) return v;
      const k = PLAIN.find(x => v[x] !== undefined) || (Object.keys(v).length === 1 ? Object.keys(v)[0] : null);
      if (k && (v[k] === null || typeof v[k] !== 'object')) return v[k];
      if (!Object.keys(v).length) return null;
    }
    throw new Error(`the cell ${colName(c)}${r + 1} could not be read: ${JSON.stringify(v).slice(0, 120)}. A cell is a text, a number, {"value": …, "format": …} or {"formula": "=…"}`);
  };
  return sheets.map(s => {
    if (!s || !Array.isArray(s.rows)) return s;
    let rows = s.rows; const rec = r => r && typeof r === 'object' && !Array.isArray(r);
    // rows as {"cells": […]}, or as records {"Name": "Eva", "Hours": 7.5}
    if (rows.every(r => rec(r) && ['cells', 'values', 'row'].some(k => Array.isArray(r[k])))) rows = rows.map(r => r.cells || r.values || r.row);
    else if (rows.every(r => rec(r) && Object.keys(r).length > 1 && r.formula === undefined && r.value === undefined)) { const keys = [...new Set(rows.flatMap(r => Object.keys(r)))]; rows = [keys, ...rows.map(r => keys.map(k => r[k] ?? null))]; }
    rows = rows.map((r, i) => (Array.isArray(r) ? r.map((v, c) => cell(v, i, c)) : cell(r, i, 0)));
    // The same table in "markdown" too, with formulas where this one is empty (seen: a budget with an empty total and an empty rest).
    const twin = (table || []).find(t => (table.length === 1 && sheets.length === 1) || t.name === s.name), name = r => String((Array.isArray(r) && r[0]) ?? '').trim().toLowerCase();
    if (twin && twin.rows.length === rows.length && rows.every((r, i) => name(r) === name(twin.rows[i]))) rows = rows.map((r, i) => Array.from({ length: Math.max(r.length, twin.rows[i].length) }, (_, c) => (r[c] == null || r[c] === '' ? cell(twin.rows[i][c] === '' ? null : twin.rows[i][c], i, c) : r[c]) ?? null));
    return { ...s, rows };
  });
}

// The picture files that the document asks for, read by the folder it is saved in: a Map for build. Throws what is wrong with one.
async function picturesFor(args, readBytes) {
  const found = new Map(), md = String(args && (args.markdown || args.content) || '');
  if (!readBytes || !/\.(docx|pdf|pptx)$/i.test(String(args && args.path || '').trim())) return found;
  let all = 0;
  for (const src of pictures(md)) {
    if (/^(https?|data):/i.test(src)) throw new Error(`a picture in a document is a file on this computer, not an address: ${src.slice(0, 80)}`);
    let name = src.replace(/^file:\/\//, ''), b; try { name = decodeURIComponent(name); } catch { /* a name with a % of its own */ }
    try { b = await readBytes(name); } catch (e) {                          // or named from the folder the document goes to
      if (/^([\\/~]|[A-Za-z]:)/.test(name) || !/[\\/]/.test(args.path)) throw e;
      try { b = await readBytes(String(args.path).trim().replace(/[^\\/]*$/, '') + name); } catch { throw e; }
    }
    if ((all += b.length) > 100 * 1024 * 1024) throw new Error('the pictures are over 100 MB together. Make smaller copies of them first');
    found.set(src, docpics.read(b, src));
  }
  return found;
}

// Builds the file for create_document; returns { buffer, summary } or { error }.
function build(args, pics = new Map()) {
  const p = String(args && args.path || '').trim();
  if (!/\.(docx|pdf|xlsx|pptx)$/i.test(p)) return { error: 'the path must end in .docx (Word), .pdf, .xlsx (Excel) or .pptx (PowerPoint). A web page, game, drawing (.svg), program or other text file is written with write_file (call use_workspace first if you do not have write_file)' };
  try {
    if (/\.(docx|pdf)$/i.test(p)) {
      const md = String(args.markdown || args.content || '').trim();
      if (!md && !args.title) return { error: 'give the document text in "markdown"' };
      if (md.length > 1_000_000) return { error: 'the document is too long (max 1 million characters)' };
      const withPics = pics.size ? `, ${pics.size} picture${pics.size > 1 ? 's' : ''}` : '';
      const words = md.replace(/!\[[^\]\n]*\]\([^\n]*\)/g, '').split(/\s+/).filter(Boolean).length, title = args.title ? String(args.title) : '';
      if (/\.pdf$/i.test(p)) {
        const r = makePdf(md, { title, pics });
        return { buffer: r.buffer, kind: 'pdf', summary: `PDF, ${r.pages} page${r.pages > 1 ? 's' : ''}${withPics}, about ${words.toLocaleString('en-GB')} words` };
      }
      const buffer = makeDocx(md, { title, pics });
      return { buffer, kind: 'word', summary: `Word document${withPics}, about ${words.toLocaleString('en-GB')} words` };
    }
    if (/\.pptx$/i.test(p)) {
      const md = String(args.markdown || args.content || (Array.isArray(args.slides) ? args.slides.map(s => typeof s === 'string' ? s : `# ${s.title || ''}\n${s.markdown || s.content || (s.bullets || []).map(b => `- ${b}`).join('\n')}`).join('\n\n') : '')).trim();
      if (!md) return { error: 'give the slides in "markdown": "# Title" starts each slide' };
      if (md.length > 400_000) return { error: 'the presentation is too long' };
      const r = makePptx(md, { title: args.title ? String(args.title) : '', zip, pics });
      return { buffer: r.buffer, kind: 'powerpoint', summary: `PowerPoint presentation, ${r.slides} slide${r.slides > 1 ? 's' : ''}${pics.size ? `, ${pics.size} picture${pics.size > 1 ? 's' : ''}` : ''}` };
    }
    let sheets; try { sheets = sheetsOf(args); } catch (e) { return { error: e.message }; }
    if (!Array.isArray(sheets) || !sheets.length || !sheets.every(s => s && Array.isArray(s.rows))) return { error: 'give "sheets": a list of {"name": "…", "rows": [[…], …]}' };
    if (!sheets.some(s => s.rows.some(r => (Array.isArray(r) ? r : [r]).some(v => v !== null && v !== undefined && v !== '' && !(typeof v === 'object' && !v.formula && (v.value === null || v.value === ''))))))
      return { error: 'no cell in these sheets has anything in it, so nothing was written. Give the rows with their texts and numbers' };
    if (args.typedTotals) sheets = sheets.map(s => ({ ...s, asTyped: true }));
    const buffer = makeXlsx(sheets);
    const cells = sheets.reduce((n, s) => n + s.rows.length, 0);
    // Said to the model only when it happens; it knows if the row is meant to be something else (an average, say).
    const wrong = [], made = [], empty = [], moved = [], mended = [], nowhere = [], stepped = [], fixed = []; for (const s of sheets) rowsOf(s, { wrong, made, empty, moved, mended, nowhere, stepped, fixed });
    const set = fixed.length ? `Put right in the file: ${fixed.slice(0, 5).join('; ')}. Use these numbers in your answer.` : '';
    const changed = made.length ? `Totals written as formulas: ${made.slice(0, 5).join(', ')}${made.length > 5 ? ' and more' : ''}.` : '';
    const check = wrong.length ? `Check the total${wrong.length > 1 ? 's' : ''}: ${wrong.slice(0, 5).map(w => `${w.cell} says ${w.n}, but the numbers above it add up to ${w.sum} (${w.formula})`).join('; ')}. If it is meant to be their sum, create the file again with the formula.` : '';
    const all = counted(sheets.slice(0, 50).map((s, i) => ({ ...s, name: s.name || `Sheet${i + 1}` }))).found;
    const values = valuesNote(all, 'Make the file again with that mended.');
    // 2.204: words given beside the sheets are not in the workbook ("I have noted this in the file as well" was not true)
    const beside = args.sheets && typeof args.markdown === 'string' && args.markdown.split('\n').filter(l => !/^\s*(\||#|$)/.test(l)).join(' ').trim().length > 20
      ? 'Only the sheets are in the workbook, not the text in "markdown". Put what matters of it in a row or a sheet of its own, or say it only in your answer.' : '';
    const bare = empty.length ? `Nothing stands in ${empty.slice(0, 5).join(', ')}, in the total's row under a column of numbers. If that column can be added up, make the file again with its total too.` : '';
    const blankRows = []; for (const x of sheets) (x.rows || []).forEach((r, i) => { if (i > 2 && Array.isArray(r) && typeof r[0] === 'string' && r[0].length < 60 && (isTotal(r) || /\b(?:remaining|left over|left|balance|difference|result|kvar|återstår|saldo|resultat)\b/i.test(r[0])) && r.slice(1).every(v => v == null || v === '') && r.length > 1 && counts(x.rows[i - 1][1]) | counts(x.rows[i - 2][1])) blankRows.push(`${r[0]} (row ${i + 1})`); });
    const hollow = blankRows.length ? `No number stands beside ${blankRows.slice(0, 4).join(', ')}. Make the file again with a formula there.` : '';
    const leftOut = sheets.flatMap(s => incomeLeftOut(s.rows || []));
    const income = leftOut.length ? `Check what is left: ${leftOut.slice(0, 3).map(x => `${x.cell} (${x.formula}) adds up the costs but leaves out ${x.income}, the income right above them`).join('; ')}. If it is meant to be what is left of the income, make the file again with the income in it.` : '';
    const right = moved.length ? `A total stood in the wrong column and was moved: ${moved.slice(0, 5).join('; ')}.` : '';
    const aim = [stepped.length ? `A formula took the wrong row and was mended: ${stepped.slice(0, 5).join('; ')}${stepped.length > 5 ? `; and ${stepped.length - 5} more` : ''}.` : '', mended.length ? `A formula pointed at an empty row and was mended: ${mended.slice(0, 5).join('; ')}.` : '', nowhere.length ? `A formula points at an empty row: ${nowhere.slice(0, 5).join('; ')}. Make the file again with the right cell.` : ''].filter(Boolean).join(' ');
    const lost = nowhere.length || all.some(x => x.error) ? whereThings(sheets).trim() : '';
    const strange = counted(sheets.slice(0, 50).map((s, i) => ({ ...s, name: s.name || `Sheet${i + 1}` }))).rows.flatMap(rs => oddRows(rs, (r, c) => (typeof rs[r][c].value === 'number' ? rs[r][c].value : null))).slice(0, 2).join('\n');
    const note = [strange, set, changed, right, aim, hollow, check, income, bare, values, lost, beside].filter(Boolean).join('\n');
    return { buffer, kind: 'excel', note, summary: `Excel workbook, ${sheets.length} sheet${sheets.length > 1 ? 's' : ''}, ${cells.toLocaleString('en-GB')} rows` };
  } catch (e) { return { error: e.message }; }
}

module.exports = { makeDocx, makeXlsx, build, sheetsOf, picturesFor, DEF, zip, crc32, valuesNote, inPrograms };
