// Oakbloom Core - where the models are (2.163). The standard places are the ones Oakbloom always had: chat models and the
// natural voice in Hugging Face's own folder (shared with other programs), the rest in Oakbloom's folder. In Setup → Model
// the user can choose another disk instead: then every model is in one folder there, "Oakbloom Models".
// A move copies first (on the same disk it makes a second name for the file, which takes no room), then the settings change,
// and only then the old files go. Stopped at any point, the models are whole in the place the settings name.
'use strict';
const fs = require('node:fs'), fsp = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { pathKey } = require('./platform');

const NAME = 'Oakbloom Models', TEMP = '.oakbloom-moving';
const HUB = path.join(os.homedir(), '.cache', 'huggingface', 'hub');
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const lstat = p => { try { return fs.lstatSync(p); } catch { return null; } };
const size = p => { try { return fs.statSync(p).size; } catch { return -1; } };       // follows links
const within = (p, dir) => pathKey(path.resolve(p) + path.sep).startsWith(pathKey(path.resolve(dir) + path.sep));
const SMALL = 1e6;                                                                    // a small file may differ at the same size
const BIG = 4 * 1024 ** 3;

// base: the chosen folder, or '' for the standard places.
function places(base, { root, dataDir, hub = HUB }) {
  if (!base) return { chat: hub, pictures: path.join(root, 'pictures', 'models'), speech: path.join(root, 'speech', 'models'), music: path.join(root, 'music', 'models'), listening: path.join(dataDir, 'listen', 'models'), ahead: path.join(dataDir, 'drafters') };
  return { chat: path.join(base, 'chat'), pictures: path.join(base, 'pictures'), speech: path.join(base, 'speech'), music: path.join(base, 'music'), listening: path.join(base, 'listening'), ahead: path.join(base, 'guess-ahead') };
}
const targetOf = picked => (path.basename(path.resolve(picked)).toLowerCase() === NAME.toLowerCase() ? path.resolve(picked) : path.join(path.resolve(picked), NAME));

// Why the models cannot be in a folder, or null. keepOut: [folder, reason] pairs.
function refuse(to, { keepOut = [], win = process.platform === 'win32' } = {}) {
  if (/["#;\r\n]/.test(to)) return 'Pick a folder without the signs " # ; in its path: the engine cannot read those.';
  if (win && /[^\x20-\x7e]/.test(to)) return 'Pick a folder whose path has only the letters a to z: on Windows the engine cannot read the others (such as å, ä, ö).';
  for (const [dir, why] of keepOut) if (dir && within(to, dir)) return why;
  return null;
}

const repoDir = id => 'models--' + String(id).split(':')[0].replace('/', '--');
// Every file under a folder: { p, st } with st from lstat.
async function filesIn(dir, out = []) {
  let list; try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return out; throw e; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await filesIn(p, out);
    else if ((e.isFile() || e.isSymbolicLink()) && !e.name.endsWith(TEMP)) out.push({ p, st: await fsp.lstat(p) });
  }
  return out;
}
async function canLink(dir) {                          // exFAT disks, and Windows without developer mode, have no links
  const a = path.join(dir, `l${process.pid}${TEMP}`);
  try { await fsp.rm(a, { force: true }); await fsp.symlink('nowhere', a); return true; } catch { return false; } finally { await fsp.rm(a, { force: true }).catch(() => {}); }
}

// What has to be done to have the models of "from" in "to" (both from places()). repos: the chat models Oakbloom uses;
// own: those it may take away from the shared folder (it downloaded them itself). Each step is one file:
// { src, dst, size, own, link? (what the link says), also? (links in the old place that this file replaces) }.
async function plan(from, to, { repos = null, own = null, links = true } = {}) {
  const steps = [];
  const add = async (a, b, mine) => { for (const f of await filesIn(a)) if (f.st.isFile()) steps.push({ src: f.p, dst: path.join(b, path.relative(a, f.p)), size: f.st.size, own: mine }); };
  let dirs = []; try { dirs = (await fsp.readdir(from.chat)).filter(n => /^models--/.test(n)); } catch { /* none */ }
  const want = repos && new Set(repos.map(repoDir)), mine = own && new Set(own.map(repoDir));
  for (const n of dirs) {
    if (want && !want.has(n)) continue;
    const a = path.join(from.chat, n), b = path.join(to.chat, n), isOwn = !mine || mine.has(n);
    const all = await filesIn(a), replaced = new Set();
    for (const f of all.filter(x => x.st.isSymbolicLink())) {
      const text = await fsp.readlink(f.p), dst = path.join(b, path.relative(a, f.p)), blob = path.resolve(path.dirname(f.p), text);
      if (size(blob) < 0) continue;                    // a link to a file that is gone
      if (links && !path.isAbsolute(text) && within(blob, a)) steps.push({ src: f.p, dst, size: 0, link: text, own: isOwn });
      else { replaced.add(blob); steps.push({ src: blob, dst, size: size(blob), own: isOwn && within(blob, a), also: f.p }); }   // the engine reads a plain file in its place just as well
    }
    for (const f of all) if (f.st.isFile() && !replaced.has(f.p)) steps.push({ src: f.p, dst: path.join(b, path.relative(a, f.p)), size: f.st.size, own: isOwn });
  }
  for (const k of ['pictures', 'speech', 'music', 'listening', 'ahead']) await add(from[k], to[k], true);
  return steps.sort((x, y) => (x.link !== undefined) - (y.link !== undefined) || y.size - x.size);   // the largest first: a disk that cannot hold them says so at once
}

async function there(s) {
  const d = lstat(s.dst); if (!d) return false;
  if (s.link !== undefined) return d.isSymbolicLink() ? (await fsp.readlink(s.dst)) === s.link : size(s.dst) === size(s.src);
  if (size(s.dst) !== s.size) return false;
  return s.size > SMALL || (await fsp.readFile(s.dst)).equals(await fsp.readFile(s.src));
}
const stopped = signal => { if (signal && signal.aborted) throw Object.assign(new Error('Stopped.'), { stopped: true }); };

async function copyFile(src, dst, total, signal, onBytes) {
  const from = await fsp.open(src, 'r'); let to = null, at = 0;
  try {
    to = await fsp.open(dst, 'w');
    const buf = Buffer.allocUnsafe(8 << 20); let unsaved = 0;
    for (;;) {
      stopped(signal);
      const { bytesRead: n } = await from.read(buf, 0, buf.length, at);
      if (!n) break;
      for (let w = 0; w < n;) w += (await to.write(buf, w, n - w, at + w)).bytesWritten;
      at += n; unsaved += n; onBytes(n);
      if (unsaved >= 256 << 20) { await to.datasync(); unsaved = 0; }    // on the disk, not only in memory: the old file is deleted later
    }
    if (at !== total) throw new Error(`${path.basename(src)} was not copied whole.`);
    await to.datasync();
  } catch (e) {
    if (!e.stopped && total >= BIG && at + (8 << 20) >= BIG - 1 && at <= BIG) throw new Error('That disk cannot hold files larger than 4 GB (it is formatted as FAT32), and the models are larger. Use another disk, or format it as exFAT or NTFS.');
    throw e;
  } finally { await from.close(); if (to) await to.close(); }
  const st = await fsp.stat(src); await fsp.utimes(dst, st.atime, st.mtime).catch(() => {});
}

// Does the copying. When it fails or is stopped, what it made is taken away again. Returns the files it made.
async function copy(steps, dirs, { signal, onProgress = () => {}, hardLinks = true } = {}) {
  const made = [], todo = [];
  for (const s of steps) if (!(await there(s))) todo.push(s);
  const cant = new Map();                              // folder's disk -> no second names there
  const second = async s => {
    const key = `${(await fsp.stat(s.src)).dev}`; if (!hardLinks || cant.get(key)) return false;
    try { await fsp.link(s.src, s.dst + TEMP); return true; } catch (e) { if (e.code === 'ENOSPC') throw e; cant.set(key, true); return false; }
  };
  const put = async s => { await fsp.rm(s.dst, { force: true }); await fsp.rename(s.dst + TEMP, s.dst); made.push(s.dst); };
  try {
    const rest = [];
    for (const s of todo) {                            // what needs no copying first, so that the room needed is known
      stopped(signal);
      if (s.link !== undefined) continue;
      await fsp.mkdir(path.dirname(s.dst), { recursive: true }); await fsp.rm(s.dst + TEMP, { force: true });
      if (await second(s)) await put(s); else rest.push(s);
    }
    const total = rest.reduce((n, s) => n + s.size, 0);
    if (total) {
      const st = await fsp.statfs(path.dirname(rest[0].dst)), free = st.bavail * st.bsize;
      if (free < total + 1e9) throw new Error(`There is not enough room there: ${(total / 1e9).toFixed(1)} GB is needed and ${(free / 1e9).toFixed(1)} GB is free.`);
    }
    let done = 0; onProgress(0, total);
    for (const s of rest) { await copyFile(s.src, s.dst + TEMP, s.size, signal, n => onProgress(done += n, total)); await put(s); }
    for (const s of todo) if (s.link !== undefined) { await fsp.mkdir(path.dirname(s.dst), { recursive: true }); await fsp.rm(s.dst + TEMP, { force: true }); await fsp.symlink(s.link, s.dst + TEMP); await put(s); }
    return made;
  } catch (e) { for (const s of todo) await fsp.rm(s.dst + TEMP, { force: true }).catch(() => {}); await undo(made, dirs); throw e; }
}
async function undo(made, dirs) { for (const p of made) await fsp.rm(p, { force: true }).catch(() => {}); await tidy(dirs); }
// Empty folders go, from the inside out; one that holds anything stays.
async function tidy(dirs) {
  for (const d of dirs) if (path.basename(d) === 'chat') await fsp.rm(path.join(d, '.locks'), { recursive: true, force: true }).catch(() => {});   // the engine's own, for downloads
  const walk = async d => { let l; try { l = await fsp.readdir(d, { withFileTypes: true }); } catch { return; } for (const e of l) if (e.isDirectory()) await walk(path.join(d, e.name)); await fsp.rmdir(d).catch(() => {}); };
  for (const d of dirs) await walk(d);
}

// The old files go, each only when its new one is there; links before the files they lead to. Returns how many stayed.
async function clear(steps, dirs) {
  const ok = [];
  for (const s of steps) if (s.own && await there(s).catch(() => false)) ok.push(s);
  let left = steps.filter(s => s.own).length - ok.length;
  for (const s of ok.sort((x, y) => (y.link !== undefined) - (x.link !== undefined))) {
    try { if (s.also) await fsp.rm(s.also, { force: true }); await fsp.rm(s.src, { force: true }); } catch { left++; }
  }
  await tidy(dirs);
  return left;
}
// The folders a move may leave empty in a place (never Hugging Face's own folder itself).
const emptied = (p, base, steps) => [...new Set(steps.filter(s => s.own !== false).map(s => [s.src, s.dst].find(x => within(x, p.chat))).filter(Boolean).map(x => path.join(p.chat, path.relative(p.chat, x).split(path.sep)[0])))]
  .concat(base ? [p.chat] : [], p.pictures, p.speech, p.music, p.listening, p.ahead, base ? [base] : []);

module.exports = { NAME, HUB, TEMP, places, targetOf, refuse, plan, canLink, copy, undo, clear, emptied, isDir, within };
