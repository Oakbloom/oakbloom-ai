// Oakbloom Core - add-ons (2.214): parts of Oakbloom with versions of their own, which only those who want them download. The first
// is Scan to CAD (addons/scan-to-cad in the repository; about 23,000 lines). An add-on is a folder with addon.json
//   { "id", "name", "version", "api" }
// and index.js, whose open(<the app's lib folder>) gives what the app uses. api says which app it was made for: one with another
// number than API below is left alone, as if it was not there, and the app then looks for one that fits (core.js, scanToCad).
// So: change what the app and an add-on use of each other -> raise API here and "api" there, in the same pull request.
// It is downloaded by lib/toolbox.js into tools/<id>/<version>, like the other tools. In a checkout of the repository the folder
// addons/<id> is used when none is downloaded, so tests and development need no download (OAK_ADDONS=downloaded: not even then).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const API = 1;
// 2.215: the version that came out with this Oakbloom (the one in addons/<id>/addon.json). An older one here is replaced in the background at
// the start: who updates Oakbloom gets the add-on's part of the update too (core.js, updateScanAddon). Later ones wait for a click in Setup.
const WITH = { 'scan-to-cad': '1.4.0' };
let root = null;
const opened = new Map(), broken = new Set();   // folder -> what open() gave; folders that could not be opened

function configure(toolsRoot) { root = toolsRoot; }

function read(dir) {
  try { const m = JSON.parse(fs.readFileSync(path.join(dir, 'addon.json'), 'utf8')); return m && typeof m.version === 'string' && fs.existsSync(path.join(dir, 'index.js')) ? m : null; }
  catch { return null; }
}
const fits = dir => { const m = read(dir); return !!m && m.api === API && !broken.has(dir); };
const above = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] || 0) > (y[i] || 0); return false; };

// The folder of the newest version that fits this app, or null.
function dirOf(id) {
  let best = null, names = [];
  const home = root && path.join(root, id);
  try { if (home) names = fs.readdirSync(home); } catch {}
  for (const v of names) if (/^\d+\.\d+\.\d+$/.test(v) && fits(path.join(home, v)) && (!best || above(v, best))) best = v;
  if (best) return path.join(home, best);
  const checkout = path.join(__dirname, '..', '..', '..', 'addons', id);
  return process.env.OAK_ADDONS !== 'downloaded' && fits(checkout) ? checkout : null;
}

// What the add-on gives the app, or null when it is not here. One that cannot be opened is said in the log once and left alone.
function get(id) {
  for (let dir = dirOf(id); dir; dir = dirOf(id)) {
    if (opened.has(dir)) return opened.get(dir);
    try { const a = { ...require(path.join(dir, 'index.js')).open(__dirname), dir, version: read(dir).version }; opened.set(dir, a); return a; }
    catch (e) { broken.add(dir); console.log(`[addon] ${id} in ${dir} could not be opened: ${e.message}`); }
  }
  return null;
}
// A download was put in place, or taken away: what is remembered about its folders no longer holds.
function forget(id) {
  const home = root && path.join(root, id) + path.sep; if (!home) return;
  for (const d of [...opened.keys()]) if (d.startsWith(home)) opened.delete(d);
  for (const d of [...broken]) if (d.startsWith(home)) broken.delete(d);
  for (const f of Object.keys(require.cache)) if (f.startsWith(home)) delete require.cache[f];
}

module.exports = { API, WITH, above, read, configure, get, dirOf, fits, forget };
