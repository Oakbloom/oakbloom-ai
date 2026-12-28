// Oakbloom Core - what the 3D viewer in the side panel shows (2.143). Plain Node, no third-party code, nothing the
// model sees. A part file (STL, OBJ, or STEP through its mesh) and, when there is one, the scan it was built from are
// read in a worker thread, so a 100 MB scan never holds up an answer that is being written.
// - A scan of more than MAX_TRI triangles is made lighter for the screen only (corners that share a small cell become
//   one). The file is never changed.
// - The CAD part is laid onto the scan with the same line-up as compare_to_scan, and a scan that lies tilted in its file
//   is turned onto its own axes, as in the still pictures.
// - Each corner of the scan carries its distance to the CAD part, for the Difference colours.
// The answer is one block of bytes: the length of a JSON head (4 bytes), the head, then for each mesh its corners
// (float32 x, y, z), normals (int8 x, y, z, 0) and, where the head says so, distances (float32) and edge lines (float32).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const p3 = require('./parts3d');

const MAX_TRI = 1_000_000;

// Corners in the same cell become one corner (their middle); triangles that fold up on the way go.
function lighter(T, max = MAX_TRI) {
  const n = T.length / 9; if (n <= max) return T;
  let area = 0;
  for (let o = 0; o < T.length; o += 9) {
    const ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  const box = p3.boxOf(T), cell = Math.max(Math.sqrt(2.6 * area / max), Math.max(...box.size) / 4000) || 1;   // about two and a half triangles to a cell
  const dy = Math.floor(box.size[1] / cell) + 1, dz = Math.floor(box.size[2] / cell) + 1;
  const at = new Map(), id = new Uint32Array(n * 3), sum = [], cnt = [];
  for (let c = 0, i = 0; i < T.length; i += 3, c++) {
    const k = (Math.floor((T[i] - box.min[0]) / cell) * dy + Math.floor((T[i + 1] - box.min[1]) / cell)) * dz + Math.floor((T[i + 2] - box.min[2]) / cell);
    let v = at.get(k); if (v === undefined) { at.set(k, v = cnt.length); cnt.push(0); sum.push(0, 0, 0); }
    id[c] = v; cnt[v]++; sum[v * 3] += T[i]; sum[v * 3 + 1] += T[i + 1]; sum[v * 3 + 2] += T[i + 2];
  }
  const out = new Float32Array(T.length); let w = 0;
  for (let t = 0; t < n; t++) {
    const a = id[t * 3], b = id[t * 3 + 1], c = id[t * 3 + 2]; if (a === b || b === c || a === c) continue;
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) out[w++] = sum[v * 3 + k] / cnt[v];
  }
  return out.slice(0, w);
}

// Corners at the same place: `who` is the first of them, `first` and `next` chain them all. Typed arrays, since a Map
// with three million keys would take a gigabyte.
function weld(T) {
  const C = T.length / 3, box = p3.boxOf(T), step = Math.max(...box.size, 1e-6) * 1e-6, size = 1 << Math.ceil(Math.log2(Math.max(16, C * 1.5)));
  const head = new Int32Array(size).fill(-1), next = new Int32Array(C), Q = new Int32Array(C * 3), who = new Int32Array(C);
  for (let c = 0; c < C; c++) for (let k = 0; k < 3; k++) Q[c * 3 + k] = Math.round((T[c * 3 + k] - box.min[k]) / step);
  const first = new Int32Array(C).fill(-1);   // the first corner at a place -> its chain of corners
  for (let c = 0; c < C; c++) {
    let h = (Math.imul(Q[c * 3], 73856093) ^ Math.imul(Q[c * 3 + 1], 19349663) ^ Math.imul(Q[c * 3 + 2], 83492791)); h = (h ^ (h >>> 15)) & (size - 1);
    for (;; h = (h + 1) & (size - 1)) {
      const g = head[h];
      if (g < 0) { head[h] = c; who[c] = c; next[c] = -1; first[c] = c; break; }
      if (Q[g * 3] === Q[c * 3] && Q[g * 3 + 1] === Q[c * 3 + 1] && Q[g * 3 + 2] === Q[c * 3 + 2]) { who[c] = g; next[c] = first[g]; first[g] = c; break; }
    }
  }
  return { who, first, next };
}

// The distance from each corner of T to the CAD part's surface, up to `limit`. The part's triangles are few and often
// large, so each goes only into the small cells its surface comes within `limit` of; a corner then looks in one cell.
function distances(T, welded, M, limit) {
  const box = p3.boxOf(M), pad = limit, cell = Math.max(limit, Math.max(...box.size) / 160), lo = box.min.map(v => v - pad);
  const dims = box.size.map(s => Math.floor((s + 2 * pad) / cell) + 1), cells = new Map(), far = (limit + cell * 0.8661) ** 2, p = [0, 0, 0];
  for (let o = 0; o < M.length; o += 9) {
    const from = [0, 0, 0], to = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      from[k] = Math.max(0, Math.floor((Math.min(M[o + k], M[o + 3 + k], M[o + 6 + k]) - limit - lo[k]) / cell));
      to[k] = Math.min(dims[k] - 1, Math.floor((Math.max(M[o + k], M[o + 3 + k], M[o + 6 + k]) + limit - lo[k]) / cell));
    }
    for (let i = from[0]; i <= to[0]; i++) for (let j = from[1]; j <= to[1]; j++) for (let k = from[2]; k <= to[2]; k++) {
      p[0] = lo[0] + (i + 0.5) * cell; p[1] = lo[1] + (j + 0.5) * cell; p[2] = lo[2] + (k + 0.5) * cell;
      if (p3.pointTri(p, M, o) > far) continue;
      const key = (i * dims[1] + j) * dims[2] + k, l = cells.get(key); if (l) l.push(o); else cells.set(key, [o]);
    }
  }
  const out = new Float32Array(T.length / 3), { who } = welded;
  for (let c = 0; c < out.length; c++) {
    if (who[c] !== c) { out[c] = out[who[c]]; continue; }
    let best = limit * limit;
    for (let k = 0; k < 3; k++) p[k] = T[c * 3 + k];
    const i = Math.floor((p[0] - lo[0]) / cell), j = Math.floor((p[1] - lo[1]) / cell), k = Math.floor((p[2] - lo[2]) / cell);
    const l = i < 0 || j < 0 || k < 0 || i >= dims[0] || j >= dims[1] || k >= dims[2] ? null : cells.get((i * dims[1] + j) * dims[2] + k);
    if (l) for (const o of l) {
      // (a corner's box distance first: most triangles in the cell are further than the best so far)
      let gap = 0;
      for (let a = 0; a < 3; a++) { const x = M[o + a], y = M[o + 3 + a], z = M[o + 6 + a], mn = x < y ? (x < z ? x : z) : y < z ? y : z, mx = x > y ? (x > z ? x : z) : y > z ? y : z, g = p[a] < mn ? mn - p[a] : p[a] > mx ? p[a] - mx : 0; gap += g * g; }
      if (gap >= best) continue;
      const d = p3.pointTri(p, M, o); if (d < best) best = d;
    }
    out[c] = Math.sqrt(best);
  }
  return out;
}

// A normal for each corner: the mean of the triangles that meet there within `crease` degrees of its own, so round
// walls look round and edges stay sharp. With `lines`, also the edges a drawing would show: where two faces meet at
// more than 20 degrees, and rims.
function shade(T, crease, lines, welded = weld(T)) {
  const n = T.length / 9, F = new Float32Array(n * 3), A = new Float32Array(n * 3), N = new Int8Array(n * 12), limit = Math.cos(crease * Math.PI / 180);
  for (let t = 0; t < n; t++) {
    const o = t * 9, ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    A[t * 3] = x; A[t * 3 + 1] = y; A[t * 3 + 2] = z; F[t * 3] = x / l; F[t * 3 + 1] = y / l; F[t * 3 + 2] = z / l;
  }
  const C = n * 3, { who, first, next } = welded;
  for (let c = 0; c < C; c++) {
    const t = (c / 3) | 0, fx = F[t * 3], fy = F[t * 3 + 1], fz = F[t * 3 + 2]; let x = 0, y = 0, z = 0;
    for (let d = first[who[c]]; d >= 0; d = next[d]) {
      const s = (d / 3) | 0; if (fx * F[s * 3] + fy * F[s * 3 + 1] + fz * F[s * 3 + 2] < limit) continue;
      x += A[s * 3]; y += A[s * 3 + 1]; z += A[s * 3 + 2];
    }
    let l = Math.hypot(x, y, z); if (!(l > 0)) { x = fx; y = fy; z = fz; l = 1; }
    N[c * 4] = Math.round(127 * x / l); N[c * 4 + 1] = Math.round(127 * y / l); N[c * 4 + 2] = Math.round(127 * z / l);
  }
  if (!lines) return { normals: N };
  const E = new Map(), out = [], sharp = Math.cos(20 * Math.PI / 180);
  for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) {
    const c = t * 3 + e, d = t * 3 + (e + 1) % 3, a = who[c], b = who[d]; if (a === b) continue;
    const key = a < b ? a * C + b : b * C + a, r = E.get(key); if (!r) { E.set(key, [t, 1]); continue; }
    r[1]++;
    const s = r[0]; if (r[1] === 2 && F[t * 3] * F[s * 3] + F[t * 3 + 1] * F[s * 3 + 1] + F[t * 3 + 2] * F[s * 3 + 2] < sharp) out.push(a, b);
  }
  for (const [key, r] of E) if (r[1] === 1) out.push(Math.floor(key / C), key % C);
  const L = new Float32Array(out.length * 3);
  out.forEach((c, i) => { for (let k = 0; k < 3; k++) L[i * 3 + k] = T[c * 3 + k]; });
  return { normals: N, lines: L };
}

function build({ cad, scan, cadName }, tell = () => {}) {
  const meshes = [], head = { meshes: [] };
  let S = null, C = null;
  if (scan) {
    tell('Reading the scan…');
    const all = p3.readMesh(scan); head.scanTriangles = all.length / 9; S = lighter(all);
    head.lighter = S !== all;
  }
  if (cad) { tell('Reading the CAD part…'); C = p3.readMesh(cad); head.cadTriangles = C.length / 9; C = lighter(C); }
  if (S && C) {
    tell('Laying the CAD part on the scan…');
    const r = p3.place(C, S, p3.stlTurn(cad)); C = r.tri; head.fits = r.off;
  }
  tell('Drawing…');
  const main = S || C, own = main.length / 9 > 20 ? p3.partAxes(main) : null;
  if (own && p3.turnOf(own, main) > 0) { if (S) S = p3.toFrame(S, own); if (C) C = p3.toFrame(C, own); }
  const add = (kind, file, T) => {
    // Lines only where they mean something: a CAD part. A scan has an edge between any two rough triangles.
    const isCad = kind === 'cad' || (!cad && T.length / 9 <= 200000 && p3.fromCad(T)), w = weld(T), s = shade(T, isCad ? 25 : 50, isCad && T.length / 9 <= 400000, w), box = p3.boxOf(T);
    let dist = null;
    if (kind === 'scan' && C) {
      const tol = Math.max(0.1, Math.ceil(2 * p3.scanNoise(T) * 20) / 20);   // the same limits as compare_to_scan
      head.bands = p3.bands(tol); dist = distances(T, w, C, head.bands[2] * 1.5);
    }
    head.meshes.push({ kind: isCad ? 'cad' : kind, name: file, corners: T.length / 3, lines: s.lines ? s.lines.length / 3 : 0, dist: !!dist, min: box.min, max: box.max });
    meshes.push(T, s.normals); if (dist) meshes.push(dist); if (s.lines) meshes.push(s.lines);
  };
  if (S) add('scan', path.basename(scan), S);
  if (C) add('cad', cadName || path.basename(cad), C);
  const json = Buffer.from(JSON.stringify(head)), pad = (4 - json.length % 4) % 4, len = Buffer.alloc(4);
  len.writeUInt32LE(json.length + pad);
  return [Buffer.concat([len, json, Buffer.alloc(pad, 32)]), ...meshes.map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength))];
}

// Runs in a thread of its own; stopped when the signal is (the panel was closed).
function run(files, { signal, onStatus = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { partview: files } });
    let over = false;
    const stop = () => end(reject, new Error('stopped'));
    const end = (f, v) => { if (over) return; over = true; if (signal) signal.removeEventListener('abort', stop); w.terminate(); f(v); };
    if (signal) { if (signal.aborted) return stop(); signal.addEventListener('abort', stop); }
    w.on('message', m => { if (m.status) onStatus(m.status); else if (m.error) end(reject, new Error(m.error)); else end(resolve, m.data.map(x => Buffer.from(x.buffer, x.byteOffset, x.byteLength))); });
    w.on('error', e => end(reject, new Error(/memory/i.test(e.message) ? 'the file is too big for the memory that is free' : e.message)));
    w.on('exit', () => end(reject, new Error('the file could not be read')));
  });
}

// ---------- which files ----------
const VIEW = /\.(stl|obj|step|stp)$/i, MESH = /\.(stl|obj)$/i;
const base = f => path.basename(String(f || '').replace(/\\/g, '/'));
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// The file a name in a chat stands for, and the scan it belongs on: the one the chat's part was built from. A scan is
// shown alone. resolve(p) gives a full path in the Parts folder or the workspace, or throws.
function pick(rows, file, resolve) {
  if (!VIEW.test(String(file || ''))) throw new Error('Only STL, OBJ and STEP files can be shown in 3D.');
  const scans = [], add = f => { try { const full = resolve(f); if (MESH.test(full) && !scans.some(s => same(s, full))) scans.push(full); } catch {} };
  let own = null;
  for (const r of rows) {
    const d = r.data || {}, a = d.args || {};
    if (r.role === 'user') for (const f of Array.isArray(d.files) ? d.files : []) {
      // (a second file with the same name was saved as name-2.stl: the message's text says where)
      const at = /saved by Oakbloom at: (.+?)\]/.exec(String(f.text || '')), where = at ? at[1] : f.name;
      if (f.name === file) own = where;
      if (MESH.test(String(where))) add(where);
    }
    if (r.role === 'tool' && d.ok !== false) { if (d.name === 'part_sketches') add(a.path); if (d.name === 'compare_to_scan') add(a.scan); }
  }
  const full = resolve(own || file);
  if (scans.some(s => same(s, full))) return { file: full, scan: null };
  const stem = f => path.basename(f, path.extname(f)).toLowerCase(), me = stem(full);
  const named = scans.filter(s => me.startsWith(stem(s) + '-')).sort((a, b) => stem(b).length - stem(a).length);
  return { file: full, scan: named[0] || scans[scans.length - 1] || null };
}

// A STEP file has no triangles. Oakbloom's own builds write the same part as an STL beside it; for any other, CadQuery
// (python) makes one in the temporary folder. Returns { mesh, done } (done: takes the temporary file away).
const BUILT = /-(levels|sides|skin|pieces)(-\d+)?\.(step|stp)$/i;
async function meshOf(file, python, signal) {
  if (MESH.test(file)) return { mesh: file, done() {} };
  const beside = file.replace(/\.[^.]+$/, '.stl');
  if (BUILT.test(file) && fs.existsSync(beside)) return { mesh: beside, done() {} };
  if (!python) throw new Error('A STEP file needs CadQuery to be shown in 3D. Add it under Setup → Tools & programs.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-view-')), mesh = path.join(dir, 'part.stl'), done = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
  const err = await new Promise(ok => execFile(python, ['-I', path.join(__dirname, '..', 'cad', 'oak_mesh.py'), file, mesh], { windowsHide: true, timeout: 300000, signal }, (e, out, text) => ok(e ? String(text || e.message).trim().split('\n').pop() : null)));
  if (err || !fs.existsSync(mesh)) { done(); throw new Error(`The STEP file could not be read${err ? ` (${err.slice(0, 160)})` : ''}.`); }
  return { mesh, done };
}

// The whole answer, sent as it is made: heads with a status first, then the head with the meshes and their bytes.
async function send(res, { file, scan }, { python, signal }) {
  const say = o => { const j = Buffer.from(JSON.stringify(o)), n = Buffer.alloc(4); n.writeUInt32LE(j.length); res.write(Buffer.concat([n, j])); };
  let m = null;
  try {
    if (!MESH.test(file)) say({ status: 'Reading the CAD part…' });
    m = await meshOf(file, python, signal);
    const cad = !!scan || !MESH.test(file);   // a mesh on its own is drawn as what it is (build() looks)
    const data = await run(cad ? { cad: m.mesh, scan, cadName: base(file) } : { scan: m.mesh }, { signal, onStatus: status => say({ status }) });
    for (const b of data) if (!res.write(b)) await new Promise(ok => { res.once('drain', ok); res.once('close', ok); });
  } catch (e) { if (!signal.aborted) say({ error: e.message }); }
  finally { if (m) m.done(); res.end(); }
}

if (!isMainThread && workerData && workerData.partview) {
  try {
    const data = build(workerData.partview, status => parentPort.postMessage({ status })).map(b => new Uint8Array(b));   // own memory each, so it can be handed over
    parentPort.postMessage({ data }, [...new Set(data.map(d => d.buffer))]);
  } catch (e) { parentPort.postMessage({ error: e.message }); }
}

module.exports = { VIEW, pick, meshOf, send, run, build, lighter, shade, weld, distances, MAX_TRI };
