// Oakbloom Core - the user's Oakbloom folder (2.162): one folder in Documents (or, when
// Documents is in OneDrive, in the user's home folder) with everything made in Oakbloom, in Pictures,
// Videos, Sound, Workspace and Parts. Until 2.161 there were two folders ("Oakbloom Workspace" and "Oakbloom Parts") next to
// each other, and pictures, videos and sound files lay in Oakbloom's own data; the two are moved in once, at the start,
// before anything uses them.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const fsp = require('node:fs/promises');
const safefile = require('./safefile');
const { pathKey } = require('./platform');

const isDir = p => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };   // never a link
const OLD_WS = 'Oakbloom Workspace', OLD_PARTS = 'Oakbloom Parts';

// Moves a folder; true when it is in its new place. Nothing is copied or merged: when the new folder holds something, or the
// move is refused (a file in it is open, another disk), the old one stays where it is and stays in use.
function move(from, to, log) {
  try {
    if (isDir(to) && !fs.readdirSync(to).length) fs.rmdirSync(to);
    if (fs.existsSync(to)) return false;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    log(`[folders] moved ${from} to ${to}`);
    return true;
  } catch (e) { log(`[folders] ${from} stays where it is for now: ${e.message}`); return false; }
}

// Every text in a value, with the paths of moved folders renewed.
function renew(v, moves) {
  if (typeof v === 'string') { for (const [a, b] of moves) if (v === a || v.startsWith(a + '/') || v.startsWith(a + '\\') || (/[\\/]$/.test(a) && v.startsWith(a))) return b + v.slice(a.length); return v; }
  if (Array.isArray(v)) return v.map(x => renew(x, moves));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renew(x, moves)]));
  return v;
}

// Is a folder synced by OneDrive (Windows often puts Documents there)? Videos would fill it, and its files are locked while
// they are uploaded.
const inOneDrive = (p, env = process.env) => /[\\/]OneDrive( - [^\\/]+)?([\\/]|$)/i.test(p) ||
  [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].some(d => d && (p + path.sep).toLowerCase().startsWith((d + path.sep).toLowerCase()));

// Where the folder is when the user has not chosen a place.
function standard({ documents, user = os.homedir(), env = process.env }) {
  const docs = documents();
  return path.join(inOneDrive(docs, env) ? user : docs, 'Oakbloom');
}

// settingsFile: Oakbloom's settings; documents(): the user's Documents folder; user: their home folder, for
// when Documents is in OneDrive. Returns the folders to use, and what moved (kept in the settings until the chats know: told()).
function setUp({ settingsFile, documents, user = os.homedir(), env = process.env, log = () => {} }) {
  let s = safefile.readJson(settingsFile, {}) || {};
  const ws = typeof s.lightFolder === 'string' ? s.lightFolder : '', wsOld = path.basename(ws) === OLD_WS;
  // A folder the user chose on a disk that is not connected now: this time the standard one is used, and the choice stays.
  if (s.homeChosen && !fs.existsSync(s.home)) {
    const std = standard({ documents, user, env });
    log(`[folders] ${s.home} is not there; using ${std} until it is`);
    return { home: std, workspace: path.join(std, 'Workspace'), parts: path.join(std, 'Parts'), missing: s.home, chosen: true, moves: Array.isArray(s.folderMoves) ? s.folderMoves : [] };
  }
  const docs = wsOld ? path.dirname(ws) : s.home ? '' : documents();
  const home = s.home || path.join(inOneDrive(docs, env) ? user : docs, 'Oakbloom');
  const out = { home, workspace: ws || path.join(home, 'Workspace'), parts: path.join(home, 'Parts'), chosen: !!s.homeChosen, moves: Array.isArray(s.folderMoves) ? s.folderMoves : [] };
  const before = out.moves.length;
  // Only an install that has used them moves them: another copy of Oakbloom (a test) leaves this one's folders alone.
  // Older folders in OneDrive stay there: their files may be in the cloud only, and leaving OneDrive deletes them online.
  const stay = wsOld && inOneDrive(ws, env);
  if (wsOld && !stay && (!isDir(ws) || move(ws, path.join(home, 'Workspace'), log))) { out.workspace = path.join(home, 'Workspace'); out.moves.push([ws, out.workspace]); }
  // Where the parts were: next to the workspace, in the home folder's Documents (Windows, whatever OneDrive does), or in Oakbloom's own data when there was no Documents folder.
  const beside = path.join(wsOld ? docs : path.dirname(home), OLD_PARTS);
  const oldParts = [beside, path.join(user, 'Documents', OLD_PARTS), path.join(path.dirname(settingsFile), 'parts')].find(isDir);
  if (stay && oldParts === beside) out.parts = beside;
  else if (ws && oldParts) { if (move(oldParts, out.parts, log)) out.moves.push([oldParts, out.parts]); else if (!isDir(out.parts)) out.parts = oldParts; }
  // Stopped right after a move, before it was written down: the folder is in its new place, the settings name the old one.
  else if (wsOld && !stay && isDir(out.parts)) out.moves.push([beside, out.parts]);
  if (s.home !== home || s.lightFolder !== out.workspace || out.moves.length > before) {
    s = { ...renew(s, out.moves), home, lightFolder: out.workspace, folderMoves: out.moves.length ? out.moves : undefined };
    safefile.write(settingsFile, JSON.stringify(s, null, 2));
  }
  return out;
}
// The chats have the new paths too: nothing is left to do.
function told(settingsFile) {
  const s = safefile.readJson(settingsFile); if (!s) return; delete s.folderMoves;
  safefile.write(settingsFile, JSON.stringify(s, null, 2));
}

// ---------- another place, chosen in Setup ----------
const within = (p, dir) => pathKey(path.resolve(p) + path.sep).startsWith(pathKey(path.resolve(dir) + path.sep));
const TEMP = '.oakbloom-moving';
// The Oakbloom folder in a folder the user picked (the picked one itself when it is called Oakbloom).
const targetOf = picked => (/^oakbloom$/i.test(path.basename(path.resolve(picked))) ? path.resolve(picked) : path.join(path.resolve(picked), 'Oakbloom'));

async function allFiles(dir, out = []) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { out.push({ p, dir: true }); await allFiles(p, out); }
    else if (e.isSymbolicLink()) out.push({ p, link: await fsp.readlink(p) });
    else if (e.isFile()) out.push({ p, size: (await fsp.stat(p)).size });
  }
  return out;
}

// Moves everything to the folder "to": home, and the workspace and parts folders when they lie elsewhere. On the same disk
// folders are renamed; to another disk they are copied, and the old ones are removed by finish() when Oakbloom uses the new
// ones. When anything goes wrong the new place is cleared again and everything stays as it was.
async function relocate({ home, workspace, parts }, to, { onProgress = () => {}, sameDisk = null } = {}) {
  if (path.resolve(to) === path.resolve(home)) throw new Error('The files are saved there already.');
  if ([home, workspace, parts].some(d => within(to, d))) throw new Error('That folder is inside the one used now. Pick another one.');
  if (within(home, to)) throw new Error('The folder used now is inside that one. Pick another one.');
  const existed = isDir(to);
  if (existed && (await fsp.readdir(to)).some(n => n !== TEMP)) throw new Error(`There is already an Oakbloom folder with files in it: ${to}. Pick another folder.`);
  const list = isDir(home) ? (await fsp.readdir(home)).map(n => [path.join(home, n), path.join(to, n)]) : [];
  for (const [d, n] of [[workspace, 'Workspace'], [parts, 'Parts']]) if (!within(d, home) && isDir(d)) {
    const at = list.findIndex(x => path.basename(x[1]) === n);     // an empty one in home makes way
    if (at >= 0) { if ((await fsp.readdir(list[at][0])).length) throw new Error(`There are two ${n} folders: ${d} and ${list[at][0]}. Move the files of one into the other first.`); list.splice(at, 1); }
    list.push([d, path.join(to, n)]);
  }
  const temp = path.join(to, TEMP), done = [];
  const undo = async () => { for (const [a, b] of done.reverse()) await fsp.rename(b, a); await fsp.rm(temp, { recursive: true, force: true }); if (!existed) await fsp.rmdir(to).catch(() => {}); };
  let copied = false;
  try {
    await fsp.mkdir(to, { recursive: true });
    await fsp.rm(temp, { recursive: true, force: true }); await fsp.mkdir(temp);   // what an interrupted move left
    if (sameDisk === null && list.length) {                          // tried with an empty folder: the only sure way to know
      const probe = path.join(path.dirname(list[0][0]), `.oakbloom-${process.pid}`); await fsp.mkdir(probe);
      try { await fsp.rename(probe, path.join(temp, 'probe')); sameDisk = true; await fsp.rmdir(path.join(temp, 'probe')); } catch (e) { await fsp.rmdir(probe).catch(() => {}); if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e; sameDisk = false; }
    }
    if (sameDisk) for (const [a, b] of list) { await fsp.rename(a, b); done.push([a, b]); }
    else if (list.length) {
      copied = true;
      const all = [];
      for (const [a] of list) { const st = await fsp.lstat(a); if (st.isDirectory()) all.push({ p: a, dir: true, root: a }, ...(await allFiles(a)).map(f => ({ ...f, root: a }))); else if (st.isFile()) all.push({ p: a, size: st.size, root: a }); }
      const total = all.reduce((n, f) => n + (f.size || 0), 0), st = await fsp.statfs(to), free = st.bavail * st.bsize;
      if (free < total + 50e6) throw new Error(`There is not enough room there: ${Math.ceil(total / 1e6)} MB is needed and ${Math.floor(free / 1e6)} MB is free.`);
      let now = 0; onProgress(0, total);
      for (const f of all) {
        const b = path.join(temp, path.basename(list.find(x => x[0] === f.root)[1]), path.relative(f.root, f.p));
        if (f.dir) await fsp.mkdir(b, { recursive: true });
        else if (f.link !== undefined) await fsp.symlink(f.link, b);
        else {
          await fsp.copyFile(f.p, b, fs.constants.COPYFILE_EXCL);
          const [x, y] = [await fsp.stat(f.p), await fsp.stat(b)];
          if (x.size !== y.size) throw new Error(`${f.p} was not copied whole.`);
          await fsp.utimes(b, x.atime, x.mtime).catch(() => {});
          onProgress(now += f.size, total);
        }
      }
      for (const [, b] of list) await fsp.rename(path.join(temp, path.basename(b)), b);
    }
    await fsp.rm(temp, { recursive: true, force: true });
  } catch (e) {
    if (copied) for (const [, b] of list) await fsp.rm(b, { recursive: true, force: true }).catch(() => {});   // only copies made here: the folder was empty
    await undo().catch(() => {});
    throw e;
  }
  const own = [[workspace, path.join(to, 'Workspace')], [parts, path.join(to, 'Parts')]];
  return { home: to, workspace: own[0][1], parts: own[1][1], moves: [...own, [home + path.sep, to + path.sep]],
    // Called when the settings and chats have the new paths.
    finish: async () => { if (copied) for (const [a] of list) await fsp.rm(a, { recursive: true, force: true }); await fsp.rmdir(home).catch(() => {}); } };
}
// Writes the new place down; the moves stay in the settings until the chats know (told).
function settle(settingsFile, r, chosen) {
  let s = safefile.readJson(settingsFile, {});
  s = { ...renew(s, r.moves), home: r.home, lightFolder: r.workspace, homeChosen: chosen || undefined, folderMoves: r.moves };
  safefile.write(settingsFile, JSON.stringify(s, null, 2));
}
module.exports = { standard, targetOf, relocate, settle, setUp, told, inOneDrive, move, renew };
