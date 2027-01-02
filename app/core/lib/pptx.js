// Oakbloom Core - making PowerPoint files (2.33), in plain Node: no packages, no programs.
// makePptx(markdown) turns Markdown into slides: "# Title" (or a line with ---) starts a slide; bullets, numbered
// lists, text, tables, two columns (two ## headings on a slide) and "Notes:" for the speaker notes.
'use strict';
const { picsOn } = require('./markdown');
const { textLang } = require('./textlang.cjs');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const IN = 914400, W = 12192000, H = 6858000;
const LEFT = 0.8, WIDE = 11.73, TOP = 1.75, BOTTOM = 6.7;      // the text area, in inches
const MAX_SLIDES = 100;

// ---------- Markdown -> slides ----------
const BULLET = /^(\s*)(?:[-*+•]|(\d{1,3})[.)])\s+(.*)$/;
const NOTES = /^\s*(?:>\s*)?[*_]{0,2}(?:speaker notes?|notes?|talarmanus|anteckningar|noteringar|talarstöd)\s*:[*_]{0,2}\s*(.*)$/i;
// Small models describe the slide instead of writing it: "Slide 1: Title slide", "**Title:** …", "**Image idea:** …".
const LABEL = /^[*_]{0,2}(title|titel|rubrik|heading|subtitle|underrubrik|undertitel|image(?: idea)?|picture|visual|bild|bildidé|bildförslag)\s*:[*_]{0,2}\s*(.+)$/i;
const GENERIC = /^(?:title(?: slide)?|titelbild|titelsida|titel)$/i;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const cells = l => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());
const isTableRule = l => l.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

function splitSlides(md) {
  let fence = false;
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n').map(l => { if (/^\s*```/.test(l)) { fence = !fence; return { l, code: true }; } return { l, code: fence }; });
  const count = re => lines.filter(x => !x.code && re.test(x.l)).length;
  // Some models write "# Title of the deck" and then every slide as "## …".
  const level2 = !count(RULE) && count(/^#\s+\S/) <= 1 && count(/^##\s+\S/) >= 2;
  const blocks = [[]];
  for (const x of lines) {
    if (!x.code && RULE.test(x.l)) { blocks.push([]); continue; }
    if (!x.code && (/^#\s+\S/.test(x.l) || (level2 && /^##\s+\S/.test(x.l)))) blocks.push([]);
    blocks[blocks.length - 1].push(x);
  }
  return blocks.filter(b => b.some(x => x.l.trim()));
}

function parseSlide(lines) {
  const s = { title: '', items: [], notes: [], pics: [] };
  let inNotes = false; const pictures = [];             // ideas for pictures go to the speaker notes
  for (let i = 0; i < lines.length; i++) {
    const { l, code } = lines[i]; let m;
    if (code) {
      if (/^\s*```/.test(l)) continue;
      if (inNotes) s.notes.push(l); else s.items.push({ kind: 'code', text: l || ' ' });
      continue;
    }
    if (!l.trim()) continue;
    if ((m = NOTES.exec(l))) { inNotes = true; if (m[1]) s.notes.push(m[1]); continue; }
    if (inNotes) { s.notes.push(l.trim()); continue; }
    if ((m = /^#{1,6}\s+(.*?)\s*#*$/.exec(l))) {
      const text = m[1].replace(/^(?:slide|bild)\s*\d+\s*[:.–—-]\s*/i, '');
      if ((!s.title || GENERIC.test(s.title)) && !s.items.length) s.title = text; else if (!GENERIC.test(text)) s.items.push({ kind: 'head', text });
      continue;
    }
    const own = picsOn(l); if (own) { s.pics.push(...own); continue; }
    if (l.includes('|') && lines[i + 1] && isTableRule(lines[i + 1].l)) {
      const rows = [cells(l)];
      for (i += 2; i < lines.length && lines[i].l.includes('|'); i++) rows.push(cells(lines[i].l));
      i--; s.items.push({ kind: 'table', rows }); continue;
    }
    if ((m = LABEL.exec(l.replace(/^\s*(?:[-*+•]\s+)?/, '')))) {
      const what = m[1].toLowerCase(), text = m[2].trim();
      if (/^(title|titel|rubrik|heading)$/.test(what)) s.title = text;
      else if (/^(subtitle|under)/.test(what)) s.items.push({ kind: 'text', text });
      else pictures.push(l.trim());
      continue;
    }
    if ((m = BULLET.exec(l))) { s.items.push({ kind: m[2] ? 'number' : 'bullet', n: m[2] ? +m[2] : 0, level: Math.min(2, Math.floor(m[1].replace(/\t/g, '    ').length / 2)), text: m[3] }); continue; }
    if ((m = /^\s*>\s?(.*)$/.exec(l))) { s.items.push({ kind: 'quote', text: m[1] }); continue; }
    s.items.push({ kind: 'text', text: l.trim() });
  }
  s.notes.push(...pictures);
  // "# Pros", bullets, "## Cons", bullets: two columns too, under both names.
  const at = s.items.findIndex(i => i.kind === 'head');
  if (s.title && at >= 2 && s.items.length - at > 2 && s.items.every((i, k) => k === at || i.kind === 'bullet')) {
    s.items.unshift({ kind: 'head', text: s.title });
    s.title += ` / ${s.items[at + 1].text}`;
  }
  return s;
}

// ---------- text ----------
// Inline Markdown as pieces: { t, b, i, s, code, url } or { br }
function pieces(text, base = {}) {
  const out = [];
  const walk = (s, f) => {
    const re = /(\*\*\*|___)(.+?)\1|(\*\*|__)(.+?)\3|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])|`([^`]+)`|~~(.+?)~~|\[([^\]]+)\]\((\S+?)(?:\s+"[^"]*")?\)|<br\s*\/?>/g;
    let last = 0, m;
    const add = (t, g) => { if (t) out.push({ t, ...g }); };
    while ((m = re.exec(s))) {
      add(s.slice(last, m.index), f);
      if (m[2] != null) walk(m[2], { ...f, b: true, i: true });
      else if (m[4] != null) walk(m[4], { ...f, b: true });
      else if (m[5] != null) walk(m[5], { ...f, i: true });
      else if (m[6] != null) walk(m[6], { ...f, i: true });
      else if (m[7] != null) add(m[7], { ...f, code: true });
      else if (m[8] != null) walk(m[8], { ...f, s: true });
      else if (m[9] != null) walk(m[9], /^(https?:|mailto:)/i.test(m[10]) ? { ...f, url: m[10] } : f);
      else out.push({ br: true });
      last = re.lastIndex;
    }
    add(s.slice(last), f);
  };
  walk(String(text), base);
  return out;
}
const plain = t => pieces(t).map(p => p.br ? ' ' : p.t).join('');
const fill = c => `<a:solidFill><a:schemeClr val="${c}"/></a:solidFill>`;
const MONO = '<a:latin typeface="Consolas"/><a:cs typeface="Consolas"/>';

// raw: code lines are taken as they are, without Markdown.
function runs(text, ctx, { sz, color, b, i, raw, font } = {}) {
  return (raw ? [{ t: String(text), code: true }] : pieces(text, { b, i })).map(p => {
    const attr = `lang="en-US"${sz ? ` sz="${Math.round(sz * 100)}"` : ''}${p.b ? ' b="1"' : ''}${p.i ? ' i="1"' : ''}${p.s ? ' strike="sngStrike"' : ''} dirty="0"`;
    if (p.br) return `<a:br><a:rPr ${attr}/></a:br>`;
    return `<a:r><a:rPr ${attr}>${color ? fill(color) : ''}${p.code ? MONO : font || ''}${p.url && ctx ? `<a:hlinkClick r:id="${ctx.link(p.url)}"/>` : ''}</a:rPr><a:t>${esc(p.t)}</a:t></a:r>`;
  }).join('');
}
const sizeOf = (it, sz) => it.kind === 'code' ? Math.max(11, sz - 4) : it.level ? Math.max(12, sz - 2 * it.level) : sz;
const isList = it => it.kind === 'bullet' || it.kind === 'number';
function paragraph(it, ctx, sz) {
  const size = sizeOf(it, sz), space = pts => `<a:spcBef><a:spcPts val="${Math.round(pts * 100)}"/></a:spcBef>`;
  if (isList(it)) {
    const num = it.kind === 'number', hang = num ? 0.4 : 0.3, left = hang + (it.level || 0) * 0.35;
    const bu = num ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${it.start > 1 ? ` startAt="${it.start}"` : ''}/>` : `<a:buFont typeface="Arial"/><a:buChar char="${it.level ? '–' : '•'}"/>`;
    return `<a:p><a:pPr marL="${Math.round(left * IN)}" indent="${-Math.round(hang * IN)}"${it.level ? ` lvl="${it.level}"` : ''}>${space(sz * (it.level ? 0.15 : 0.35))}<a:buClr><a:schemeClr val="accent1"/></a:buClr>${bu}</a:pPr>${runs(it.text, ctx, { sz: size })}</a:p>`;
  }
  const look = { head: { b: true, color: 'accent1' }, quote: { i: true, color: 'tx2' }, code: { raw: true } }[it.kind] || {};
  return `<a:p><a:pPr marL="${it.kind === 'quote' ? Math.round(0.3 * IN) : 0}" indent="0">${space(it.kind === 'code' ? 0 : sz * 0.35)}<a:buNone/></a:pPr>${runs(it.text, ctx, { sz: size, ...look })}</a:p>`;
}

// How high a paragraph gets, in points (a Calibri letter is a little under half its size wide).
function heightOf(it, sz, width) {
  const size = sizeOf(it, sz), room = width - (isList(it) ? 0.4 + (it.level || 0) * 0.35 : 0);
  const perLine = Math.max(8, room * 72 / (size * (it.kind === 'code' ? 0.55 : 0.47)));
  const parts = it.kind === 'code' ? [it.text] : pieces(it.text).map(p => p.br ? '\n' : p.t).join('').split('\n');
  return parts.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0) * size * 1.2 + (it.kind === 'code' ? 0 : sz * 0.35);
}
const total = (items, sz, width) => items.reduce((n, it) => n + heightOf(it, sz, width), 0);
const SIZES = [24, 22, 20, 18, 16];
// The largest text size that fits; what does not fit even at the smallest goes to a next slide.
function fit(items, width, height) {
  for (const sz of SIZES) if (total(items, sz, width) <= height * 72) return { sz, now: items, rest: [] };
  const sz = SIZES[SIZES.length - 1]; let n = 0, used = 0;
  for (; n < items.length; n++) { const h = heightOf(items[n], sz, width); if (n && used + h > height * 72) break; used += h; }
  if (n > 1 && items[n - 1].kind === 'head') n--;                // a heading does not stay alone at the bottom
  return { sz, now: items.slice(0, n), rest: items.slice(n) };
}

// ---------- shapes ----------
const xfrm = (x, y, w, h, tag = 'a') => `<${tag}:xfrm><a:off x="${Math.round(x * IN)}" y="${Math.round(y * IN)}"/><a:ext cx="${Math.round(w * IN)}" cy="${Math.round(h * IN)}"/></${tag}:xfrm>`;
const shape = (id, name, ph, pos, bodyPr, lst, body) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${pos}</p:spPr><p:txBody><a:bodyPr${bodyPr}><a:normAutofit/></a:bodyPr><a:lstStyle>${lst}</a:lstStyle>${body}</p:txBody></p:sp>`;
const placeholder = (id, name, ph, body, pos = '') => shape(id, name, ph, pos, '', '', body);
function tableFrame(id, rows, ctx, y, sz, rowH) {
  const n = Math.min(12, Math.max(...rows.map(r => r.length)));
  const lens = Array.from({ length: n }, (_, c) => Math.max(5, ...rows.map(r => Math.min(45, plain(r[c] || '').length))));
  const sum = lens.reduce((a, b) => a + b, 0), raw = lens.map(l => Math.max(Math.min(0.08, 1 / n), l / sum)), all = raw.reduce((a, b) => a + b, 0);
  const none = side => `<a:${side} w="0"><a:noFill/></a:${side}>`;
  const tr = rows.map((r, ri) => `<a:tr h="${Math.round(rowH * IN)}">${Array.from({ length: n }, (_, c) => {
    const t = r[c] || '';
    // A column of numbers is right-aligned, its heading too.
    const num = rows.length > 1 && rows.slice(1).every(x => !x[c] || (/\d/.test(x[c]) && /^[^A-Za-zÅÄÖåäö]*(kr|sek|usd|eur|tkr|mkr|%)?$/i.test(plain(x[c]).trim())));
    return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr${num ? ' algn="r"' : ''}/>${t ? runs(t, ctx, { sz, b: ri === 0 || undefined, color: ri === 0 ? 'bg1' : 'tx1', font: '<a:latin typeface="+mn-lt"/>' }) : `<a:endParaRPr lang="en-US" sz="${sz * 100}"/>`}</a:p></a:txBody>` +
      `<a:tcPr marL="137160" marR="137160" anchor="ctr">${none('lnL')}${none('lnR')}${none('lnT')}<a:lnB w="9525">${fill(ri === 0 ? 'accent1' : 'bg2')}</a:lnB>${ri === 0 ? fill('accent1') : '<a:noFill/>'}</a:tcPr></a:tc>`;
  }).join('')}</a:tr>`).join('');
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(LEFT, y, WIDE, rowH * rows.length, 'p')}` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${raw.map(r => `<a:gridCol w="${Math.round(r / all * WIDE * IN)}"/>`).join('')}</a:tblGrid>${tr}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

// A title and at most a few short lines.
const titleLike = s => s.items.length <= 4 && s.items.every(i => !i.level && i.kind !== 'table' && i.kind !== 'code' && plain(i.text).length < 160);
const titleOf = s => (ctx, part) => {
  const len = plain(s.title).length;
  return placeholder(2, 'Title', 'type="title"', `<a:p>${runs(s.title || ' ', ctx, { sz: len > 110 ? 22 : len > 45 ? 28 : undefined })}${part > 1 ? runs(`  (${part})`, null, { sz: 18, color: 'tx2' }) : ''}</a:p>`);
};
const bodyOf = (id, ph, items, sz, pos) => ctx => placeholder(id, 'Text', ph, items.map(it => paragraph(it, ctx, sz)).join(''), pos);

// 2.204: pictures on a slide, whole and in the middle of their places: beside the text when it fits in half the slide, else on slides
// after it, four on each. A small one grows to twice its size at most.
function picsIn(list, x, y, w, h) {
  const cols = list.length === 1 || (list.length === 2 && w < h * 1.3) ? 1 : 2, rows = Math.ceil(list.length / cols), gap = 0.2, cw = (w - gap * (cols - 1)) / cols, ch = (h - gap * (rows - 1)) / rows;
  return ctx => list.map(({ pic: p, alt }, i) => {
    const side = p.turn % 180, pw = side ? p.h : p.w, ph = side ? p.w : p.h, k = Math.min(cw / pw, ch / ph, 2 / 96), dw = p.w * k, dh = p.h * k;
    const mx = x + (i % cols) * (cw + gap) + cw / 2, my = y + Math.floor(i / cols) * (ch + gap) + ch / 2, at = xfrm(mx - dw / 2, my - dh / 2, dw, dh);
    return `<p:pic><p:nvPicPr><p:cNvPr id="${20 + i}" name="Picture ${i + 1}" descr="${esc(alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${ctx.picture(p)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
      `<p:spPr>${p.turn ? at.replace('<a:xfrm>', `<a:xfrm rot="${p.turn * 60000}">`) : at}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  }).join('');
}
function withPictures(s, first, pics) {
  const found = (s.pics || []).map(p => ({ ...p, pic: pics.get(p.src) })).filter(p => p.pic), area = BOTTOM - TOP, title = titleOf(s);
  if (!found.length) return layoutSlide(s, first);
  if (!first && s.items.length && found.length <= 2 && !s.items.some(i => i.kind === 'table')) {
    const sz = SIZES.find(z => total(s.items, z, HALF) <= area * 72);
    if (sz) { numbered(s); return [{ layout: 4, notes: s.notes, shapes: ctx => title(ctx) + bodyOf(3, 'sz="half" idx="1"', s.items, sz)(ctx) + picsIn(found, LEFT + HALF + 0.6, TOP, HALF, area)(ctx) }]; }
  }
  const out = s.items.length || first ? layoutSlide(s, first) : [], before = first ? 0 : out.length;
  for (let i = 0; i < found.length; i += 4) { const part = before + i / 4 + 1, some = found.slice(i, i + 4); out.push({ layout: 5, shapes: ctx => title(ctx, part) + picsIn(some, LEFT, TOP, WIDE, area)(ctx) }); }
  if (!out[0].notes) out[0].notes = s.notes;
  return out;
}

// Numbered lists count on after a sub-item or a slide break.
function numbered(s) {
  let count = 0;
  for (const it of s.items) {
    if (it.level) continue;
    if (it.kind === 'number') { count = it.n === 1 || !count ? it.n : count + 1; it.start = count; } else if (it.kind !== 'table') count = 0;
  }
}
// One slide of the text -> one or more finished slides: { layout, notes, shapes(ctx) }.
// Layouts: 1 title slide, 2 title and text, 3 section, 4 two columns, 5 title only.
function layoutSlide(s, first) {
  numbered(s);
  const title = titleOf(s), body = bodyOf;
  const texts = s.items.filter(i => i.kind !== 'table');
  // The first slide (titleLike), and a slide with only a title: the coloured layouts.
  if ((first && titleLike(s)) || !s.items.length) {
    const len = plain(s.title).length;
    return [{ layout: first ? 1 : 3, notes: s.notes, shapes: ctx =>
      placeholder(2, 'Title', first ? 'type="ctrTitle"' : 'type="title"', `<a:p>${runs(s.title || ' ', ctx, { sz: len > 90 ? 30 : len > 45 ? 36 : undefined })}</a:p>`) +
      (first && texts.length ? placeholder(3, 'Subtitle', 'type="subTitle" idx="1"', texts.map(i => `<a:p>${runs(i.text, ctx)}</a:p>`).join('')) : '') }];
  }
  const area = BOTTOM - TOP, out = [];
  // Two headings with text under each, and nothing else: two columns.
  const heads = s.items.map((it, i) => it.kind === 'head' ? i : -1).filter(i => i >= 0);
  if (heads.length === 2 && heads[0] === 0 && heads[1] > 1 && heads[1] < s.items.length - 1 && texts.length === s.items.length) {
    const cols = [s.items.slice(0, heads[1]), s.items.slice(heads[1])], sz = SIZES.slice(1).find(z => cols.every(c => total(c, z, HALF) <= area * 72));
    if (sz) return [{ layout: 4, notes: s.notes, shapes: ctx => title(ctx) + cols.map((c, k) => body(3 + k, `sz="half" idx="${k + 1}"`, c, sz)(ctx)).join('') }];
  }
  // Text first, then each table; what does not fit goes on to a next slide with the same title.
  let items = s.items;
  while (items.length) {
    const t = items.findIndex(i => i.kind === 'table'), text = t < 0 ? items : items.slice(0, t), tab = t < 0 ? null : items[t], part = out.length + 1;
    const need = text.length ? total(text, 18, WIDE) / 72 + 0.2 : 0;
    const together = tab && area - need >= 0.4 * Math.min(tab.rows.length, 4) + 0.1;
    if (!together) {
      const f = fit(text, WIDE, area), words = body(3, 'idx="1"', f.now, f.sz);
      out.push({ layout: 2, shapes: ctx => title(ctx, part) + words(ctx) });
      items = [...f.rest, ...items.slice(text.length)];
      continue;
    }
    const long = Math.max(...tab.rows.map(r => r.reduce((n, c) => n + plain(c).length, 0)));
    const sz = tab.sz || (tab.rows.length > 9 || long > 110 ? 12 : long > 70 ? 14 : 16), y = TOP + need + 0.05;
    const rowH = Math.max(sz === 16 ? 0.45 : 0.4, Math.ceil(long * sz * 0.5 / 72 / (WIDE - 1)) * sz * 1.2 / 72 + 0.12);
    const max = Math.max(2, Math.floor((BOTTOM - y) / rowH)), rows = tab.rows.slice(0, max), left = tab.rows.slice(max);
    const words = text.length ? body(3, 'idx="1"', text, 18, xfrm(LEFT, TOP, WIDE, need)) : () => '';
    out.push({ layout: text.length ? 2 : 5, shapes: ctx => title(ctx, part) + words(ctx) + tableFrame(9, rows, ctx, y, sz, rowH) });
    items = [...(left.length ? [{ kind: 'table', sz, rows: [tab.rows[0], ...left] }] : []), ...items.slice(t + 1)];
  }
  out[0].notes = s.notes;
  return out;
}

// ---------- the fixed parts ----------
const EMPTY = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const T = t => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${t}</a:t></a:r></a:p>`;
const slideNo = t => `<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>${t}</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>`;
const NUMBER_PH = 'type="sldNum" sz="quarter" idx="12"';
const number = (color = 'tx2') => shape(6, 'Slide number', NUMBER_PH, xfrm(11.53, 6.9, 1, 0.35), ' rIns="0" anchor="ctr"', `<a:lvl1pPr algn="r"><a:defRPr sz="1100">${fill(color)}</a:defRPr></a:lvl1pPr>`, slideNo('‹#›'));
const white = (sz, b) => `<a:lvl1pPr marL="0" indent="0" algn="l"><a:buNone/><a:defRPr sz="${sz}"${b ? ' b="1"' : ''}>${fill('bg1')}</a:defRPr></a:lvl1pPr>`;
const layout = (type, name, bg, shapes) => XML + `<p:sldLayout ${NS}${bg ? ' showMasterSp="0"' : ''}${type ? ` type="${type}"` : ''} preserve="1"><p:cSld name="${name}">${bg ? `<p:bg><p:bgPr>${fill(bg)}<a:effectLst/></p:bgPr></p:bg>` : ''}<p:spTree>${EMPTY}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const TITLE = shape(2, 'Title', 'type="title"', '', '', '', T('Title'));
const HALF = (WIDE - 0.6) / 2;
const LAYOUTS = [
  layout('title', 'Title slide', 'accent1', shape(2, 'Title', 'type="ctrTitle"', xfrm(LEFT, 1.5, 11, 2.35), ' lIns="0" anchor="b"', white(4400, true), T('Title')) + shape(3, 'Subtitle', 'type="subTitle" idx="1"', xfrm(LEFT, 4.3, 11, 1.8), ' lIns="0"', white(2200), T('Subtitle'))),
  layout('obj', 'Title and text', '', TITLE + shape(3, 'Text', 'idx="1"', '', '', '', T('Text')) + number()),
  layout('', 'Section', 'accent1', shape(2, 'Title', 'type="title"', xfrm(LEFT, 1.9, 11, 2.15), ' lIns="0" anchor="b"', white(4000, true), T('Title')) + number('bg1')),
  layout('twoObj', 'Two columns', '', TITLE + shape(3, 'Text 1', 'sz="half" idx="1"', xfrm(LEFT, TOP, HALF, BOTTOM - TOP), '', '', T('Text')) + shape(4, 'Text 2', 'sz="half" idx="2"', xfrm(LEFT + HALF + 0.6, TOP, HALF, BOTTOM - TOP), '', '', T('Text')) + number()),
  layout('titleOnly', 'Title only', '', TITLE + number()),
];
const CLRMAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const BG = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';
const level = n => `<a:lvl${n}pPr marL="${320040 * n}" indent="-274320" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="${n === 1 ? '•' : '–'}"/><a:defRPr sz="${2400 - 200 * n}" kern="1200">${fill('tx1')}<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`;
const MASTER = XML + `<p:sldMaster ${NS}><p:cSld>${BG}<p:spTree>${EMPTY}` +
  shape(2, 'Title', 'type="title"', xfrm(LEFT, 0.4, WIDE, 0.95), ' lIns="0" rIns="0" anchor="b"', '', T('Title')) + shape(3, 'Text', 'type="body" idx="1"', xfrm(LEFT, TOP, WIDE, BOTTOM - TOP), ' lIns="0" rIns="0"', '', T('Text')) + number().replace('idx="12"', 'idx="4"') +
  `</p:spTree></p:cSld>${CLRMAP}<p:sldLayoutIdLst>${LAYOUTS.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldLayoutIdLst>` +
  `<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/><a:defRPr sz="3600" b="1" kern="1200">${fill('tx1')}<a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>` +
  `<p:bodyStyle>${[1, 2, 3].map(level).join('')}</p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:otherStyle></p:txStyles></p:sldMaster>`;
const theme = name => XML + `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}"><a:themeElements><a:clrScheme name="Oakbloom">` +
  [['dk1', '1F2723'], ['lt1', 'FFFFFF'], ['dk2', '5C6B63'], ['lt2', 'DCE5DF'], ['accent1', '2F6B4F'], ['accent2', 'E3B23C'], ['accent3', '3F7CAC'], ['accent4', 'C8553D'], ['accent5', '7A6C9D'], ['accent6', '6B8F71'], ['hlink', '1F6FB2'], ['folHlink', '7A6C9D']].map(([k, c]) => `<a:${k}><a:srgbClr val="${c}"/></a:${k}>`).join('') + '</a:clrScheme>' +
  `<a:fontScheme name="Oakbloom">${['major', 'minor'].map(k => `<a:${k}Font><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${k}Font>`).join('')}</a:fontScheme>` +
  `<a:fmtScheme name="Oakbloom"><a:fillStyleLst>${fill('phClr').repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill('phClr')}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill('phClr').repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const picture = (idx, pr) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"${idx}/></p:nvPr></p:nvSpPr>${pr}</p:sp>`;
const NOTES_MASTER = XML + `<p:notesMaster ${NS}><p:cSld>${BG}<p:spTree>${EMPTY}${picture(' idx="2"', `<p:spPr>${xfrm(0.75, 0.9, 6, 3.375)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="9525">${fill('bg2')}</a:ln></p:spPr>`)}` +
  shape(3, 'Notes', 'type="body" sz="quarter" idx="3"', xfrm(0.75, 4.6, 6, 4.5), '', '', T('Notes')) + `</p:spTree></p:cSld>${CLRMAP}<p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200">${fill('tx1')}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;
const rels = list => XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

// zip: the packer in office.js. Returns { buffer, slides }.
function makePptx(markdown, { title = '', zip, pics = new Map() } = {}) {
  // 2.224: a page break stood as text on the slide
  markdown = String(markdown).replace(/^[ \t]*\\(?:pagebreak|newpage)[ \t]*$(?=\s*(#)?)/gim, (_, title) => (title ? '' : '---'));
  let blocks = splitSlides(markdown).map(parseSlide);
  // "# Name of the talk" alone, and then the real title slide.
  if (blocks.length > 2 && !blocks[0].items.length && !blocks[0].pics.length && titleLike(blocks[1]) && blocks[1].items.length && blocks[1].items.every(i => i.kind === 'text')) blocks.shift();
  // A separate title becomes a title slide only when the slides do not start with one (a model that was asked for
  // six slides and got seven made the whole file again).
  if (title && !(blocks[0] && (titleLike(blocks[0]) || plain(blocks[0].title).toLowerCase().includes(String(title).toLowerCase().trim())))) blocks = [{ title: String(title), items: [], notes: [], pics: [] }, ...blocks];
  // Notes after a last --- belong to the slide before.
  blocks = blocks.filter((b, i) => { if (i && !b.title && !b.items.length && !b.pics.length && b.notes.length) { blocks[i - 1].notes.push(...b.notes); return false; } return true; });
  if (!blocks.length) throw new Error('give the slides in "markdown": "# Title" starts each slide');
  const slides = blocks.flatMap((s, i) => withPictures(s, i === 0 && blocks.length > 1, pics)), media = [];
  if (slides.length > MAX_SLIDES) throw new Error(`that makes ${slides.length} slides (max ${MAX_SLIDES}); make it shorter`);
  const files = [], notes = [];
  slides.forEach((s, i) => {
    const n = i + 1, r = [['rId1', 'slideLayout', `../slideLayouts/slideLayout${s.layout}.xml`]], text = (s.notes || []).filter(l => l.trim());
    const imageOf = p => { if (!media.includes(p)) media.push(p); const id = `rPic${media.indexOf(p) + 1}`; if (!r.some(x => x[0] === id)) r.push([id, 'image', `../media/picture${media.indexOf(p) + 1}.${p.type}`]); return id; };
    const shapes = s.shapes({ picture: imageOf, link(url) { const id = `rLink${r.length}`; r.push([id, 'hyperlink', url, true]); return id; } });
    const num = s.layout === 1 ? '' : placeholder(12, 'Slide number', NUMBER_PH, slideNo(n));
    if (text.length) {
      notes.push(n); r.push(['rNotes', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]);
      files.push([`ppt/notesSlides/notesSlide${n}.xml`, XML + `<p:notes ${NS}><p:cSld><p:spTree>${EMPTY}${picture('', '<p:spPr/>')}` +
        placeholder(3, 'Notes', 'type="body" idx="1"', text.map(l => `<a:p>${runs(l.replace(/^\s*[-*]\s+/, '• '), null)}</a:p>`).join('')) + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>'],
      [`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${n}.xml`]])]);
    }
    files.push([`ppt/slides/slide${n}.xml`, XML + `<p:sld ${NS}><p:cSld><p:spTree>${EMPTY}${shapes}${num}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`], [`ppt/slides/_rels/slide${n}.xml.rels`, rels(r)]);
  });
  // The language whose dictionary checks the spelling (2.222; English before, whatever the text).
  const lang = textLang(`${title}\n${markdown}`);
  if (lang && lang !== 'en-GB') for (const f of files) if (typeof f[1] === 'string') f[1] = f[1].replace(/(<a:(?:rPr|endParaRPr) lang=")en-US"/g, `$1${lang}"`);
  const type = (p, t) => `<Override PartName="/${p}.xml" ContentType="application/vnd.openxmlformats-${t}+xml"/>`, P = 'officedocument.presentationml.';
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z'), has = notes.length > 0;
  const buffer = zip([
    ['[Content_Types].xml', XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      (media.length ? '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' : '') +
      type('ppt/presentation', P + 'presentation.main') + type('ppt/slideMasters/slideMaster1', P + 'slideMaster') + LAYOUTS.map((_, i) => type(`ppt/slideLayouts/slideLayout${i + 1}`, P + 'slideLayout')).join('') +
      slides.map((_, i) => type(`ppt/slides/slide${i + 1}`, P + 'slide')).join('') + notes.map(n => type(`ppt/notesSlides/notesSlide${n}`, P + 'notesSlide')).join('') + type('ppt/theme/theme1', 'officedocument.theme') +
      (has ? type('ppt/notesMasters/notesMaster1', P + 'notesMaster') + type('ppt/theme/theme2', 'officedocument.theme') : '') + type('docProps/core', 'package.core-properties') + type('docProps/app', 'officedocument.extended-properties') + '</Types>'],
    ['_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml']])],
    ['docProps/core.xml', XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(plain(title || blocks[0].title).slice(0, 200))}</dc:title><dc:creator>Oakbloom AI</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', XML + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Oakbloom AI</Application></Properties>'],
    ['ppt/presentation.xml', XML + `<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${has ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`],
    ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...(has ? [['rId2', 'notesMaster', 'notesMasters/notesMaster1.xml']] : []), ['rId3', 'theme', 'theme/theme1.xml'], ...slides.map((_, i) => [`rId${10 + i}`, 'slide', `slides/slide${i + 1}.xml`])])],
    ['ppt/theme/theme1.xml', theme('Oakbloom')],
    ['ppt/slideMasters/slideMaster1.xml', MASTER],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([...LAYOUTS.map((_, i) => [`rId${i + 1}`, 'slideLayout', `../slideLayouts/slideLayout${i + 1}.xml`]), ['rId9', 'theme', '../theme/theme1.xml']])],
    ...LAYOUTS.flatMap((l, i) => [[`ppt/slideLayouts/slideLayout${i + 1}.xml`, l], [`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])]]),
    ...(has ? [['ppt/notesMasters/notesMaster1.xml', NOTES_MASTER], ['ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme2.xml']])], ['ppt/theme/theme2.xml', theme('Notes')]] : []),
    ...files, ...media.map((p, i) => [`ppt/media/picture${i + 1}.${p.type}`, p.data]),
  ]);
  return { buffer, slides: slides.length };
}

// 2.223: how many slides the user asked for, else 0. Seen: "4 bilder" became 6 slides, and "5 slides" 6, the title slide not counted.
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, en: 1, två: 2, tre: 3, fyra: 4, fem: 5, sex: 6, sju: 7, åtta: 8, nio: 9, tio: 10 };
function slidesAsked(words) {
  const t = String(words || '').toLowerCase();
  if (!/power ?point|pptx?(?!\p{L})|presentation|slide|bildspel/u.test(t) || /(?<!\p{L})(?:more|add|another|extra|change|update|remove|delete|fler|till fler|lägg till|ändra|ta bort|uppdatera|title slide|titelbild|titelsida|plus)(?!\p{L})/u.test(t)) return 0;
  const all = [...t.matchAll(new RegExp(`(?<![\\p{L}\\d.,–-])(\\d{1,2}|${Object.keys(NUMBERS).join('|')})(?: |-)(?:slides?|bilder|diabilder|sidor|pages)(?!\\p{L})(?! (?:på|av|från|or|eller|max|at most|högst|per|minute))`, 'gu'))];
  // "about 5", "5 to 7", "at least 5", "5 or 6": not one number
  if (all.length !== 1 || /(?:about|around|roughly|approximately|least|most|than|max(?:imum)?|up to|or|to|and|ca\.?|cirka|ungefär|runt|minst|högst|upp till|eller|till|och)\s*$/u.test(t.slice(0, all[0].index))) return 0;
  return NUMBERS[all[0][1]] || +all[0][1];
}
module.exports = { makePptx, splitSlides, parseSlide, slidesAsked };
