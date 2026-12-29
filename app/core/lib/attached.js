// Oakbloom Core - the files the user attaches, as files (2.203). The model reads their text in the message, and until now it had
// nothing else: to add up a table it first wrote the whole table again, and a changed Excel file was a new one without the
// user's formatting. Now the file itself lies in the chat's folder, in "attached", from the first step that works there, and the
// message says so (withFiles in agent.js). A chat that only asks about a file puts nothing there.
//  - The file as it was is kept in Oakbloom's data (attached/<id>.bin) until no message names it.
//  - A name is given once in each folder: another "report.xlsx" becomes "report (2).xlsx". names.json remembers them.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const safefile = require('./safefile');

let DIR = null;
const configure = dataDir => { DIR = path.join(dataDir, 'attached'); };
const idOf = (name, text) => crypto.createHash('sha256').update(`${name}\0${text}`).digest('hex').slice(0, 12);
const bin = id => path.join(DIR, `${id}.bin`), NAMES = () => path.join(DIR, 'names.json');
// 3D files are saved elsewhere (Parts); of a recording there is only what was said in it.
const SKIP = /\.(stl|step|stp|3mf|obj|iges|igs|ply|mp3|wav|m4a|ogg|oga|opus|flac|aac|webm|mp4|mov|mkv|wma|amr)$/i;
const PASTED = 'Pasted text.txt';

// The bytes of a document whose text the window gets (/api/extract): found again by name and text when the message comes.
function keep(name, text, bytes) {
  const id = idOf(name, text), f = bin(id);
  fs.mkdirSync(DIR, { recursive: true });
  if (fs.existsSync(f)) { const now = new Date(); fs.utimesSync(f, now, now); } else { fs.writeFileSync(f + '.part', bytes); fs.renameSync(f + '.part', f); }
  return id;
}
const clean = name => String(name).replace(/[\x00-\x1f<>:"/\\|?*\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]+/g, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(-120).replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1') || 'file';

// Gives each file of a message its place. files: { name, text } with the whole text; root: the folder on this computer; folder: the
// project's folder's name, '' for Workspace; full: say the whole path ("This computer"). Returns files with `orig`, `at` and `folder`.
function stamp(files, { chat, root, folder = '', full = false }) {
  if (!DIR) return files;
  const all = safefile.readJson(NAMES(), {}) || {}, used = all[folder] = all[folder] || {}; let changed = false;
  const out = files.map(f => {
    if (!f.text || SKIP.test(f.name) || (f.name === PASTED && f.text.length < 4000)) return f;
    try {
      let id = idOf(f.name, f.text);
      if (!fs.existsSync(bin(id))) { if (/\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm)$/i.test(f.name)) return f; keep(f.name, f.text, Buffer.from(f.text)); }
      const base = clean(f.name), ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
      let name = base;
      for (let i = 2; ; i++) {
        const key = name.toLowerCase(), u = used[key];
        if (u && u.id === id && u.chat === chat) break;
        // The same file in another chat has the same place, as long as nobody changed or deleted it there.
        if (u && u.id === id) { const there = path.join(root, 'attached', name); let now = null; try { now = fs.readFileSync(there); } catch { /* not there */ } if (!now || now.equals(fs.readFileSync(bin(id)))) { if (!now && u.placed) { delete u.placed; changed = true; } break; } }
        if (!u && !fs.existsSync(path.join(root, 'attached', name))) { used[key] = { id, chat }; changed = true; break; }
        name = `${stem} (${i})${ext}`;
      }
      return { ...f, orig: id, at: full ? path.join(root, 'attached', name) : `attached/${name}`, folder };
    } catch (e) { console.log(`[attached] ${e.message}`); return f; }      // the text is still in the message
  });
  if (changed) safefile.write(NAMES(), JSON.stringify(all));
  return out;
}

// 2.204: the pictures of a message get a place too: until now the model only saw them, so "make this photo black and white" or "put these
// in a PDF" could not be done. pics: [{ id, … }]; read(id) gives { buf, type } or its bytes; the rest as stamp.
function stampPictures(pics, read, o) {
  if (!DIR) return pics;
  return pics.map(p => {
    try {
      const b = p.orig && p.at ? null : read(p.id); if (!b) return p;
      const ext = path.extname(p.id).toLowerCase() || '.jpg', name = `picture${ext}`, text = `[picture ${p.id}]`;
      keep(name, text, b); const f = stamp([{ name, text }], o)[0];
      return f.at ? { ...p, orig: f.orig, at: f.at, folder: f.folder } : p;
    } catch (e) { console.log(`[attached] ${e.message}`); return p; }
  });
}

// A workspace whose first step in an answer puts the chat's attached files in place. files(): those of the chat's messages;
// write(at, bytes): how a file is written there. where(path): where a file of the folder is on this computer (none: "This computer",
// where the files are the user's own and only what was approved happens to them).
function into(ws, { files, write, where = null }) {
  if (!ws) return ws;
  let done = false;
  const place = async signal => {
    if (done) return; done = true;
    const all = safefile.readJson(NAMES(), {}) || {}; let changed = false;
    for (const f of files()) {
      const u = (all[f.folder || ''] || {})[path.basename(f.at.replace(/\\/g, '/')).toLowerCase()];
      if (!u || u.id !== f.orig || u.placed) continue;                    // placed once: what the chat or the user did to it since stays
      try { await write(f.at, fs.readFileSync(bin(f.orig)), signal); u.placed = 1; changed = true; } catch (e) { console.log(`[attached] ${e.message}`); }
    }
    if (changed) safefile.write(NAMES(), JSON.stringify(all));
  };
  // Said when the workspace is switched on: a model that only saw the path in the message still typed the whole file into its program.
  const attached = () => { const at = files().map(f => f.at); return at.length ? ` The user's ${at.length > 1 ? 'files are' : 'file is'} there: ${at.join(', ')}. Open ${at.length > 1 ? 'them' : 'it'} from there, do not type the contents again. A value that is missing stays missing: say so, never fill in a guess.` : ''; };
  return Object.create(ws, { attached: { value: attached }, ...(ws.readBytes ? { readBytes: { value: async p => { await place(); return ws.readBytes(p); } } } : {}), execute: { value: async (name, args, signal, onProgress) => { await place(signal); const r = await ws.execute(name, args, signal, onProgress); return where && r && r.files && name.startsWith('run_') ? finished(r, files(), where) : r; } } });
}
// The workbooks a program just saved: their formulas' results and the look of new cells (lib/sheetfix.js).
function finished(result, files, where) {
  let origins = null; const notes = [];
  for (const f of result.files.filter(x => /\.xls[xm]$/i.test(x)).slice(0, 4)) try {
    origins = origins || files.filter(x => /\.xls[xm]$/i.test(x.name)).map(x => { try { return fs.readFileSync(bin(x.orig)); } catch { return null; } }).filter(Boolean);
    const at = where(f), done = require('./sheetfix').finish(fs.readFileSync(at), origins); if (!done) continue;
    if (done.buffer) fs.writeFileSync(at, done.buffer);
    if (done.note) notes.push(`${f}: ${done.note}`);
  } catch (e) { console.log(`[sheet] ${e.message}`); }                    // the file stays as the program wrote it
  return notes.length ? { ...result, text: `${result.text}\n${notes.join('\n')}` } : result;
}
// The files with a place in these messages, each place once.
function filesIn(messages) {
  const out = new Map();
  for (const m of messages) for (const f of m.role === 'user' && m.data ? [...(m.data.files || []), ...(m.data.images || [])] : []) if (f.at && f.orig) out.set(`${f.folder}/${f.at}`, f);
  return [...out.values()];
}
// Kept files no message names any more; only ones older than minAgeMs (a file is kept before its message is sent).
function sweep(refs, minAgeMs = 60 * 60 * 1000) {
  let removed = 0, names = []; try { names = fs.readdirSync(DIR); } catch { return removed; }
  for (const n of names) {
    const m = /^([0-9a-f]{12})\.bin(\.part)?$/.exec(n); if (!m || refs.has(m[1])) continue;
    try { const f = path.join(DIR, n); if (Date.now() - fs.statSync(f).mtimeMs >= minAgeMs) { fs.rmSync(f); removed++; } } catch { /* next time */ }
  }
  return removed;
}
module.exports = { configure, keep, stamp, stampPictures, into, filesIn, sweep, bin, clean };
