// Oakbloom Core - the Library (2.210): everything made in the chats in one list, newest first. Nothing is written down for it: the chats say what
// was made, and what is not there any more is left out. The newest chat that touched a file is the one it leads back to.
'use strict';
const path = require('node:path');
const pages = require('./pages');

const KINDS = [['page', /\.html?$/i], ['picture', /\.(svg|png|jpe?g|gif|webp|bmp|avif)$/i], ['sound', /\.(mp3|wav|ogg|flac|m4a|mp4|webm|mkv|mov|avi)$/i], ['part', /\.(step|stp|stl|sc|3mf|obj|dxf|iges|igs|gcode)$/i],
  ['document', /\.(docx|xlsx|pptx|pdf|odt|ods|odp|rtf|epub|md|txt|csv|tsv|ics)$/i]];
const kindOf = f => (KINDS.find(([, re]) => re.test(f)) || ['other'])[0];
const list = t => { try { const v = JSON.parse(t); return Array.isArray(v) ? v : []; } catch { return []; } };
const time = at => Date.parse(String(at).replace(' ', 'T') + 'Z');
const MADE = /^(make_picture|edit_picture|make_video|make_speech|make_music)$/, WRITES = /^(write_file|edit_file|create_document|run_\w+)$/;
const bare = f => f.replace(/^\.\.\/Projects\/[^/]+\//, '');   // as a chat in that project names it
const first = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 120);

// The part files that a step in a connected program exported or saved, by its own words ({ id: 'file.export_step', params: { path } }, also in a batch).
function exported(name, args) {
  const out = new Set(), OUT = /export|save/i;
  const files = v => { if (typeof v === 'string') { if (kindOf(v.trim()) === 'part') out.add(v.trim().split(/[\\/]/).pop()); } else if (v && typeof v === 'object') Object.values(v).forEach(files); };
  const walk = v => { if (!v || typeof v !== 'object') return; if (!Array.isArray(v) && [v.id, v.command, v.action, v.tool].some(x => typeof x === 'string' && OUT.test(x))) files(v); else Object.values(v).forEach(walk); };
  let a = null; try { a = JSON.parse(args); } catch { /* none kept */ }
  if (OUT.test(String(name).split('__').pop())) files(a); else walk(a);
  return out;
}

// rows: store.makers(). there(file): { title, mtime } of a file that is there (title: a page's own), else null. part(name): is this part there?
// image(id): is the picture there? folderOf(project): its folder's name.
function make(rows, { there, part, image, folderOf = () => null }) {
  const found = new Map(), shots = new Map();
  const add = (key, item) => { found.delete(key); found.set(key, item); };   // the newest stands last
  for (const r of rows) {
    const from = { chat: r.chat, chatTitle: r.title, at: time(r.at) };
    if (r.role === 'assistant') {
      for (const p of list(r.partFiles)) if (typeof p === 'string' && kindOf(p) === 'part') add(`part:${path.basename(p)}`, { kind: 'part', part: path.basename(p), name: path.basename(p), ...from });
      for (const m of String(r.content).matchAll(/^[ \t]*```html[^\n]*\n([\s\S]*?)^[ \t]*```/gim)) if (m[1].length > 80 && /<(html|body|canvas|script|div|svg|style)[\s>]/i.test(m[1])) {
        const page = pages.answerPage(r.chat, m[1]), title = /<title/i.test(m[1]) ? pages.nameOf(pages.nameOf(page)) : '';
        add(page, { kind: 'page', html: m[1], page, name: title || first(r.title), inAnswer: true, ...from });
      }
      continue;
    }
    if (r.name === 'look_at_page') {                       // what it looked like when the model checked it: its picture here
      const id = (list(r.images)[0] || {}).id, name = String(r.looked || '').replace(/\\/g, '/').replace(/^(\.?\/)+/, '');
      if (id && name) shots.set(`${r.chat} ${name}`, { id, at: from.at });
      continue;
    }
    if (!r.ok || r.notWritten) continue;
    if (/__/.test(r.name || '')) {                           // 2.215: a part that a CAD program wrote for the model
      for (const f of exported(r.name, r.args)) add(`part:${f}`, { kind: 'part', part: f, name: f, ...from });
      continue;
    }
    if (MADE.test(r.name)) {
      for (const i of list(r.images)) if (i && i.id) add(`image:${i.id}`, { kind: /\.(mp4|wav|mp3)$/.test(i.id) ? 'sound' : 'picture', image: i.id, name: first(r.asked) || 'Picture', ...from });
      continue;
    }
    if (!WRITES.test(r.name)) continue;
    for (const f of new Set([r.file, ...list(r.files)])) if (typeof f === 'string' && f) {
      const file = f.replace(/\\/g, '/');
      // Changed since it was looked at (the page, or a script or style beside it): that is not what it looks like any more.
      const beside = /\.(css|m?js|json)$/i.test(file) && path.posix.dirname(bare(file));
      for (const k of [...shots.keys()]) if (k === `${r.chat} ${file}` || k === `${r.chat} ${bare(file)}` || (beside && k.startsWith(`${r.chat} `) && path.posix.dirname(k.slice(r.chat.length + 1)) === beside)) shots.delete(k);
      add(`file:${file}`, { kind: kindOf(file), file, name: file.split('/').pop(), ...from });
    }
  }
  const out = [], dirs = new Set([...found.values()].filter(i => i.file && i.kind === 'page').map(i => path.posix.dirname(i.file)));
  for (const i of [...found.values()].reverse()) {
    if (i.file) {
      if (/\.(css|m?js|json)$/i.test(i.file) && dirs.has(path.posix.dirname(i.file))) continue;    // what a page is made of
      const t = there(i.file); if (!t) continue;
      if (t.title) i.name = t.title;
      const shot = shots.get(`${i.chat} ${i.file}`) || shots.get(`${i.chat} ${bare(i.file)}`);
      // Nor when the file is newer: an earlier version was put back, or it was changed by hand.
      if (shot && i.kind === 'page' && !(t.mtime > shot.at + 2000) && image(shot.id)) i.shot = shot.id;
    } else if (i.part ? !part(i.part) : i.image ? !image(i.image) : false) continue;
    out.push(i);
  }
  return out;
}
module.exports = { make, kindOf, exported };
