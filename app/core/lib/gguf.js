// Oakbloom Core - reads the header of a GGUF model file (2.60): the settings stored in it and the names of its
// tensors, never the weights. Used to see whether a model file carries its own guessing layers (MTP, "nextn"),
// so the engine can let the model guess its next words itself. No packages.
'use strict';
const fs = require('fs');

// Reads a file front to back in pieces; only the header is ever read (tens of MB at most, usually a few).
function reader(file) {
  const fd = fs.openSync(file, 'r');
  const CHUNK = 1 << 20;
  let buf = Buffer.alloc(0), at = 0, pos = 0;
  const need = n => {
    if (buf.length - at >= n) return;
    const rest = buf.subarray(at);
    const add = Buffer.alloc(Math.max(CHUNK, n - rest.length));
    const got = fs.readSync(fd, add, 0, add.length, pos);
    pos += got;
    buf = Buffer.concat([rest, add.subarray(0, got)]); at = 0;
    if (buf.length < n) throw new Error('the file ends inside its header');
  };
  const r = {
    u8: () => { need(1); return buf[at++]; },
    u32: () => { need(4); const v = buf.readUInt32LE(at); at += 4; return v; },
    u64: () => { need(8); const v = Number(buf.readBigUInt64LE(at)); at += 8; return v; },
    bytes: n => { need(n); const v = buf.subarray(at, at + n); at += n; return v; },
    skip: n => { while (n > 0) { const s = Math.min(n, CHUNK); need(s); at += s; n -= s; } },
    close: () => fs.closeSync(fd),
  };
  return r;
}

const SIZE = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const MAX_STR = 1 << 24;

// { version, meta: {key: value} (arrays are left out, only their length is kept), tensors: [names] }
function header(file) {
  const r = reader(file);
  try {
    if (r.bytes(4).toString('latin1') !== 'GGUF') throw new Error('not a GGUF file');
    const version = r.u32();
    const count = version === 1 ? r.u32 : r.u64;
    const str = () => { const n = count(); if (n > MAX_STR) throw new Error('broken header'); return r.bytes(n).toString('utf8'); };
    const value = t => {
      switch (t) {
        case 0: return r.u8();
        case 1: { const v = r.u8(); return v > 127 ? v - 256 : v; }
        case 4: return r.u32();
        case 5: { const v = r.u32(); return v | 0; }
        case 7: return r.u8() !== 0;
        case 8: return str();
        case 10: return r.u64();
        case 9: {
          const it = r.u32(), n = count();
          if (it === 8) for (let i = 0; i < n; i++) r.skip(count());
          else if (SIZE[it]) r.skip(SIZE[it] * n);
          else throw new Error('broken header');
          return { array: n };
        }
        default:
          if (!SIZE[t]) throw new Error('broken header');
          r.skip(SIZE[t]); return null;
      }
    };
    const nTensors = count(), nKv = count();
    const meta = {};
    for (let i = 0; i < nKv; i++) { const k = str(); meta[k] = value(r.u32()); }
    const tensors = [];
    for (let i = 0; i < nTensors; i++) {
      tensors.push(str());
      const dims = r.u32(); r.skip(8 * dims + 4 + 8);   // dimensions, type, offset
    }
    return { version, meta, tensors };
  } finally { r.close(); }
}

// Does this model file hold its own guessing layers (multi-token prediction)? Either the setting that says how many
// there are (llama.cpp: "<arch>.nextn_predict_layers") or tensors named "...nextn...". Only the first part of a split
// file is read: it has the settings, and the engine reads the same.
function hasMtp(file) {
  try {
    const h = header(file);
    const n = Object.entries(h.meta).find(([k]) => /\.nextn_predict_layers$/.test(k));
    if (n && Number(n[1]) > 0) return true;
    return h.tensors.some(t => /(^|\.)nextn\./.test(t));
  } catch { return false; }
}

module.exports = { header, hasMtp };
