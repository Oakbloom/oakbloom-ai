// Oakbloom Core - the folder a project has in the user's Oakbloom folder (2.195): Projects/<its name>. What is made in the project's
// chats goes there, in ordinary chats and in "This computer" alike; a chat outside a project uses Workspace.
//  - The name is chosen once, so a project that is renamed keeps its folder. A folder of that name that is there already is used,
//    unless it is another project's. The folder is made when something is to be put in it.
//  - A chat stays where its files are: one that made files in Workspace, or in another project, goes on there when it is moved.
//  - The workspace tools ask here() which folder the answer works in: two answers never see each other's.
//  - A file in a project is written down as "../Projects/<folder>/a.html" (seen from Workspace), so it is found whatever becomes of
//    the chat. The model sees "a.html", as in any other chat.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const safefile = require('./safefile');

const clean = name => { const t = String(name || '').replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[ ._-]+|[ .]+$/g, '').slice(0, 60).replace(/[ .]+$/, ''); return !t || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(t) ? `Project ${t}`.trim() : t; };

const now = new AsyncLocalStorage(), MARK = '../Projects/';
const here = () => now.getStore() || null;
const inside = (folder, fn) => now.run(folder || null, fn);
const mark = (folder, rel) => `${MARK}${folder}/${rel}`;
// { folder, rel } of a name written down like that, else null.
function split(name) { const m = /^\.\.\/Projects\/([^/\\]+)\/(.+)$/s.exec(String(name || '').replace(/\\/g, '/')); return m && m[1] !== '.' && m[1] !== '..' ? { folder: m[1], rel: m[2] } : null; }
// A tool's result as it is written down in the chat.
function marked(r) {
  const f = here(), one = n => (typeof n === 'string' && n && !path.isAbsolute(n) ? mark(f, n) : n);
  if (f && r && r.file) r.file = one(r.file);
  if (f && r && r.files) r.files = r.files.map(one);
  return r;
}

// file: where the names are kept; home(): the Oakbloom folder.
function make({ file, home }) {
  const root = () => path.join(home(), 'Projects'), list = () => safefile.readJson(file, {}) || {};
  const save = all => safefile.write(file, JSON.stringify(all, null, 1));
  function of(id, name) {
    const all = list();
    if (!all[id]) {
      const taken = new Set(Object.values(all).map(n => n.toLowerCase())), base = clean(name); let n = base;
      for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base} (${i})`;
      all[id] = n; save(all);
    }
    return all[id];
  }
  const full = folder => path.join(root(), folder);
  return {
    root, of, full,
    name: id => list()[id] || null,
    // The folder when it is there already, else null.
    there(id) { const n = list()[id]; return n && fs.existsSync(full(n)) ? full(n) : null; },
    forget(id) { const all = list(); if (all[id]) { delete all[id]; save(all); } },
    // The folder a chat works in: where it made or changed its last file, else its project's; null is Workspace.
    ofChat(rows, project, workspace) {
      const under = (f, dir) => { const r = path.relative(path.resolve(dir), path.resolve(f)); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep) : null; };
      for (let i = rows.length - 1; i >= 0; i--) {
        const d = rows[i].role === 'tool' && rows[i].data;
        for (const f of d && d.ok && !d.notWritten && /^(write_file|edit_file|create_document|run_\w+)$/.test(d.name) ? [d.file, ...(d.files || [])] : []) {
          if (typeof f !== 'string' || !f) continue;
          const s = split(f); if (s) return s.folder;
          if (!path.isAbsolute(f)) return null;
          const p = under(f, root()); if (p && p.length > 1) return p[0];
          if (under(f, workspace)) return null;
        }
      }
      return project ? of(project.id, project.name) : null;
    },
  };
}
// 2.204: a model that was told where its files are saved gives that whole path as a relative one, and the file landed in
// Workspace/Documents/Oakbloom/Workspace. root: the folder it works in; the part of rel that is root itself is left out.
function ownPath(rel, root) {
  if (!root || !rel) return rel;
  const parts = String(root).split(/[\\/]/).filter(Boolean), r = rel.replace(/\\/g, '/').replace(/^~\//, '').replace(/^\//, '');
  for (let k = parts.length; k >= 2; k--) { const tail = parts.slice(-k).join('/') + '/'; if (r.length > tail.length && r.toLowerCase().startsWith(tail.toLowerCase())) return r.slice(tail.length); }
  return rel;
}
module.exports = { ownPath, make, clean, here, inside, mark, split, marked };
