// Oakbloom Core - a record of what Oakbloom itself installed on this computer (2.20), so the uninstaller can
// offer to remove exactly that, and tell it apart from things that were already there (the engine from the
// Llama app, WSL with Ubuntu, CUDA for games or other AI tools, models downloaded elsewhere).
// The file is %LOCALAPPDATA%\Oakbloom2\installed.json; it is read by uninstall.ps1. No packages.
'use strict';
const fs = require('fs');
const path = require('path');
const safefile = require('./safefile');

let FILE = null;
function configure(rootDir) { FILE = path.join(rootDir, 'installed.json'); }
function load() { return safefile.readJson(FILE, null) || { v: 1, items: {}, models: [] }; }
function save(d) { try { safefile.write(FILE, JSON.stringify(d, null, 1)); } catch (e) { console.log('[installed] could not save:', e.message); } }

// key: 'engine' | 'cuda' | 'wsl' | 'distro'. before: it was already on the computer when Oakbloom looked.
// The first record wins: something Oakbloom found already there stays "before" even if Oakbloom updates it later.
function record(key, before, note) {
  if (!FILE) return;
  const d = load();
  if (d.items[key]) return;
  d.items[key] = { by: before ? 'already there' : 'oakbloom', at: new Date().toISOString(), ...(note ? { note } : {}) };
  save(d);
}
function recordModel(id) {
  if (!FILE || !id) return;
  const d = load();
  if (!d.models.includes(id)) { d.models.push(id); save(d); }
}
module.exports = { configure, record, recordModel, load };
