// Oakbloom Core - searching a folder on the computer ("This computer", 2.178): file names, and the text of text files, with
// the line each match is on. Only looks, so it never asks; files that may hold secrets (mayRead) are left out, and said so.
'use strict';
const fsp = require('node:fs/promises');
const path = require('node:path');

const SKIP = /^(node_modules|__pycache__|venv|\$RECYCLE\.BIN|System Volume Information|AppData)$|^\.(?!github$|vscode$|gitignore$|editorconfig$)/i;
const MAX_FILE = 2 * 1024 * 1024, MAX_FILES = 30000, MAX_MS = 15000, MAX_LINES = 80, PER_FILE = 5;

async function searchFiles({ query, folder, mayRead, signal }) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, text: 'Error: give the words to search for.', summary: 'no search words', sources: [] };
  let st; try { st = await fsp.stat(folder); } catch { return { ok: false, text: `There is no folder ${folder}.`, summary: 'not found', sources: [] }; }
  // Models ask for "TODO", for "function name(" and for "*.js": the text as it stands, all of the words, or a pattern of a name.
  const low = q.toLowerCase(), words = low.split(/\s+/), glob = /^[^\s\\/]*[*?][^\s\\/]*$/.test(q) ? new RegExp(`^${q.replace(/[.+^${}()|[\]]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i') : null;
  const names = [], hits = [], began = Date.now(); let files = 0, found = 0, left = 0, cut = false;
  const inText = async (f, shown) => {
    let t; try { if ((await fsp.stat(f)).size > MAX_FILE) return; t = await fsp.readFile(f); } catch { return; }
    if (t.subarray(0, 8000).includes(0)) return;
    t = t.toString('utf8'); const l = t.toLowerCase();
    if (!words.every(w => l.includes(w))) return;
    const whole = l.includes(low), rows = t.split('\n'); let n = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].toLowerCase();
      if (whole ? !r.includes(low) : !words.some(w => r.includes(w))) continue;
      if (++n <= PER_FILE && hits.length < MAX_LINES) hits.push(`${shown}:${i + 1}: ${rows[i].trim().slice(0, 200)}`);
    }
    if (n) found++;
    if (n > PER_FILE && hits.length < MAX_LINES) hits.push(`${shown}: ${n - PER_FILE} more lines`);
  };
  const walk = async (dir, shown, depth) => {
    if (depth > 20 || cut) return;
    let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => a.isDirectory() - b.isDirectory() || a.name.localeCompare(b.name));
    for (const e of ents) {
      if (cut || (signal && signal.aborted)) return;
      if (files >= MAX_FILES || Date.now() - began > MAX_MS) { cut = true; return; }
      if (SKIP.test(e.name)) { if (e.isFile()) left++; continue; }
      const f = path.join(dir, e.name), s = shown ? `${shown}/${e.name}` : e.name;
      if (e.isDirectory()) { const l = e.name.toLowerCase(); if (glob ? glob.test(e.name) : words.every(w => l.includes(w))) names.push(`${s}/`); await walk(f, s, depth + 1); continue; }   // 2.204: a folder of that name
      if (!e.isFile()) continue;                                  // links are not followed
      files++;
      const n = e.name.toLowerCase();
      if (glob ? glob.test(e.name) : words.every(w => n.includes(w))) names.push(s);
      if (glob) continue;
      if (!mayRead(f)) { left++; continue; }
      await inText(f, s);
    }
  };
  if (st.isDirectory()) await walk(folder, '', 0); else if (mayRead(folder)) { files = 1; await inText(folder, path.basename(folder)); } else left = 1;
  const out = [];                                                 // 2.203: a few finds with their whole path, ready for read_file
  if (names.length) out.push(`File names:\n${names.slice(0, 60).map(n => (names.length <= 5 ? path.join(folder, n) : n)).join('\n')}${names.length > 60 ? `\n(${names.length - 60} more)` : ''}`);
  if (hits.length) out.push(`In the text (file:line):\n${hits.join('\n')}`);
  return { ok: true, sources: [], summary: `${names.length + found} ${names.length + found === 1 ? 'match' : 'matches'} in ${files.toLocaleString('en-GB')} files`,
    text: `${folder}\n${out.join('\n\n') || 'Nothing found.'}${hits.length >= MAX_LINES ? '\n(More lines match. Search for something more exact, or in a folder inside this one.)' : ''}` +
      (cut ? `\n(Stopped after ${files} files. Give a folder inside this one.)` : '') + (left ? `\n(${left} hidden or private files were left out.)` : '') };
}

module.exports = { searchFiles };
