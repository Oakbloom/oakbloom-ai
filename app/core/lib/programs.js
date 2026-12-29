// Oakbloom Core - programs the user names that are not on the computer (2.182). "Use Blender for this": a chat with the
// sealed workspace cannot reach any program, and the model used to go on some other way without a word. Now Oakbloom looks
// the program up in the system's own package list (dnf or Flathub on Linux, winget on Windows), and the chat shows a card:
// install it, and go on with the job in "This computer". Nothing is installed by this file; it only looks.
//   - 2.194: "make a logo in Blender" gets the card before the model does a step (early; the sentence is read by lib/appnames.js).
//   - 2.198: "make a box in SolidCraft" with no SolidCraft here: Oakbloom's own CAD program is offered instead (cad). "Help me install X":
//     the install card, or for a program no list has, a card that goes on in "This computer", where the model can look up how.
//   - Only for a program the user wrote the name of, so a word the model came up with never leads to a card.
//   - The lists are read on the computer itself; the system's own tool fetches them, as it does for its updates.
'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const platform = require('./platform');
const { goesWithout } = require('./offertext');
const { norm, wordsOf, NOT, generic, menu, menuDirs, askedFor, CAD, cadWish, stepWish, installWish, asks } = require('./appnames');

const SAFE = /^[A-Za-z0-9][A-Za-z0-9+._-]{1,100}$/, KEEP_MS = 60 * 60e3;
const ALSO = { obs: 'obsstudio', bpy: 'blender', vscode: 'visualstudiocode' };      // short names, and a program's own Python module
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

async function linux(wants, exec, quick) {
  const args = [...wants.values()].map(t => t.toLowerCase().split(' ')).flatMap(w => [w.join('-'), w.join('')]).filter(x => SAFE.test(x));
  if (!args.length) return null;
  const ask = c => exec('dnf', ['-q', ...c, 'repoquery', '--latest-limit=1', '--qf', '%{name}|%{downloadsize}|%{summary}\n', ...new Set(args)], c.length ? 15000 : 60000);
  const pick = out => out.split('\n').map(l => l.split('|')).find(p => p.length > 2 && args.includes(p[0]));
  const hit = pick((await ask(['-C'])).out) || (!quick && pick((await ask([])).out));      // first the list that is already here
  if (hit) return { what: hit.slice(2).join('|').trim(), source: "your system's own packages", size: mb(Number(hit[1])), command: `sudo dnf install -y ${hit[0]}`, start: hit[0],
    installed: (await exec('rpm', ['-q', hit[0]], 15000)).code === 0 };
  for (const [key, t] of wants) {
    const r = await exec('flatpak', ['search', '--columns=name,application,description,remotes', t], quick ? 8000 : 45000);
    const p = r.out.split('\n').map(l => l.split('\t')).find(c => c.length > 3 && norm(c[0]) === key && SAFE.test(c[1]) && SAFE.test(c[3].split(',')[0]));
    if (p) return { what: p[2].trim(), source: p[3].split(',')[0] === 'flathub' ? 'Flathub' : p[3].split(',')[0], size: '', command: `flatpak install -y ${p[3].split(',')[0]} ${p[1]}`, start: `flatpak run ${p[1]}`,
      installed: (await exec('flatpak', ['info', p[1]], 15000)).code === 0 };
  }
  return null;
}
async function windows(wants, exec, quick) {
  const common = ['--source', 'winget', '--accept-source-agreements', '--disable-interactivity'];
  for (const [key, t] of wants) {
    const rows = wingetRows((await exec('winget.exe', ['search', '--query', t, ...common], quick ? 12000 : 60000)).out).sort((a, b) => a.id.length - b.id.length);   // the program itself before its older lines
    const p = rows.find(r => norm(r.name) === key) || rows.find(r => norm(r.id.split('.').slice(1).join('')) === key) || rows.find(r => r.id.split('.').length === 2 && norm(r.id) === key);
    if (p) return { what: `${p.name}, version ${p.version}`, source: "winget, Windows' own package list", size: '', command: `winget install --id ${p.id} -e --source winget --silent --accept-package-agreements --accept-source-agreements`, start: '',
      installed: (await exec('winget.exe', ['list', '--id', p.id, '-e', ...common], 60000)).code === 0 };
  }
  return null;
}

function make({ win = platform.WIN, exec = run, has = onPath, dirs = null, log = () => {} } = {}) {
  const known = new Map();
  let read = null, list = null;
  const apps = () => { if (!read || Date.now() - read.at > 60e3) read = { at: Date.now(), list: menu(dirs || menuDirs(win), win) }; return read.list; };
  // The first of these names that is in this computer's menu, as an offer; null: none.
  function onMenu(wants) {
    for (const [k, t] of wants) { const e = !generic(k) && apps().get(k); if (e) return { what: e.what, source: '', size: '', command: '', start: e.start, installed: true, name: e.name && e.name.length <= 30 ? e.name : t }; }
    return null;
  }
  // Fedora's packages with a menu entry of their own, once per start of Oakbloom (about 3 seconds, while the first answer is written).
  function fedoraApps() {
    if (win || !has('dnf')) return Promise.resolve(new Set());
    return list || (list = exec('dnf', ['-q', '-C', 'repoquery', '--latest-limit=1', '--whatprovides', 'application()', '--qf', '%{name}\n'], 15000).then(r => new Set(r.out.split('\n').map(l => l.trim()).filter(Boolean)), () => new Set()));
  }
  async function fedoraApp(wants) {
    if (!wants.size) return null;
    const all = await fedoraApps(), hit = [...wants].find(([, t]) => { const w = t.toLowerCase().split(' '); return all.has(w.join('-')) || all.has(w.join('')); });
    return hit ? look(new Map([hit])) : null;
  }
  // names: Map of plain name -> as it was written. { name, what, source, size, command, start, installed } or null.
  // quick: only the lists that are already on the computer, for a card before the first step (the full look may take a minute).
  async function look(wants, quick = false) {
    wants = new Map([...wants].slice(0, 4)); if (!wants.size) return null;
    const key = [...wants.keys()].join(' '), old = known.get(key);
    if (old && Date.now() - old.at < KEEP_MS && !(old.r && !old.r.installed)) return old.r;      // one that was missing may be there by now
    const here = onMenu(wants); if (here) return here;
    let r = null; try { r = await (win ? windows : linux)(wants, exec, quick); } catch (e) { log(`[programs] ${e.message}`); }
    if (r) { const t = [...wants].find(([k]) => norm(r.command).includes(k)) || [...wants][0], n = t[1]; r.name = n === n.toLowerCase() ? n[0].toUpperCase() + n.slice(1) : n; }
    if (r || !quick) known.set(key, { at: Date.now(), r });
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
    const p = await look(wants);
    if (p && p.installed && asks(last)) return { ok: true, sources: [], summary: 'on this computer', text: `${p.name} is on the user's computer. They ask how something is done in it: answer that yourself, from the web if it is on.` };   // 2.201: the card was all the answer they got
    return p && card(p, [...wants.keys()]);
  }
  function card(p, keys) {
    return { ok: true, sources: [], summary: p.installed ? 'on this computer' : 'not installed', install: { ...p, keys },
      text: p.installed ? `${p.name} is on the user's computer, but this chat's workspace cannot reach it. A card with a button now offers the user to go on in "This computer", where you can use it.`
        : `${p.name} is not installed on the user's computer. A card with a button now offers the user to install it and go on with the job there.` };
  }
  const wished = ({ last = '', connected = [] }) => { const own = connected.map(norm);
    return /\b(mcp|connector|koppling)/i.test(last) ? new Map() : new Map([...askedFor(last)].map(([k, t]) => also(k, t)).filter(([k]) => !own.some(c => c.includes(k)))); };
  // 2.194: before the model does a step. A program that is not on this computer is only offered here when it is written as a name:
  // Fedora has programs called Grass and Links, and "a cat in grass" is no wish for one.
  async function early(about = {}) {
    fedoraApps();
    const install = installWish(about.last); if (install.size) return installing(install, about);
    const wants = wished(about), p = onMenu(wants) || await fedoraApp(new Map([...wants].filter(([, t]) => /^\p{Lu}/u.test(t))));
    if (!p) return cad(about);
    return card(p, [...wants.keys()].filter(k => norm(p.name + ' ' + p.command + ' ' + p.start).includes(k)));
  }
  // 2.198: a part wanted in a CAD program that is not here. { cad: its name, '' when they asked for CadQuery itself }, or a card for a program
  // the system's lists do have (FreeCAD), or null. about.cadOpen: CadQuery can be added and was not
  // offered in this chat before, or it is there already (cadReady).
  // 2.202: "Go on without it" on the card of a CAD program that is on this computer: the part can still be made here, with CadQuery
  // (left alone, the model searched the web for minutes and made none).
  async function cad(about = {}, text = about.last) {
    if (goesWithout(text)) {
      const k = String(about.said || '').split('\n').reverse().map(cadWish).find(Boolean);
      return k && k !== 'cadquery' && (about.offered || []).includes(k) && (about.cadOpen || about.cadReady) ? { cad: CAD.get(k), without: true } : null;
    }
    const k = cadWish(text); if (!k && about.cadOpen && stepWish(text)) return { cad: '' }; if (!k || !wished({ ...about, last: text }).has(k)) return null;
    if (k === 'cadquery') return about.cadOpen ? { cad: '' } : null;
    // (2.203: one that has a command but no menu entry got no card at all)
    const p = has(k) ? { what: '', source: '', size: '', command: '', start: k, installed: true, name: CAD.get(k) } : await look(new Map([[k, CAD.get(k)]]), true);
    return p ? card(p, [k]) : about.cadOpen || about.cadReady ? { cad: CAD.get(k) } : null;
  }
  // 2.203: the CAD program that this text (a search, a tool's name) is about and that is not on this computer; '' when there is none or
  // the user asks for a connector. A tool that works in SolidCraft is of no use without SolidCraft.
  function cadMissing(text, { last = '' } = {}) {
    if (/\b(mcp|connector|koppling)/i.test(last)) return '';
    const k = [...names(text).keys()].find(x => CAD.has(x) && x !== 'cadquery') || [...CAD.keys()].find(x => x.length > 6 && x !== 'cadquery' && norm(text).includes(x));
    return k && !has(k) && !onMenu(new Map([[k, CAD.get(k)]])) ? CAD.get(k) : '';
  }
  async function installing(wants, { said = '', worked = false, cadOpen = false } = {}) {
    const [k, t] = [...wants][0]; if (k === 'cadquery') return cadOpen ? { cad: '' } : null;
    const here = onMenu(wants); if (here) return card({ ...here, already: true }, [k]);      // 2.201: said at once (the model did not know, and told how to install it)
    const p = await look(wants, true); if (p) return p.installed ? null : card({ ...p, only: true }, [k]);
    if (worked) return null;                                                        // may be meant for the workspace the chat works in
    const as = CAD.get(k) || names(said).get(k) || t, name = as === as.toLowerCase() ? as[0].toUpperCase() + as.slice(1) : as;
    return { ok: true, sources: [], summary: 'needs This computer', install: { name, what: '', source: '', size: '', command: '', start: '', installed: false, turnOn: true, keys: [k] },
      text: `Installing ${name} works in "This computer", which is off in this chat. A card with a button now offers the user to turn it on and go on there.` };
  }
  // 2.194: a step that would build a copy of a program the user named inside the workspace ("pip install bpy"). null: another step.
  async function copying(a = {}, about = {}) {
    const text = String(a.command || a.code || ''), found = [];
    for (const m of text.matchAll(/\b(?:pip3?|dnf5?|apt(?:-get)?|snap|flatpak|npm|conda|winget)\b[^\n;&|]*?\b(?:install|add)\b([^\n;&|]*)/g)) found.push(...m[1].split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).map(w => w.replace(/[=<>[].*$/, '')));
    for (const m of text.matchAll(/^\s*(?:import|from)\s+(\w+)/gm)) if (Object.hasOwn(ALSO, m[1])) found.push(m[1]);
    return found.length ? offer(found.join(' , '), about) : null;
  }
  // 2.194: the workspace opens without a card, and the user wrote the name of a program: a line for the model, which reads what is meant.
  async function note(about = {}) {
    const { last = '', offered = [], connected = [] } = about, own = connected.map(norm); if (last.length > 1500) return '';
    const p = onMenu(new Map([...names(last)].map(([k, t]) => also(k, t)).filter(([k]) => !offered.includes(k) && !own.some(c => c.includes(k)))));
    if (p) return `\n[Oakbloom: ${p.name} is installed on the user's computer, but not in this workspace. If the job is to be done in it, call find_tool with "${p.name}".]`;
    const q = await fedoraApp(new Map([...wished(about)].filter(([k]) => !offered.includes(k))));
    return q ? `\n[Oakbloom: if the user means the program ${q.name}, it is not in this workspace: call find_tool with "${q.name}".]` : '';
  }
  // A chat that works on the computer itself: the failed step tells the model how the program is installed.
  async function hint(a, out) {
    const lost = missing(a, out).filter(n => SAFE.test(n) && !NOT.has(n.toLowerCase()) && !has(n)).slice(0, 2); if (!lost.length) return '';
    // Not worth a question: Python has it (seen: no archive at all, once removed before the new one was there, once the user was asked how).
    if (lost.length === 1 && lost[0] === 'zip' && has('python3')) return '\n[Oakbloom: zip is not installed, and need not be: python3 -m zipfile -c NAME.zip FILES makes the same. Do that now.]';
    const p = await look(new Map(lost.map(n => also(norm(n), n)))); if (!p) return '';
    return p.installed ? (p.start && p.start.includes(' ') ? `\n[Oakbloom: ${p.name} is installed. Start it with: ${p.start}]` : '')
      : `\n[Oakbloom: ${p.name} is not installed. If the job needs it, install it with: ${p.command}\nThe user is asked before it runs. Do not do the job another way without telling them.]`;
  }
  return { look, named, missing, offer, hint, early, cad, cadMissing, copying, note };
}

module.exports = { make, wingetRows, names, norm };
