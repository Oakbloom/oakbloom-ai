// Oakbloom Core - programs the user already has (2.205): where to look for one, for Setup's "Connect your programs".
// An entry in toolbox.js with offer 'connect' says where its program may be (find) and how it is connected; nothing else in
// Oakbloom knows one program from another. Only looks: a few folders are read, no program is started, nothing is downloaded.
//   find: { win32: [places], linux: [places] }; a system that is not named: the program does not exist there.
//   A place is one of
//     'PATH:name'               the command, wherever the system finds it
//     'flatpak:app.id'          an installed Flatpak, 'flatpak:app.id:command' for another command inside it
//     '%ProgramFiles%/X */y.exe'  a file; ~ is the user's folder, %NAME% a variable, * any text within one folder's name.
//                               Of several matches the one with the highest version in its path is taken.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
// "Blender 4.10" is newer than "Blender 4.9".
const byVersion = (a, b) => b.localeCompare(a, 'en', { numeric: true });

function filesOf(place, env, home) {
  let missing = false;
  const full = place.replace(/^~(?=\/)/, () => home).replace(/%([^%]+)%/g, (_, n) => { const k = Object.keys(env).find(x => x.toUpperCase() === n.toUpperCase()); if (!k || !env[k]) missing = true; return k ? env[k] : ''; });
  if (missing) return [];
  const parts = full.split('/'), star = parts.findIndex(p => p.includes('*'));
  if (star < 0) return isFile(full) ? [path.normalize(full)] : [];
  let dirs = [parts.slice(0, star).join('/') || '/'];
  for (let i = star; i < parts.length; i++) {
    const last = i === parts.length - 1, p = parts[i], out = [];
    const re = new RegExp('^' + p.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
    for (const d of dirs) {
      if (!p.includes('*')) { out.push(path.join(d, p)); continue; }
      let names = []; try { names = fs.readdirSync(d); } catch { continue; }
      out.push(...names.filter(n => re.test(n)).map(n => path.join(d, n)));
    }
    dirs = last ? out.filter(isFile) : out;
  }
  return dirs.sort(byVersion);
}
function onPath(name, env, win) {
  const p = env[Object.keys(env).find(k => k.toUpperCase() === 'PATH')] || '';
  for (const d of p.split(win ? ';' : ':').filter(Boolean)) { const f = path.join(d, win ? name + '.exe' : name); if (isFile(f)) return f; }
  return null;
}
function flatpak(id, command, env, home) {
  const has = [path.join(home, '.local/share/flatpak'), '/var/lib/flatpak'].some(d => fs.existsSync(path.join(d, 'app', id, 'current')));
  const exe = has && onPath('flatpak', env, false);
  return exe ? { command: exe, args: ['run', ...(command ? [`--command=${command}`] : []), id], flatpak: id, where: `Flatpak ${id}` } : null;
}

// places -> { command, args, where, flatpak? } for the first that is there, or null.
function look(places, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  for (const place of places || []) {
    const m = /^(PATH|flatpak):([^:]+)(?::(.+))?$/.exec(place);
    let hit = null;
    if (m && m[1] === 'PATH') { const f = onPath(m[2], env, platform === 'win32'); hit = f && { command: f, args: [], where: f }; }
    else if (m) hit = flatpak(m[2], m[3], env, home);
    else { const f = filesOf(place, env, home)[0]; hit = f && { command: f, args: [], where: f }; }
    if (hit) return hit;
  }
  return null;
}
// One entry of the list on this computer: { found } | { almost: true } (installed, but not ready to be connected) | { system: false } | {}.
function locate(entry, o = {}) {
  const platform = o.platform || process.platform, places = (entry.find || {})[platform];
  if (!places) return { system: false };
  const found = look(places, o);
  return found ? { found } : look((entry.almost || {})[platform], o) ? { almost: true } : {};
}

module.exports = { look, locate };
