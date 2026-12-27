// Oakbloom Core - programs the user names that are not on the computer (2.182). "Use Blender for this": a chat with the
// sealed workspace cannot reach any program, and the model used to go on some other way without a word. Now Oakbloom looks
// the program up in the system's own package list (dnf or Flathub on Linux, winget on Windows), and the chat shows a card:
// install it, and go on with the job in "This computer". Nothing is installed by this file; it only looks.
//   - Only for a program the user wrote the name of, so a word the model came up with never leads to a card.
//   - The lists are read on the computer itself; the system's own tool fetches them, as it does for its updates.
'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const platform = require('./platform');

const SAFE = /^[A-Za-z0-9][A-Za-z0-9+._-]{1,100}$/, KEEP_MS = 60 * 60e3;
// Names that are not a program to install for the user: what the workspace has itself, and everyday words that are also packages.
const NOT = new Set('python python3 node nodejs npm pip git bash curl wget make find file test time which the and for with use word page game text data html pdf csv json'.split(' '));
const ALSO = { obs: 'obsstudio', bpy: 'blender', vscode: 'visualstudiocode' };      // short names, and a program's own Python module
const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const wordsOf = s => String(s || '').match(/[\p{L}\p{N}][\p{L}\p{N}+._-]*/gu) || [];
// One to three words together, as one name: "VS Code", "Libre Office".
function names(text) {
  const w = wordsOf(text), out = new Map();
  for (let n = 3; n >= 1; n--) for (let i = 0; i + n <= w.length; i++) { const t = w.slice(i, i + n).join(' '); if (!out.has(norm(t))) out.set(norm(t), t); }
  return out;
}
const run = (cmd, args, ms) => new Promise(resolve => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C.UTF-8' } },
  (e, out) => resolve({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out || '') })));
const onPath = name => String(process.env.PATH || '').split(path.delimiter).some(d => d && (platform.WIN ? ['.exe', '.cmd', '.bat'] : ['']).some(x => fs.existsSync(path.join(d, name + x))));

// winget's table: the columns begin where the words of its first line begin (which are in the computer's language).
function wingetRows(out) {
  const lines = String(out).split(/\r?\n/).map(l => l.replace(/^[^]*\r/, '')), at = lines.findIndex(l => /^-{10,}\s*$/.test(l));
  if (at < 1) return [];
  const cols = [...lines[at - 1].matchAll(/\S+/g)].map(m => m.index);
  return lines.slice(at + 1).map(l => ({ name: l.slice(0, cols[1]).trim(), id: l.slice(cols[1], cols[2]).trim(), version: l.slice(cols[2], cols[3]).trim() })).filter(r => SAFE.test(r.id));
}
// Small packages mostly bring others along, so their own size would say nothing.
const mb = n => (n > 20 * 1048576 ? `${Math.round(n / 1048576)} MB, plus what it needs` : '');

async function linux(wants, exec) {
  const args = [...wants.values()].map(t => t.toLowerCase().split(' ')).flatMap(w => [w.join('-'), w.join('')]).filter(x => SAFE.test(x));
  if (!args.length) return null;
  const ask = c => exec('dnf', ['-q', ...c, 'repoquery', '--latest-limit=1', '--qf', '%{name}|%{downloadsize}|%{summary}\n', ...new Set(args)], c.length ? 15000 : 60000);
  const pick = out => out.split('\n').map(l => l.split('|')).find(p => p.length > 2 && args.includes(p[0]));
  const hit = pick((await ask(['-C'])).out) || pick((await ask([])).out);      // first the list that is already here
  if (hit) return { what: hit.slice(2).join('|').trim(), source: "your system's own packages", size: mb(Number(hit[1])), command: `sudo dnf install -y ${hit[0]}`, start: hit[0],
    installed: (await exec('rpm', ['-q', hit[0]], 15000)).code === 0 };
  for (const [key, t] of wants) {
    const r = await exec('flatpak', ['search', '--columns=name,application,description,remotes', t], 45000);
    const p = r.out.split('\n').map(l => l.split('\t')).find(c => c.length > 3 && norm(c[0]) === key && SAFE.test(c[1]) && SAFE.test(c[3].split(',')[0]));
    if (p) return { what: p[2].trim(), source: p[3].split(',')[0] === 'flathub' ? 'Flathub' : p[3].split(',')[0], size: '', command: `flatpak install -y ${p[3].split(',')[0]} ${p[1]}`, start: `flatpak run ${p[1]}`,
      installed: (await exec('flatpak', ['info', p[1]], 15000)).code === 0 };
  }
  return null;
}
async function windows(wants, exec) {
  const common = ['--source', 'winget', '--accept-source-agreements', '--disable-interactivity'];
  for (const [key, t] of wants) {
    const rows = wingetRows((await exec('winget.exe', ['search', '--query', t, ...common], 60000)).out).sort((a, b) => a.id.length - b.id.length);   // the program itself before its older lines
    const p = rows.find(r => norm(r.name) === key) || rows.find(r => norm(r.id.split('.').slice(1).join('')) === key) || rows.find(r => r.id.split('.').length === 2 && norm(r.id) === key);
    if (p) return { what: `${p.name}, version ${p.version}`, source: "winget, Windows' own package list", size: '', command: `winget install --id ${p.id} -e --source winget --silent --accept-package-agreements --accept-source-agreements`, start: '',
      installed: (await exec('winget.exe', ['list', '--id', p.id, '-e', ...common], 60000)).code === 0 };
  }
  return null;
}

function make({ win = platform.WIN, exec = run, has = onPath, log = () => {} } = {}) {
  const known = new Map();
  // names: Map of plain name -> as it was written. { name, what, source, size, command, start, installed } or null.
  async function look(wants) {
    wants = new Map([...wants].slice(0, 4)); if (!wants.size) return null;
    const key = [...wants.keys()].join(' '), old = known.get(key);
    if (old && Date.now() - old.at < KEEP_MS && !(old.r && !old.r.installed)) return old.r;      // one that was missing may be there by now
    let r = null; try { r = await (win ? windows : linux)(wants, exec); } catch (e) { log(`[programs] ${e.message}`); }
    if (r) { const t = [...wants].find(([k]) => norm(r.command).includes(k)) || [...wants][0], n = t[1]; r.name = n === n.toLowerCase() ? n[0].toUpperCase() + n.slice(1) : n; }
    known.set(key, { at: Date.now(), r });
    return r;
  }
  const also = (k, t) => (ALSO[k] ? [ALSO[k], { obsstudio: 'OBS Studio', blender: 'Blender', visualstudiocode: 'Visual Studio Code' }[ALSO[k]]] : [k, t]);
  // The programs in `text` that the user named in `said`.
  function named(text, said) {
    const theirs = names(said), out = new Map();
    for (const k of names(text).keys()) { const [a, t] = also(k, theirs.get(k)); if ((theirs.has(k) || theirs.has(a)) && k.length > 2 && !NOT.has(k)) out.set(a, theirs.get(a) || t); }
    return out;
  }
  // The programs a failed step tried to start.
  function missing(a = {}, out = '') {
    const cmd = String(a.command || a.code || ''), found = [];
    const add = re => { for (const m of String(out).matchAll(re)) found.push(m[1]); };
    add(/(?:^|[:\s])([\w.+-]+): (?:command )?not found\b/gm); add(/No such file or directory: '([\w.+-]+)'/g); add(/\bspawn ([\w.+-]+) ENOENT/g); add(/No module named '?([\w]+)/g);
    if (/CommandNotFoundException/.test(out)) add(/^([\w.+-]+) : /gm);
    const w = /^\s*(?:which|command -v|where(?:\.exe)?|type|Get-Command)\s+([\w.+-]+)\s*$/i.exec(cmd); if (w) found.push(w[1]);
    for (const m of cmd.matchAll(/(?:subprocess\.\w+|os\.system|exec\w*|spawn\w*)\(\s*f?\[?\s*['"`]([\w.+-]+)/g)) found.push(m[1]);
    return [...new Set(found.map(x => x.replace(/\.exe$/i, '')))].filter(x => x.length > 1);
  }

  // A chat with the sealed workspace. offers: the names already offered in it; said: all the user wrote; last: their last message.
  async function offer(text, { said = '', last = '', offered = [] } = {}) {
    let wants = named(text, said); const now = named(text, last);
    wants = new Map([...wants].filter(([k]) => now.has(k) || !offered.includes(k)));        // said no before: only when they name it again
    if (!wants.size || /\b(mcp|connector|koppling)/i.test(last)) return null;
    const p = await look(wants); if (!p) return null;
    return { ok: true, sources: [], summary: p.installed ? 'on this computer' : 'not installed', install: { ...p, keys: [...wants.keys()] },
      text: p.installed ? `${p.name} is on the user's computer, but this chat's workspace cannot reach it. A card with a button now offers the user to go on in "This computer", where you can use it.`
        : `${p.name} is not installed on the user's computer. A card with a button now offers the user to install it and go on with the job there.` };
  }
  // A chat that works on the computer itself: the failed step tells the model how the program is installed.
  async function hint(a, out) {
    const lost = missing(a, out).filter(n => SAFE.test(n) && !NOT.has(n.toLowerCase()) && !has(n)).slice(0, 2); if (!lost.length) return '';
    const p = await look(new Map(lost.map(n => also(norm(n), n)))); if (!p) return '';
    return p.installed ? (p.start && p.start.includes(' ') ? `\n[Oakbloom: ${p.name} is installed. Start it with: ${p.start}]` : '')
      : `\n[Oakbloom: ${p.name} is not installed. If the job needs it, install it with: ${p.command}\nThe user is asked before it runs. Do not do the job another way without telling them.]`;
  }
  return { look, named, missing, offer, hint };
}

module.exports = { make, wingetRows, names, norm };
