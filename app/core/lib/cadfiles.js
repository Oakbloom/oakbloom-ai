// Oakbloom Core - 3D and CAD files in a message (2.37): STL, STEP, 3MF, OBJ, IGES, PLY. A model cannot read their
// geometry as text, so the file is saved in Oakbloom's Parts folder and the message gets a short description
// instead (where it is, its size, and for STL its triangles and size in millimetres). A connector such as SolidCraft
// can then open it from there; without one, the model is told plainly that it has no CAD program.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const CAD_EXT = /\.(stl|step|stp|3mf|obj|iges|igs|ply|glb|gltf|dxf)$/i;
const MAX_BYTES = 250 * 1024 * 1024;   // 2.81: was 40 MB; real scans run to 100 MB and more

function safeName(name) {
  const base = path.basename(String(name || 'part')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return base || 'part';
}

// Binary or ASCII STL: triangles and bounding box. Anything odd -> null (the file is still saved).
function stlInfo(buf) {
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const add = (x, y, z) => { const v = [x, y, z]; for (let i = 0; i < 3; i++) { if (v[i] < box.min[i]) box.min[i] = v[i]; if (v[i] > box.max[i]) box.max[i] = v[i]; } };
  let tris = 0;
  if (buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length) {
    tris = buf.readUInt32LE(80);
    for (let t = 0; t < tris; t++) { const o = 84 + t * 50 + 12; for (let k = 0; k < 3; k++) add(buf.readFloatLE(o + k * 12), buf.readFloatLE(o + k * 12 + 4), buf.readFloatLE(o + k * 12 + 8)); }
  } else {
    const text = buf.toString('latin1');
    if (!/^\s*solid/i.test(text)) return null;
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m, n = 0;
    while ((m = re.exec(text))) { add(+m[1], +m[2], +m[3]); n++; }
    tris = Math.floor(n / 3);
  }
  if (!tris || !box.min.every(Number.isFinite)) return null;
  const size = box.max.map((v, i) => +(v - box.min[i]).toFixed(2));
  return { triangles: tris, size };
}

function make(dir) {
  // Saves the file (a free name if it exists) and returns { path, text } for the message.
  function save(name, buf) {
    if (!CAD_EXT.test(String(name))) throw new Error('not a 3D or CAD file');
    if (buf.length > MAX_BYTES) throw new Error(`${name} is too large (max ${Math.round(MAX_BYTES / 1048576)} MB).`);
    fs.mkdirSync(dir, { recursive: true });
    let file = safeName(name);
    const m = /^(.*?)(\.[^.]+)?$/.exec(file);
    // The same file added again is not saved twice; a different file with the name gets "-2", "-3"…
    const same = f => { try { const st = fs.statSync(path.join(dir, f)); return st.size === buf.length && fs.readFileSync(path.join(dir, f)).equals(buf); } catch { return false; } };
    for (let n = 2; fs.existsSync(path.join(dir, file)) && !same(file) && n < 1000; n++) file = `${m[1]}-${n}${m[2] || ''}`;
    const full = path.join(dir, file);
    if (!same(file)) fs.writeFileSync(full, buf);
    const kb = buf.length < 1048576 ? `${Math.max(1, Math.round(buf.length / 1024))} KB` : `${(buf.length / 1048576).toFixed(1)} MB`;
    const ext = path.extname(file).slice(1).toUpperCase();
    const lines = [`[3D/CAD file from the user, saved by Oakbloom at: ${full}]`, `Type: ${ext}, ${kb}.`];
    if (/^stl$/i.test(ext)) {
      const i = stlInfo(buf);
      if (i) lines.push(`Mesh: ${i.triangles.toLocaleString('en-GB')} triangles, size ${i.size.join(' x ')} (usually millimetres).`);
    }
    // 2.47: this note said "You cannot see this file's geometry yourself" while the steps for a scan say to look at it first
    // with view_part (2.44); the two now agree.
    lines.push((/^(stl|obj)$/i.test(ext) ? `Look at it with view_part${require('./addons').get('scan-to-cad') ? ' and measure it with find_features' : ''} (full path above). ` : 'You cannot look at this kind of file yourself. ') +
      'To change or convert it, use a connected program\'s tool with the full path above (first look for a direct command for what the user asks, such as converting STL to STEP). ' +
      'If no such program is connected, say so plainly: the user can add one under Setup → Tools & programs. Do not pretend you converted or changed the file.');
    return { path: full, name: file, text: lines.join('\n') };
  }
  return { dir, save };
}

module.exports = { make, CAD_EXT, stlInfo, MAX_BYTES };
