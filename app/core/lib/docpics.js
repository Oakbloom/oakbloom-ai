// Oakbloom Core - pictures in the Word and PDF files Oakbloom makes (2.204): ![what it shows](photo.jpg) on a line of its own.
// JPEG and PNG, in plain Node. A JPEG goes in as it is, turned the way the camera held it.
'use strict';
const zlib = require('node:zlib');

// The size, and for a photo how the camera was held (Exif: 3 upside down, 6 a quarter turn right, 8 a quarter turn left).
function jpeg(b) {
  let at = 2, turn = 0;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) { at++; continue; }
    const m = b[at + 1]; if (m === 0xff) { at++; continue; } if (m === 0xd8 || m === 1 || (m >= 0xd0 && m <= 0xd7)) { at += 2; continue; }
    const len = b.readUInt16BE(at + 2), d = b.subarray(at + 4, at + 2 + len);
    if (m === 0xe1 && d.toString('latin1', 0, 4) === 'Exif' && !turn) try {
      const t = d.subarray(6), le = t.toString('latin1', 0, 2) === 'II', u16 = o => (le ? t.readUInt16LE(o) : t.readUInt16BE(o)), u32 = o => (le ? t.readUInt32LE(o) : t.readUInt32BE(o)), ifd = u32(4);
      for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === 0x112) turn = { 3: 180, 6: 90, 8: 270 }[u16(ifd + 10 + i * 12)] || 0;
    } catch { /* a broken note about the photo: as it lies */ }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'jpeg', data: b, h: d.readUInt16BE(1), w: d.readUInt16BE(3), n: d[5], turn };
    if (m === 0xda) break;
    at += 2 + len;
  }
  return null;
}
function png(b) {
  let at = 8, p = null; const parts = [];
  while (at + 12 <= b.length) {
    const len = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8), d = b.subarray(at + 8, at + 8 + len); at += 12 + len;
    if (type === 'IHDR') p = { type: 'png', data: b, w: d.readUInt32BE(0), h: d.readUInt32BE(4), bits: d[8], colour: d[9], laced: d[12], turn: 0 };
    else if (type === 'PLTE' && p) p.palette = d; else if (type === 'tRNS' && p) p.clear = d; else if (type === 'IDAT') parts.push(d); else if (type === 'IEND') break;
  }
  if (!p || !parts.length) return null;
  p.idat = parts; return p;
}
// The bytes of a picture file -> what the writers need. An error says what to do instead.
function read(b, name) {
  const p = b[0] === 0xff && b[1] === 0xd8 ? jpeg(b) : b.length > 33 && b.readUInt32BE(0) === 0x89504e47 ? png(b) : undefined;
  if (p === undefined) throw new Error(`${name} is not a PNG or JPEG picture. Make a PNG of it first`);
  if (!p || !p.w || !p.h) throw new Error(`${name} is damaged, so it cannot be put in the document`);
  return p;
}

// How large it stands on the page, in points: as many as it has at 96 dots an inch, never larger than the room.
function size(p, width, height) {
  const [w, h] = p.turn % 180 ? [p.h, p.w] : [p.w, p.h], k = Math.min(0.75, width / w, height / h);
  return { w: w * k, h: h * k };
}

// A PNG with see-through parts, or one written in a way PDF does not know, is taken apart: its colours and how much of each is seen.
function points(p) {
  const per = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[p.colour], bpp = Math.max(1, per * p.bits >> 3), b = zlib.inflateSync(Buffer.concat(p.idat));
  const rgb = Buffer.alloc(p.w * p.h * 3), seen = Buffer.alloc(p.w * p.h, 255); let at = 0, through = false;
  const passes = p.laced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.ceil((p.w - x0) / dx), h = Math.ceil((p.h - y0) / dy); if (w <= 0 || h <= 0) continue;
    const row = Math.ceil(w * per * p.bits / 8); let up = Buffer.alloc(row);
    for (let r = 0; r < h; r++) {
      const f = b[at], l = Buffer.from(b.subarray(at + 1, at + 1 + row)); at += row + 1;
      for (let i = 0; i < l.length; i++) {
        const a = i >= bpp ? l[i - bpp] : 0, u = up[i], c = i >= bpp ? up[i - bpp] : 0;
        if (f === 1) l[i] += a; else if (f === 2) l[i] += u; else if (f === 3) l[i] += (a + u) >> 1;
        else if (f === 4) { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); l[i] += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      }
      up = l;
      const raw = k => (p.bits === 8 ? l[k] : p.bits === 16 ? l[k * 2] : (l[k * p.bits >> 3] >> (8 - p.bits - (k * p.bits & 7))) & ((1 << p.bits) - 1)), full = v => (p.bits < 8 ? v * 255 / ((1 << p.bits) - 1) : v);
      for (let i = 0; i < w; i++) {
        const o = (y0 + r * dy) * p.w + x0 + i * dx, k = i * per; let R, G, B, A = 255;
        if (p.colour === 3) { const n = raw(k); R = p.palette[n * 3]; G = p.palette[n * 3 + 1]; B = p.palette[n * 3 + 2]; if (p.clear && n < p.clear.length) A = p.clear[n]; }
        else if (p.colour === 0 || p.colour === 4) { R = G = B = full(raw(k)); if (p.colour === 4) A = raw(k + 1); else if (p.clear && p.bits <= 8 && raw(k) === p.clear.readUInt16BE(0)) A = 0; }
        else { R = raw(k); G = raw(k + 1); B = raw(k + 2); if (p.colour === 6) A = raw(k + 3); else if (p.clear && p.bits === 8 && R === p.clear[1] && G === p.clear[3] && B === p.clear[5]) A = 0; }
        rgb[o * 3] = R; rgb[o * 3 + 1] = G; rgb[o * 3 + 2] = B; seen[o] = A; if (A < 255) through = true;
      }
    }
  }
  return { rgb, seen: through ? seen : null };
}
// The picture as PDF objects: add(body) gives the object's number.
function toPdf(p, add) {
  const head = `/Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h}`;
  if (p.type === 'jpeg') return add([`<< ${head} /ColorSpace /${{ 1: 'DeviceGray', 4: 'DeviceCMYK' }[p.n] || 'DeviceRGB'} /BitsPerComponent 8${p.n === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : ''} /Filter /DCTDecode /Length ${p.data.length} >>`, p.data]);
  if (!p.laced && !p.clear && p.bits <= 8 && p.colour < 4) {                       // PDF reads these as they are
    const n = p.colour === 2 ? 3 : 1, data = Buffer.concat(p.idat);
    const space = p.colour === 3 ? `[/Indexed /DeviceRGB ${p.palette.length / 3 - 1} <${p.palette.toString('hex')}>]` : n === 3 ? '/DeviceRGB' : '/DeviceGray';
    return add([`<< ${head} /ColorSpace ${space} /BitsPerComponent ${p.bits} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${n} /BitsPerComponent ${p.bits} /Columns ${p.w} >> /Length ${data.length} >>`, data]);
  }
  const { rgb, seen } = points(p), c = zlib.deflateSync(rgb), a = seen && zlib.deflateSync(seen);
  const mask = a && add([`<< ${head} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${a.length} >>`, a]);
  return add([`<< ${head} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${c.length}${mask ? ` /SMask ${mask} 0 R` : ''} >>`, c]);
}

module.exports = { read, size, toPdf };
