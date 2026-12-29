// Oakbloom Core - the user's files that were made in chats (2.184): which ones go to the trash when the user deletes the
// chats, or their project, and asks for that. Only files that are surely Oakbloom's own work are named. All of this must hold:
//  - a chat's own step says that it made the file (a picture; a file in Workspace; a part), and the file was not there before;
//  - nobody changed it since: a picture is still the same as the chat's own copy, any other file was last written during that step;
//  - no other chat uses it.
//  - 2.203: a file the user attached has a copy of Oakbloom's in "attached": it goes when it is still as it was attached.
//  - 2.194: made in "This computer", it counts when it lies in the Oakbloom folder's Workspace or Projects and was new then.
//  - 2.195: a file in a project's folder is used by another chat when that chat names it in full, or is in that project too:
//    every project may have an index.html of its own.
// Anything else stays: files the user attached or put there, and what "This computer" made elsewhere.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dirs = require('./projectdirs');

const WRITES = new Set(['write_file', 'create_document']);          // refused on a file from outside the chat (lib/agent.js)
const WS_TOOLS = new Set([...WRITES, 'edit_file', 'read_file', 'list_files', 'run_python', 'run_javascript', 'run_command', 'look_at_page']);
const MEDIA = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:png|jpg|webp|gif|mp4|wav|mp3)/g;
const time = at => Date.parse(String(at).replace(' ', 'T') + 'Z');     // SQLite's datetime('now'): UTC, whole seconds
const norm = p => String(p || '').trim().replace(/\\/g, '/').replace(/^~\/Workspace\/|^\/?workspace\//i, '').replace(/^(\.\/)+/, '');
const slashes = s => s.replace(/\\+/g, '/');                              // Windows writes game\index.html (twice the \ in JSON), our names have /
const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out); return out; };

// A plain file that really lies in the folder (no link, and no link on the way there), else null.
function fileIn(root, full) {
  try {
    const st = fs.lstatSync(full), real = fs.realpathSync(full), base = fs.realpathSync(root);
    return st.isFile() && real.startsWith(base + path.sep) && path.relative(base, real) === path.relative(path.resolve(root), path.resolve(full)) ? st : null;
  } catch { return null; }
}
const sameBytes = (a, b) => { try { return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };

// chats: each chat's messages, earlier versions too, oldest first. others(): the messages of all other chats, { role, content, data }
// with data as text, and folder: its project's folder's name. made: lib/made.js; copyOf(id): the chat's own copy of a picture, video or sound file.
// Returns full paths.
function filesOf({ chats, others, workspace, projects = null, parts, made, copyOf, original = null }) {
  const found = new Map();                       // full path -> what another chat would call it
  const attached = new Set();                    // the user's own 3D files
  const during = (ms, spans) => spans.some(([a, b]) => ms >= a && ms <= b);
  for (const rows of chats) {
    const steps = new Map();                     // full path -> { root, name, spans, own }: the steps that wrote it
    const note = (root, full, name, span, own) => { const s = steps.get(full) || { root, name, spans: [], own }; s.spans.push(span); steps.set(full, s); };
    const seen = new Set();                      // names in Workspace this chat has touched
    let before = 0, asked = 0;
    for (const r of rows) {
      const d = r.data || {}, at = time(r.at), span = [(before || at) - 20, at + 1500];   // the message before this one was written when the step began; the system's time on a file can lag some milliseconds behind the clock
      if (r.role === 'user') { asked = at; for (const m of (String(r.content) + strings(d).join('\n')).matchAll(/3D\/CAD file from the user, saved by Oakbloom at: ([^\]\n]+)\]/g)) attached.add(path.resolve(m[1])); }
      if (r.role === 'user' && original) for (const f of [...(d.files || []), ...(Array.isArray(d.images) ? d.images : [])]) if (f.at && f.orig) {
        const root = f.folder ? projects && path.resolve(projects, f.folder) : path.resolve(workspace), full = root && path.resolve(root, f.at);
        if (full && fileIn(root, full) && sameBytes(full, original(f.orig))) found.set(full, `${f.folder ? f.folder + '/' : ''}attached/${path.basename(full)}`);
      }
      for (const id of new Set((JSON.stringify(d.images || '')).match(MEDIA) || [])) {
        const p = made.pathOf(id), copy = p && copyOf(id);
        if (p && copy && sameBytes(p, copy.path) && fs.lstatSync(p).isFile()) found.set(p, id.split('.')[0]);
      }
      if (r.role === 'tool' && WS_TOOLS.has(d.name)) {
        const named = norm(d.args && (d.args.path || d.args.file));
        for (const f of [d.file, ...(d.files || [])]) {
          if (typeof f !== 'string' || !f || /^~/.test(f)) continue;
          if (path.isAbsolute(f)) {                 // made in "This computer", where a file that was there before can be written over: only a new one
            const full = path.resolve(f), root = [workspace, projects].find(r => r && full.startsWith(path.resolve(r) + path.sep));
            if (root && d.ok && !d.notWritten) note(root, full, path.relative(path.resolve(root), full).replace(/\\/g, '/'), span, false);
            continue;
          }
          if (/^[a-z]:/i.test(f)) continue;
          const its = projects && dirs.split(f), name = its ? its.rel : norm(f);
          note(its ? projects : workspace, its ? path.resolve(projects, its.folder, name) : path.resolve(workspace, name), its ? `${its.folder}/${name}` : name, span, WRITES.has(d.name) && !!d.ok && !d.notWritten && !seen.has(its ? its.rel : name));
          seen.add(its ? its.rel : name);
        }
        if (named && !d.notWritten) seen.add(named);
      } else if (r.role === 'tool' && d.ok) {     // a program (CadQuery…) that was told to save a part
        for (const s of strings(d.args)) if (path.isAbsolute(s) && s.length < 1000) note(parts, path.resolve(s), path.basename(s), span, false);
      }
      if (r.role === 'assistant') for (const f of d.partFiles || []) note(parts, path.join(parts, path.basename(String(f))), path.basename(String(f)), [asked || span[0], span[1]], false);
      before = at;
    }
    for (const [full, s] of steps) {
      const st = fileIn(s.root, full);
      if (st && during(st.mtimeMs, s.spans) && (s.own || during(st.birthtimeMs, s.spans))) found.set(full, s.name);
    }
  }
  for (const f of attached) found.delete(f);
  if (found.size) for (const r of others()) {
    const raw = slashes(`${r.role === 'user' ? r.content : ''} ${r.data || ''}`).toLowerCase();
    let text = null;
    for (const [full, name] of found) {
      const inProject = projects && full.startsWith(path.resolve(projects) + path.sep), at = name.indexOf('/');
      const want = (inProject && r.folder === name.slice(0, at) ? name.slice(at + 1) : name).toLowerCase();
      if (!raw.includes(want)) continue;
      if (text === null) { let d = null; try { d = JSON.parse(r.data); } catch { /* none */ } text = slashes(`${r.role === 'user' ? r.content : ''}\n${strings(d).join('\n')}`).toLowerCase(); }
      for (let i = text.indexOf(want); i >= 0; i = text.indexOf(want, i + 1)) {
        if (/[\p{L}\p{N}_-]/u.test(text[i - 1] || ' ') || /[\p{L}\p{N}_-]/u.test(text[i + want.length] || ' ')) continue;   // part of a longer name
        found.delete(full); break;
      }
    }
  }
  return [...found.keys()].sort();
}

// Folders in Workspace that are empty now that their files are gone.
function tidyFolders(files, workspace) {
  const root = path.resolve(workspace);
  for (const f of files) for (let d = path.dirname(f); d.startsWith(root + path.sep); d = path.dirname(d)) { try { fs.rmdirSync(d); } catch { break; } }
}

module.exports = { filesOf, tidyFolders };
