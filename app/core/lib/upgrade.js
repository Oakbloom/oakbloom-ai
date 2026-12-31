// Oakbloom Core - notices that the computer got other hardware (2.36): more or less memory, another graphics card.
// Oakbloom then works out its own speed settings again and says once what else could change (a fixed split made for the
// old card, the faster engine for an Nvidia card). Nothing is downloaded by itself, and a setting that differs from what Oakbloom wrote for the old hardware is the user's own and stays.
// What was there last time is in hardware.json in the data folder. No packages.
'use strict';
const fs = require('fs');
const path = require('path');
const { builtIn } = require('./cards');
const GiB = 1024 ** 3;

const brief = h => ({ ram: h.ram || 0, gpu: h.gpu ? { name: h.gpu.name, vendor: h.gpu.vendor, vram: h.gpu.vram || 0, builtIn: !!h.gpu.builtIn } : null });
const vram = h => (h.gpu ? h.gpu.vram : 0);
// Small differences are normal: the BIOS and a built-in graphics chip keep some memory for themselves.
function changes(a, b) {
  const gpu = (a.gpu ? a.gpu.name : '') !== (b.gpu ? b.gpu.name : '') || Math.abs(vram(a) - vram(b)) > 0.5 * GiB;
  const ram = Math.abs(a.ram - b.ram) > 1.5 * GiB;
  return gpu || ram ? { gpu, ram } : null;
}

// 2.217: until then the memory a built-in graphics chip borrows could count as its own, so the chip was written down in place of the separate
// card (cards.js). The chip is still here (a new driver may name it a little differently), only seen for what it is: nothing in the computer changed.
function misread(was, hw) {
  const old = was.gpu;
  return !!(old && old.builtIn === undefined && old.vram >= vram(hw) && builtIn({ name: old.name, vendor: old.vendor }) && (hw.gpus || []).some(g => g.builtIn && g.vendor === old.vendor));
}

function make({ setup, dataDir, log = () => {} }) {
  const FILE = path.join(dataDir, 'hardware.json');
  const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
  const save = d => require('./safefile').write(FILE, JSON.stringify(d, null, 1));

  // Moves Oakbloom's own settings from the old hardware to the new. Returns the sections that changed.
  function retune(was, now, ids, bytesOf, sup, mtpOf) {
    const changed = [];
    const move = (id, old, next) => {
      const sec = setup.iniSections(setup.readIni())[id] || {};
      let hit = false;
      for (const k of Object.keys(old)) {
        if (sec[k] === undefined || sec[k] !== String(old[k]) || String(next[k]) === sec[k]) continue;   // not there, the user's own, or still right
        hit = (next[k] === undefined ? setup.dropPresetKey(id, k) : setup.setPresetKey(id, k, next[k])) || hit;
      }
      for (const k of Object.keys(next)) if (old[k] === undefined && sec[k] === undefined) hit = setup.setPresetKey(id, k, next[k]) || hit;
      if (hit) changed.push(id);
    };
    move('*', setup.globalPresetFor(was, sup), setup.globalPresetFor(now, sup));
    for (const id of ids) move(id, setup.presetFor(was, id, bytesOf(id), sup, mtpOf(id)), setup.presetFor(now, id, bytesOf(id), sup, mtpOf(id)));
    return changed;
  }

  // Models with a fixed split between the graphics card and the memory: right for the old card only.
  const pinnedIn = ids => { const s = setup.iniSections(setup.readIni()); return ids.filter(id => s[id] && (s[id]['n-cpu-moe'] !== undefined || s[id]['n-gpu-layers'] !== undefined)); };

  // Compares with last time. ids: the models on this computer; bytesOf(id): their size. Returns true if models.ini changed.
  function check({ hw, ids, bytesOf, sup = {}, mtpOf = () => false }) {
    if (!hw || !hw.ram) return false;                     // the hardware could not be read: no conclusion
    const now = brief(hw), d = load();
    if (!d || !d.hw) { save({ hw: now }); return false; } // first time
    const diff = changes(d.hw, now);
    if (!diff) { if (d.maybe) { delete d.maybe; save(d); } return false; }
    const wrong = misread(d.hw, hw);
    // Less than before can be a card whose driver is being updated: only believed when it is the same at the next start.
    if (!wrong && (vram(now) < vram(d.hw) - 0.5 * GiB) && !(d.maybe && !changes(d.maybe, now))) { d.maybe = now; save(d); log('[hardware] looks smaller than last time; waiting for the next start'); return false; }
    // Everything is copied once before the first change (setPresetKey keeps only the step before).
    try { if (fs.existsSync(setup.INI)) fs.copyFileSync(setup.INI, setup.INI + '.old-hardware'); } catch {}
    const changed = retune(d.hw, now, ids, bytesOf, sup, mtpOf);
    const pinned = pinnedIn(ids);
    // 2.218: also when the card was there but its driver was not (no memory known): the engine from then is not the one for Nvidia.
    const nvidia = !!(diff.gpu && now.gpu && now.gpu.vendor === 'nvidia' && now.gpu.vram && !(d.hw.gpu && d.hw.gpu.vendor === 'nvidia' && d.hw.gpu.vram));
    const notice = !wrong && (pinned.length || nvidia) ? { was: d.hw, now, gpu: diff.gpu, ram: diff.ram, pinned, nvidia } : null;
    save({ hw: now, ...(notice ? { notice } : {}) });
    const say = h => `${Math.round(h.ram / GiB)} GB memory, ${h.gpu ? `${h.gpu.name} ${Math.round(vram(h) / GiB)} GB` : 'no graphics card'}`;
    log(`[hardware] ${wrong ? 'read correctly now' : 'changed'}: ${say(d.hw)} -> ${say(now)}; settings redone for ${changed.join(', ') || 'nothing'}`);
    return changed.length > 0;
  }
  function notice() { const d = load(); return (d && d.notice) || null; }
  function dismiss() { const d = load(); if (d && d.notice) { delete d.notice; save(d); } }
  // The user asked for it: take out the fixed split, so the engine sizes those models itself. Returns the models.
  function unpin() {
    const d = load(); if (!d || !d.notice) return [];
    const done = [];
    for (const id of d.notice.pinned || []) {
      const a = setup.dropPresetKey(id, 'n-cpu-moe'), b = setup.dropPresetKey(id, 'n-gpu-layers');
      if (a || b) done.push(id);
    }
    d.notice.pinned = [];
    if (!d.notice.nvidia) delete d.notice;
    save(d);
    return done;
  }
  return { check, notice, dismiss, unpin, FILE };
}
module.exports = { make, changes };
