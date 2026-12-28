// Oakbloom Core - looking at 3D parts (2.44). Plain Node, no third-party code.
// - view_part: draws an STL or OBJ from four sides into one PNG (shown in the chat, and given to models that see
//   pictures), or shows a PNG/JPG picture file. Models misread numbers about shapes (a gear with 13 teeth became a
//   "5-lobed star" from a 52-point outline), so they get to look.
// - find_features (2.45, lib/features.js): the faces, holes, hole circles and teeth, measured in one step.
// - compare_to_scan: how far the scan is from the CAD model (both as meshes), with a picture of the scan coloured by
//   the difference and a list of the places that are off. This is the check after building.
'use strict';
const fs = require('node:fs');
const { cut } = require('./plainsteps');
const path = require('node:path');
const zlib = require('node:zlib');
const { crc32 } = require('./office');

const MAX_BYTES = 250 * 1024 * 1024;   // 2.81: as big as a CAD file in a message may be

// ---------- reading meshes ----------
// Returns Float32Array of triangles: 9 numbers each (x,y,z of three corners).
function readMesh(file) {
  const st = fs.statSync(file);
  if (st.size > MAX_BYTES) throw new Error('the file is too large (over 250 MB)');
  const buf = fs.readFileSync(file);
  const ext = path.extname(file).toLowerCase();
  if (ext === '.stl') return readStl(buf);
  if (ext === '.obj') return readObj(buf.toString('utf8'));
  throw new Error('only STL and OBJ meshes (and PNG pictures) can be shown; export the part as STL first');
}
function readStl(buf) {
  if (buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length) {
    const n = buf.readUInt32LE(80), out = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) { const o = 84 + t * 50 + 12; for (let k = 0; k < 9; k++) out[t * 9 + k] = buf.readFloatLE(o + k * 4); }
    return out;
  }
  const text = buf.toString('latin1');
  if (!/^\s*solid/i.test(text)) throw new Error('this is not a readable STL file');
  const v = []; const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m;
  while ((m = re.exec(text))) v.push(+m[1], +m[2], +m[3]);
  const n = Math.floor(v.length / 9);
  if (!n) throw new Error('the STL file has no triangles');
  return Float32Array.from(v.slice(0, n * 9));
}
function readObj(text) {
  const vs = [], out = [];
  for (const line of text.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') vs.push([+p[1], +p[2], +p[3]]);
    else if (p[0] === 'f') {
      const idx = p.slice(1).map(s => { const i = parseInt(s, 10); return i < 0 ? vs.length + i : i - 1; });
      for (let k = 1; k + 1 < idx.length; k++) for (const i of [idx[0], idx[k], idx[k + 1]]) { const q = vs[i] || [0, 0, 0]; out.push(q[0], q[1], q[2]); }
    }
  }
  if (!out.length) throw new Error('the OBJ file has no faces');
  return Float32Array.from(out);
}
function boxOf(tri) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) { const v = tri[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: max.map((v, k) => v - min[k]), centre: max.map((v, k) => (v + min[k]) / 2) };
}

// The part's own axes (largest spread first), from its triangle centres weighted by area. Jacobi on the 3x3 covariance.
function ownAxes(T) {
  const n = T.length / 9; let W = 0; const m = [0, 0, 0], C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const cs = [];
  for (let t = 0; t < n; t++) {
    const o = t * 9, c = [0, 1, 2].map(k => (T[o + k] + T[o + 3 + k] + T[o + 6 + k]) / 3);
    const w = Math.hypot(...cross([T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]])) / 2;
    cs.push([c, w]); W += w; for (let k = 0; k < 3; k++) m[k] += w * c[k];
  }
  if (!W) return null;
  for (let k = 0; k < 3; k++) m[k] /= W;
  for (const [c, w] of cs) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += w * (c[i] - m[i]) * (c[j] - m[j]) / W;
  const A = C.map(r => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(A[p][q]) < 1e-12) continue;
      const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]), c = Math.cos(th), s = Math.sin(th);
      for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  const axes = [0, 1, 2].map(i => ({ val: A[i][i], vec: [V[0][i], V[1][i], V[2][i]] })).sort((a, b) => b.val - a.val).map(a => a.vec);
  // A right-handed frame, each axis pointing toward positive coordinates where it can.
  for (const a of axes) { const k = a.reduce((bi, v, i) => (Math.abs(v) > Math.abs(a[bi]) ? i : bi), 0); if (a[k] < 0) for (let i = 0; i < 3; i++) a[i] = -a[i]; }
  axes[2] = cross(axes[0], axes[1]);
  return { axes, centre: m };
}
// 2.51: the part's own axes, set by its flat faces where it has them. The spread axes above follow the part's mass,
// and a bracket with a flange leaning out has them 10 or 20 degrees off its faces: every slice and every measured
// position was then askew. Here the direction most of the flat surface faces becomes one axis, the best direction square
// to it the second; each takes the place of the spread axis nearest to it (so x is still the long way, z the thin way).
function partAxes(T) {
  const own = ownAxes(T); if (!own) return null;
  const n = T.length / 9, bins = new Map(); let W = 0;
  const N = new Float32Array(n * 4);
  for (let t = 0; t < n; t++) {
    const o = t * 9, c = cross([T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]]), l = Math.hypot(...c);
    if (!(l > 0)) continue;
    let v = [c[0] / l, c[1] / l, c[2] / l]; const k = v.reduce((bi, x, i) => (Math.abs(x) > Math.abs(v[bi]) ? i : bi), 0); if (v[k] < 0) v = v.map(x => -x);
    N[t * 4] = v[0]; N[t * 4 + 1] = v[1]; N[t * 4 + 2] = v[2]; N[t * 4 + 3] = l / 2; W += l / 2;
    const key = `${Math.round(v[0] * 24)},${Math.round(v[1] * 24)},${Math.round(v[2] * 24)}`;
    bins.set(key, (bins.get(key) || 0) + l / 2);
  }
  const centreOf = key => { const v = key.split(',').map(Number), l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  // the direction around d (within 7 degrees) that the faces there share, and how much surface faces it
  const refine = d => {
    for (let pass = 0; pass < 3; pass++) {
      const s = [0, 0, 0]; let w = 0;
      for (let t = 0; t < n; t++) { const a = N[t * 4 + 3]; if (!a) continue; const q = N[t * 4] * d[0] + N[t * 4 + 1] * d[1] + N[t * 4 + 2] * d[2]; if (Math.abs(q) > 0.9925) { const g = q < 0 ? -a : a; s[0] += g * N[t * 4]; s[1] += g * N[t * 4 + 1]; s[2] += g * N[t * 4 + 2]; w += a; } }
      const l = Math.hypot(...s); if (!l) return { d, w: 0 }; d = s.map(x => x / l); if (pass === 2) return { d, w };
    }
    return { d, w: 0 };
  };
  const ranked = [...bins].sort((a, b) => b[1] - a[1]).slice(0, 40);
  if (!ranked.length) return own;
  const first = refine(centreOf(ranked[0][0]));
  if (first.w < 0.12 * W) return own;   // hardly any flat surface: the spread axes are the best there is
  let second = null;
  for (const [key] of ranked) { const c = centreOf(key); if (Math.abs(dot(c, first.d)) > 0.12) continue; const r = refine(c); if (Math.abs(dot(r.d, first.d)) < 0.12 && (!second || r.w > second.w)) second = r; }
  const d1 = first.d;
  // a round part has side faces in every direction: a second direction counts only when clearly more surface faces it
  // than faces the direction halfway (45 degrees on)
  if (second) {
    const k0 = dot(second.d, d1), u = second.d.map((x, i) => x - k0 * d1[i]), lu = Math.hypot(...u), a = u.map(x => x / lu), b = cross(d1, a), h = a.map((x, i) => (x + b[i]) / Math.SQRT2);
    let w45 = 0; for (let t = 0; t < n; t++) if (Math.abs(N[t * 4] * h[0] + N[t * 4 + 1] * h[1] + N[t * 4 + 2] * h[2]) > 0.9925) w45 += N[t * 4 + 3];
    if (second.w < 2.5 * w45) second = null;
  }
  // no flat faces square to the first (a round part): the file's own axis that is most square to it, so a part that
  // lies straight in its file stays as it lies
  let d2 = second && second.w > 0.03 * W ? second.d : [[1, 0, 0], [0, 1, 0], [0, 0, 1]].sort((a, b) => Math.abs(dot(a, d1)) - Math.abs(dot(b, d1)))[0];
  const k = dot(d2, d1); d2 = d2.map((x, i) => x - k * d1[i]); const l2 = Math.hypot(...d2); d2 = d2.map(x => x / l2);
  const cand = [d1, d2, cross(d1, d2)], axes = [null, null, null], used = new Set();
  for (const i of [0, 1, 2]) {
    let best = -1, bv = -1; cand.forEach((c, j) => { const v = Math.abs(dot(c, own.axes[i])); if (!used.has(j) && v > bv) { bv = v; best = j; } });
    used.add(best); axes[i] = dot(cand[best], own.axes[i]) < 0 ? cand[best].map(x => -x) : cand[best].slice();
  }
  axes[2] = cross(axes[0], axes[1]);
  return { axes, centre: own.centre, snapped: true };
}
// Degrees the part must be turned to stand straight, or 0 when it is to stay as it lies in its file.
function turnOf(own, T) {
  if (!own) return 0;
  if (!own.snapped) { const t = tilt(own.axes, T, own); return t > 8 ? t : 0; }
  const t = Math.max(...own.axes.map(a => Math.acos(Math.min(1, Math.max(...a.map(Math.abs)))) * 180 / Math.PI));
  return t > 2 ? t : 0;
}
// How far (degrees) the part's own axes are turned from the file's axes. 0 when the file's axes already fit the part
// as tightly (an L-shaped bracket has diagonal spread axes, but lies straight in its file).
function tilt(axes, T, own) {
  const vol = b => b.size[0] * b.size[1] * b.size[2];
  if (T && own && vol(boxOf(toFrame(T, own))) > 0.8 * vol(boxOf(T))) return 0;
  return Math.max(...axes.map(a => Math.acos(Math.min(1, Math.max(...a.map(Math.abs)))) * 180 / Math.PI));
}
function toFrame(T, { axes, centre }) {
  const out = new Float32Array(T.length);
  for (let i = 0; i < T.length; i += 3) {
    const p = [T[i] - centre[0], T[i + 1] - centre[1], T[i + 2] - centre[2]];
    out[i] = dot(p, axes[0]); out[i + 1] = dot(p, axes[1]); out[i + 2] = dot(p, axes[2]);
  }
  return out;
}

// ---------- PNG ----------
function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- drawing ----------
// Views: [right, up, toward the viewer] directions in part coordinates (Z up).
const VIEWS = {
  iso:   { name: '3D view', r: norm([1, 1, 0]), d: norm([-1, 1, -0.9]) },
  top:   { name: 'from above', r: [1, 0, 0], d: [0, 0, -1] },
  front: { name: 'from the front', r: [1, 0, 0], d: [0, 1, 0] },
  right: { name: 'from the right', r: [0, 1, 0], d: [-1, 0, 0] },
};
function norm(v) { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// Draws meshes [{ tri, colors? (Uint8Array, 3 per triangle), color? [r,g,b] }] into an rgb buffer area.
function drawView(img, W, ox, oy, S, meshes, view, box) {
  const d = norm(view.d); let r = view.r; r = norm(r.map((v, i) => v - dot(r, d) * d[i])); const u = cross(r, d).map(x => -x);
  // up = r x d points the right way for these views when negated; make sure "up" has positive z where it can
  const up = dot(u, [0, 0, 1]) < -1e-6 || (Math.abs(dot(u, [0, 0, 1])) < 1e-6 && dot(u, [0, 1, 0]) < 0) ? u.map(x => -x) : u;
  // Fit the box: project its 8 corners.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < 8; i++) {
    const p = [i & 1 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 4 ? box.max[2] : box.min[2]];
    const x = dot(p, r), y = dot(p, up); if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const pad = 0.06 * S, scale = (S - 2 * pad) / Math.max(maxX - minX, maxY - minY, 1e-6);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const zb = new Float32Array(S * S).fill(Infinity);
  // A light from the viewer plus one from above left, so faces turned away still show their shape.
  const L1 = d.map(v => -v), L2 = norm(up.map((v, i) => v - 0.6 * r[i] - 0.5 * d[i]));
  for (const m of meshes) {
    const T = m.tri, n = T.length / 9;
    for (let t = 0; t < n; t++) {
      const o = t * 9;
      const a = [T[o], T[o + 1], T[o + 2]], b = [T[o + 3], T[o + 4], T[o + 5]], c = [T[o + 6], T[o + 7], T[o + 8]];
      const nrm = norm(cross(b.map((v, i) => v - a[i]), c.map((v, i) => v - a[i])));
      // Both sides lit (scans and CAD exports do not always agree on which way faces point).
      const shade = 0.22 + 0.5 * Math.abs(dot(nrm, L1)) + 0.33 * Math.abs(dot(nrm, L2));
      const col = m.colors ? [m.colors[t * 3], m.colors[t * 3 + 1], m.colors[t * 3 + 2]] : m.color;
      const P = [a, b, c].map(p => [ox + S / 2 + (dot(p, r) - cx) * scale, oy + S / 2 - (dot(p, up) - cy) * scale, dot(p, d)]);
      const x0 = Math.max(ox, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), x1 = Math.min(ox + S - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
      const y0 = Math.max(oy, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))), y1 = Math.min(oy + S - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
      if (x0 > x1 || y0 > y1) continue;
      const area = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
      if (Math.abs(area) < 1e-9) continue;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((P[1][0] - px) * (P[2][1] - py) - (P[2][0] - px) * (P[1][1] - py)) / area;
        const w1 = ((P[2][0] - px) * (P[0][1] - py) - (P[0][0] - px) * (P[2][1] - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * P[0][2] + w1 * P[1][2] + w2 * P[2][2];
        const zi = (y - oy) * S + (x - ox);
        if (z >= zb[zi]) continue;
        zb[zi] = z;
        const k = (y * W + x) * 3;
        img[k] = Math.min(255, col[0] * shade); img[k + 1] = Math.min(255, col[1] * shade); img[k + 2] = Math.min(255, col[2] * shade);
      }
    }
  }
  // Outline where the part meets the background, so thin teeth and holes stand out.
  for (let y = oy + 1; y < oy + S - 1; y++) for (let x = ox + 1; x < ox + S - 1; x++) {
    const zi = (y - oy) * S + (x - ox), inside = zb[zi] !== Infinity;
    if (!inside) continue;
    const edge = zb[zi - 1] === Infinity || zb[zi + 1] === Infinity || zb[zi - S] === Infinity || zb[zi + S] === Infinity;
    if (edge) { const k = (y * W + x) * 3; img[k] = 40; img[k + 1] = 44; img[k + 2] = 52; }
  }
}

// Four views in a 2x2 grid; returns a PNG buffer.
function render(meshes, { size = 900, box } = {}) {
  const S = Math.floor(size / 2), W = S * 2, H = S * 2;
  const img = Buffer.alloc(W * H * 3);
  for (let i = 0; i < img.length; i += 3) { img[i] = 238; img[i + 1] = 240; img[i + 2] = 243; }
  const bx = box || boxOf(meshes[0].tri);
  const order = ['iso', 'top', 'front', 'right'];
  order.forEach((v, i) => drawView(img, W, (i % 2) * S, Math.floor(i / 2) * S, S, meshes, VIEWS[v], bx));
  // Thin lines between the views.
  for (let x = 0; x < W; x++) for (const y of [S - 1, S]) { const k = (y * W + x) * 3; img[k] = img[k + 1] = img[k + 2] = 200; }
  for (let y = 0; y < H; y++) for (const x of [S - 1, S]) { const k = (y * W + x) * 3; img[k] = img[k + 1] = img[k + 2] = 200; }
  return png(W, H, img);
}

// ---------- distance from points to a mesh ----------
// Closest point on triangle o of T to p (Ericson, Real-Time Collision Detection 5.1.5): writes it to q, returns
// the squared distance.
function pointTri(p, T, o, q = [0, 0, 0]) {
  const ax = T[o], ay = T[o + 1], az = T[o + 2], bx = T[o + 3], by = T[o + 4], bz = T[o + 5], cx = T[o + 6], cy = T[o + 7], cz = T[o + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = p[0] - ax, apy = p[1] - ay, apz = p[2] - az;
  const at = (x, y, z) => { q[0] = x; q[1] = y; q[2] = z; const dx = p[0] - x, dy = p[1] - y, dz = p[2] - z; return dx * dx + dy * dy + dz * dz; };
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return at(ax, ay, az);
  const bpx = p[0] - bx, bpy = p[1] - by, bpz = p[2] - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return at(bx, by, bz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return at(ax + v * abx, ay + v * aby, az + v * abz); }
  const cpx = p[0] - cx, cpy = p[1] - cy, cpz = p[2] - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return at(cx, cy, cz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return at(ax + w * acx, ay + w * acy, az + w * acz); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return at(bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz)); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return at(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w);
}

// A grid of triangles for nearest-distance queries.
function makeIndex(T) {
  const bx = boxOf(T), n = T.length / 9;
  // finer cells for a mesh of many triangles (a 340,000-triangle scan had about a hundred in each coarse cell)
  const cell = Math.max(Math.max(...bx.size) / (n > 100000 ? 128 : n > 20000 ? 80 : 48), 0.25);
  const dims = bx.size.map(s => Math.max(1, Math.ceil(s / cell) + 1));
  const cells = new Map();
  const key = (i, j, k) => (i * dims[1] + j) * dims[2] + k;
  for (let t = 0; t < n; t++) {
    const o = t * 9; const lo = [0, 0, 0], hi = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const v = [T[o + a], T[o + 3 + a], T[o + 6 + a]];
      lo[a] = Math.max(0, Math.floor((Math.min(...v) - bx.min[a]) / cell)); hi[a] = Math.min(dims[a] - 1, Math.floor((Math.max(...v) - bx.min[a]) / cell));
    }
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) {
      const kk = key(i, j, k); let l = cells.get(kk); if (!l) cells.set(kk, l = []); l.push(o);
    }
  }
  return { T, bx, cell, dims, cells, key };
}
// The rims of holes in a mesh: edges that only one triangle uses, as points every 0.25 mm in a 1 mm grid. null when
// the mesh is closed.
function openRims(T) {
  const q = v => Math.round(v * 1e4), vk = i => `${q(T[i])},${q(T[i + 1])},${q(T[i + 2])}`;
  const E = new Map();
  for (let o = 0; o < T.length; o += 9) {
    const k = [vk(o), vk(o + 3), vk(o + 6)];
    for (let e = 0; e < 3; e++) { const a = k[e], b = k[(e + 1) % 3], key = a < b ? a + '|' + b : b + '|' + a; const v = E.get(key); if (v) v[0]++; else E.set(key, [1, o + e * 3, o + ((e + 1) % 3) * 3]); }
  }
  // A mesh whose triangles do not share their corners (each written on its own, with rounding) is all "rims": that
  // says nothing about holes, so nothing is skipped then.
  let open = 0; for (const v of E.values()) if (v[0] === 1) open++;
  if (open > 0.02 * E.size) return null;
  const g = new Map(); let n = 0;
  for (const [c, i, j] of E.values()) {
    if (c !== 1) continue;
    const len = Math.hypot(T[j] - T[i], T[j + 1] - T[i + 1], T[j + 2] - T[i + 2]), m = Math.max(1, Math.ceil(len / 0.25));
    for (let s = 0; s <= m; s++) {
      const p = [0, 1, 2].map(a => T[i + a] + (T[j + a] - T[i + a]) * s / m), k = p.map(Math.floor).join(',');
      let l = g.get(k); if (!l) g.set(k, l = []); l.push(p); n++;
    }
  }
  return n ? g : null;
}
// 2.69: a mesh's volume (mm³, from its triangles' signed volumes) and its share of open edges (0 = closed). The
// volume means something only when the mesh is closed or nearly so.
function meshVolume(T) {
  let v = 0;
  for (let o = 0; o < T.length; o += 9) v += (T[o] * (T[o + 4] * T[o + 8] - T[o + 5] * T[o + 7]) - T[o + 1] * (T[o + 3] * T[o + 8] - T[o + 5] * T[o + 6]) + T[o + 2] * (T[o + 3] * T[o + 7] - T[o + 4] * T[o + 6])) / 6;
  const q = x => Math.round(x * 1e4), vk = i => `${q(T[i])},${q(T[i + 1])},${q(T[i + 2])}`, E = new Map();
  for (let o = 0; o < T.length; o += 9) { const k = [vk(o), vk(o + 3), vk(o + 6)]; for (let e = 0; e < 3; e++) { const a = k[e], b = k[(e + 1) % 3], key = a < b ? a + '|' + b : b + '|' + a; E.set(key, (E.get(key) || 0) + 1); } }
  let open = 0; for (const c of E.values()) if (c === 1) open++;
  return { volume: Math.abs(v), open: E.size ? open / E.size : 1 };
}
function nearRim(g, p, r) {
  const c = p.map(Math.floor);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    const l = g.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`); if (!l) continue;
    for (const q of l) if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) <= r) return true;
  }
  return false;
}
// The whole model shifted along one axis against the scan, both in the scan's own frame: about the same size along
// that axis (within 1 mm and 5 %), both ends off by more than 1 mm the same way. Otherwise null.
function shiftOf(bm, bs) {
  let best = null;
  for (let k = 0; k < 3; k++) {
    const lo = bm.min[k] - bs.min[k], hi = bm.max[k] - bs.max[k];
    if (Math.abs(lo - hi) > Math.max(1, 0.05 * bs.size[k]) || Math.sign(lo) !== Math.sign(hi)) continue;
    const by = (lo + hi) / 2;
    if (Math.abs(by) < 1 || Math.min(Math.abs(lo), Math.abs(hi)) < 0.7) continue;
    if (!best || Math.abs(by) > Math.abs(best.by)) best = { axis: 'xyz'[k], by, m: [bm.min[k], bm.max[k]], s: [bs.min[k], bs.max[k]] };
  }
  // every axis must otherwise fit (a model of another size is not "shifted")
  if (best) for (let k = 0; k < 3; k++) if ('xyz'[k] !== best.axis && Math.abs(bm.size[k] - bs.size[k]) > Math.max(1.5, 0.05 * bs.size[k])) return null;
  return best;
}
function nearest(ix, p, limit = Infinity, out = null) {
  const { bx, cell, dims, cells, key, T } = ix;
  const q = [0, 0, 0];
  // A point outside the grid starts at the grid cell nearest to it (2.50: before, the rings were walked through empty
  // space, which took minutes for a model far from the scan and could end without an answer).
  const c = [0, 1, 2].map(a => Math.max(0, Math.min(dims[a] - 1, Math.floor((p[a] - bx.min[a]) / cell))));
  // how far outside the grid the point lies: everything in the grid is at least that far away, whatever the ring
  let gap2 = 0; for (let a = 0; a < 3; a++) { const g = Math.max(bx.min[a] - p[a], p[a] - bx.max[a], 0); gap2 += g * g; }
  if (gap2 > limit * limit) return Infinity;
  let best = Infinity;
  const maxR = Math.max(...dims) + 2;
  for (let r = 0; r <= maxR; r++) {
    // only the shell of the cube at distance r (walking the whole cube for every ring cost r^4 in all)
    const visit = (i, j, k) => {
      const l = cells.get(key(i, j, k)); if (!l) return;
      for (const o of l) { const d = pointTri(p, T, o, q); if (d < best) { best = d; if (out) { out[0] = q[0]; out[1] = q[1]; out[2] = q[2]; } } }
    };
    const i0 = Math.max(0, c[0] - r), i1 = Math.min(dims[0] - 1, c[0] + r), j0 = Math.max(0, c[1] - r), j1 = Math.min(dims[1] - 1, c[1] + r), k0 = Math.max(0, c[2] - r), k1 = Math.min(dims[2] - 1, c[2] + r);
    for (let i = i0; i <= i1; i++) {
      const ei = Math.abs(i - c[0]) === r;
      for (let j = j0; j <= j1; j++) {
        if (ei || Math.abs(j - c[1]) === r) { for (let k = k0; k <= k1; k++) visit(i, j, k); }
        else { if (c[2] - r >= 0) visit(i, j, c[2] - r); if (r > 0 && c[2] + r <= dims[2] - 1) visit(i, j, c[2] + r); }
      }
    }
    // Anything in ring r+1 is at least r*cell away.
    if (best !== Infinity && best <= (r * cell) * (r * cell) + gap2) break;
    if (r * cell > limit) break;
  }
  return Math.sqrt(best);
}

// Sample points on a mesh: triangle centres and corners, at most max points, spread evenly.
// Points spread evenly over the surface BY AREA (2.52). Until 2.51 this was the centre of every Nth triangle: a CAD
// model's big flat face is two triangles and a small round is hundreds, so a few mm² of rounded edge counted for
// more than a whole face (adding correct rounds made the match look worse). Each point carries its triangle (p[3]).
// The same mesh always gives the same points.
function samples(T, max) {
  const n = T.length / 9, pts = [];
  if (!n) return pts;
  const cum = new Float64Array(n); let A = 0;
  for (let t = 0; t < n; t++) {
    const o = t * 9, ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
    A += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; cum[t] = A;
  }
  if (!(A > 0)) return pts;
  const m = Math.min(max, Math.max(n, 2000));
  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  let t = 0;
  for (let i = 0; i < m; i++) {
    const at = (i + 0.5) * A / m; while (t < n - 1 && cum[t] < at) t++;
    let u = halton(i + 1, 2), v = halton(i + 1, 3); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const o = t * 9, w = 1 - u - v;
    pts.push([w * T[o] + u * T[o + 3] + v * T[o + 6], w * T[o + 1] + u * T[o + 4] + v * T[o + 7], w * T[o + 2] + u * T[o + 5] + v * T[o + 8], t]);
  }
  return pts;
}

// The centre of every Nth triangle: what the line-up pairs with the scan (edges and holes, where a mesh has its
// small triangles, are what holds a part in place; evenly spread points on big flat faces let it slide).
function centres(T, max) {
  const n = T.length / 9, pts = [], step = Math.max(1, Math.ceil(n / max));
  for (let t = 0; t < n; t += step) { const o = t * 9; pts.push([(T[o] + T[o + 3] + T[o + 6]) / 3, (T[o + 1] + T[o + 4] + T[o + 7]) / 3, (T[o + 2] + T[o + 5] + T[o + 8]) / 3]); }
  return pts;
}

// ---------- lining the model up with the scan ----------
// Models often build the part at the origin while the scan lies elsewhere (or tilted). Try the files as they are,
// then the model turned onto the scan's own axes (each proper turn of the axes), then refine by matching closest
// points (ICP). Returns { R, t, moved } that maps model points onto the scan: p' = R p + t.
function apply(R, t, p) { return [0, 1, 2].map(i => R[i][0] * p[0] + R[i][1] * p[1] + R[i][2] * p[2] + t[i]); }
function moveMesh(T, R, t) { const out = new Float32Array(T.length); for (let i = 0; i < T.length; i += 3) { const q = apply(R, t, [T[i], T[i + 1], T[i + 2]]); out[i] = q[0]; out[i + 1] = q[1]; out[i + 2] = q[2]; } return out; }
function median(a) { const s = Float64Array.from(a).sort(); return s[Math.floor(s.length / 2)] || 0; }
function bestRotation(P, Q) {
  // Kabsch with a 3x3 SVD done through Jacobi on H^T H (good enough for these sizes).
  const n = P.length, cp = [0, 0, 0], cq = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cp[k] += P[i][k] / n; cq[k] += Q[i][k] / n; }
  const H = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) H[a][b] += (P[i][a] - cp[a]) * (Q[i][b] - cq[b]);
  // Polar decomposition by iteration: R = H^T (H H^T)^(-1/2) approximated with Newton steps on the rotation.
  let X = [[H[0][0], H[1][0], H[2][0]], [H[0][1], H[1][1], H[2][1]], [H[0][2], H[1][2], H[2][2]]];
  for (let it = 0; it < 40; it++) {
    const det = X[0][0] * (X[1][1] * X[2][2] - X[1][2] * X[2][1]) - X[0][1] * (X[1][0] * X[2][2] - X[1][2] * X[2][0]) + X[0][2] * (X[1][0] * X[2][1] - X[1][1] * X[2][0]);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    const inv = [
      [(X[1][1] * X[2][2] - X[1][2] * X[2][1]) / det, (X[0][2] * X[2][1] - X[0][1] * X[2][2]) / det, (X[0][1] * X[1][2] - X[0][2] * X[1][1]) / det],
      [(X[1][2] * X[2][0] - X[1][0] * X[2][2]) / det, (X[0][0] * X[2][2] - X[0][2] * X[2][0]) / det, (X[0][2] * X[1][0] - X[0][0] * X[1][2]) / det],
      [(X[1][0] * X[2][1] - X[1][1] * X[2][0]) / det, (X[0][1] * X[2][0] - X[0][0] * X[2][1]) / det, (X[0][0] * X[1][1] - X[0][1] * X[1][0]) / det]];
    X = X.map((r, i) => r.map((v, j) => 0.5 * (v + inv[j][i])));
  }
  const det = X[0][0] * (X[1][1] * X[2][2] - X[1][2] * X[2][1]) - X[0][1] * (X[1][0] * X[2][2] - X[1][2] * X[2][0]) + X[0][2] * (X[1][0] * X[2][1] - X[1][1] * X[2][0]);
  if (det < 0) return null;   // a mirror: keep the current turn
  const t = [0, 1, 2].map(i => cq[i] - (X[i][0] * cp[0] + X[i][1] * cp[1] + X[i][2] * cp[2]));
  return { R: X, t };
}
function align(M, Sc, ixS) {
  const pts = centres(M, 1500);
  // far is far: beyond this the search stops (searching every far point to the end took minutes on a big scan)
  const FAR = 0.15 * Math.max(...boxOf(Sc).size);
  const score = (R, t) => median(pts.map(p => nearest(ixS, apply(R, t, p), FAR)));
  const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const cands = [{ R: I, t: [0, 0, 0] }];
  // 2.51: the model is built in the part's own axes (the ones find_features and part_sketches give): the scan's
  // frame is then where the model belongs, exactly, however the scan lies in its file.
  const ps = Sc.length / 9 > 20 ? partAxes(Sc) : null;
  if (ps && turnOf(ps, Sc) > 0) cands.push({ R: [0, 1, 2].map(i => [0, 1, 2].map(j => ps.axes[j][i])), t: ps.centre.slice(), own: true });
  const om = ownAxes(M), os = ownAxes(Sc);
  if (om && os) {
    // R maps model axes onto scan axes, with each sign flip that keeps it a proper turn.
    for (const sg of [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]) {
      const R = [0, 1, 2].map(i => [0, 1, 2].map(j => os.axes[0][i] * sg[0] * om.axes[0][j] + os.axes[1][i] * sg[1] * om.axes[1][j] + os.axes[2][i] * sg[2] * om.axes[2][j]));
      cands.push({ R, t: [0, 1, 2].map(i => os.centre[i] - (R[i][0] * om.centre[0] + R[i][1] * om.centre[1] + R[i][2] * om.centre[2])) });
    }
    const bm = boxOf(M), bs = boxOf(Sc);
    cands.push({ R: I, t: bs.centre.map((v, i) => v - bm.centre[i]) });
  }
  let best = null;
  for (const c of cands) {
    let { R, t } = c, s0 = score(R, t);
    // 2.52: a model built from the sketches sits in the scan's own frame exactly. Fitting it again by its closest
    // points only shifts it toward whatever the model still lacks (the score moved by several points from one
    // build to the next), so when it already lies on the scan there, that pose is used as it is.
    if (c.own && s0 < Math.max(0.5, 0.005 * Math.max(...boxOf(Sc).size))) { best = { R, t, s: s0, own: true }; break; }
    if (c === cands[0] && s0 < 0.3) { best = { R, t, s: s0, own: false }; break; }   // built in the file's own place: the same holds
    // ICP: pair each model point with its closest scan point, find the turn and shift, repeat.
    for (let it = 0; it < 25; it++) {
      const P = [], Q = [], q = [0, 0, 0];
      for (const p of pts) { const m = apply(R, t, p), d = nearest(ixS, m, Math.min(FAR, Math.max(2, 3 * s0)), q); if (d < Math.max(2, 3 * s0)) { P.push(m); Q.push(q.slice()); } }
      if (P.length < 20) break;
      const st = bestRotation(P, Q); if (!st) break;
      const R2 = st.R.map(r => [0, 1, 2].map(j => r[0] * R[0][j] + r[1] * R[1][j] + r[2] * R[2][j]));
      const t2 = apply(st.R, st.t, t);
      const s1 = score(R2, t2);
      if (s1 >= s0 - 1e-4) { if (s1 < s0) { R = R2; t = t2; s0 = s1; } break; }
      R = R2; t = t2; s0 = s1;
    }
    if (!best || s0 < best.s) best = { R, t, s: s0, own: !!c.own };
    if (c === cands[0] && s0 < 0.05) break;   // already in place
    if (c.own && s0 < Math.max(0.5, 0.005 * Math.max(...boxOf(Sc).size))) break;   // built in the part's own axes: it fits there
  }
  const moved = best.t.some(v => Math.abs(v) > 0.01) || best.R.some((r, i) => r.some((v, j) => Math.abs(v - (i === j ? 1 : 0)) > 1e-4));
  return { ...best, moved };
}

// 2.143, for the 3D viewer (lib/partview.js): the model laid onto the scan as compare() does it, and how far off it then
// lies (the middle distance).
// A part written in squared axes, back in the frame it was built in (D transposed; about the middle of its box when
// the file says so).
function unturn(M, turn) {
  const Rt = [0, 1, 2].map(i => [0, 1, 2].map(j => turn[j][i]));
  if (!turn.mid) return moveMesh(M, Rt, [0, 0, 0]);
  const b = boxOf(M), c = [0, 1, 2].map(k => (b.min[k] + b.max[k]) / 2);
  return moveMesh(M, Rt, [0, 1, 2].map(i => c[i] - (Rt[i][0] * c[0] + Rt[i][1] * c[1] + Rt[i][2] * c[2])));
}
function place(M, Sc, turn) {
  const M0 = turn ? unturn(M, turn) : M, al = align(M0, Sc, makeIndex(Sc));
  return { tri: al.moved ? moveMesh(M0, al.R, al.t) : M0, off: al.s };
}

const fmt = n => (Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2));
// Green on the scan, yellow close, orange off, red far; the limits grow with a rough scan's tolerance.
const bands = (tol = 0.1) => [tol, Math.max(0.3, 2 * tol), Math.max(1, 4 * tol)];
const colorFor = (d, tol) => { const b = bands(tol); return d <= b[0] ? [70, 170, 90] : d <= b[1] ? [235, 200, 60] : d <= b[2] ? [240, 140, 50] : [215, 60, 60]; };

// Places that are off: points over the limit, put in 2 mm cells and joined with touching cells into areas;
// the biggest areas are listed with their extent.
function hotspots(points, dists, over, cellMm = 2) {
  const g = new Map();
  points.forEach((p, i) => {
    if (dists[i] <= over) return;
    const c = p.slice(0, 3).map(v => Math.floor(v / cellMm)), k = c.join(',');
    let e = g.get(k); if (!e) g.set(k, e = { c, pts: [] });
    e.pts.push(i);
  });
  const seen = new Set(), areas = [];
  for (const [k0, e0] of g) {
    if (seen.has(k0)) continue;
    const stack = [e0]; seen.add(k0);
    const a = { n: 0, max: 0, min3: [Infinity, Infinity, Infinity], max3: [-Infinity, -Infinity, -Infinity] };
    while (stack.length) {
      const e = stack.pop();
      for (const i of e.pts) { a.n++; if (dists[i] > a.max) a.max = dists[i]; for (let k = 0; k < 3; k++) { a.min3[k] = Math.min(a.min3[k], points[i][k]); a.max3[k] = Math.max(a.max3[k], points[i][k]); } }
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const k = [e.c[0] + dx, e.c[1] + dy, e.c[2] + dz].join(',');
        if (!seen.has(k) && g.has(k)) { seen.add(k); stack.push(g.get(k)); }
      }
    }
    if (a.n >= 3) areas.push(a);
  }
  return areas.sort((a, b) => b.n * b.max - a.n * a.max).slice(0, 6);
}
const span = a => [0, 1, 2].map(k => `${'xyz'[k]} ${fmt(a.min3[k])}${a.max3[k] - a.min3[k] > 0.05 ? ` to ${fmt(a.max3[k])}` : ''}`).join(', ');

function stats(d, tol = 0.1) {
  const s = Float64Array.from(d).sort(), n = s.length || 1;
  const within = lim => (100 * d.filter(x => x <= lim).length / n);
  return { mean: d.reduce((a, b) => a + b, 0) / n, p95: s[Math.floor(0.95 * (n - 1))] || 0, max: s[n - 1] || 0, w01: within(tol), w03: within(Math.max(0.3, 2 * tol)), w05: within(0.5), w10: within(1) };
}

// 2.45: how rough the scan itself is. Around up to 3,000 places, fit a plane through the scan's corners within a
// small ball and take the spread from it; the median is the noise (edges and curves are fewer and fall out of it).
// A CAD export has too few corners per ball and gives 0. (Seen on the test PC: a plate scan with ±0.2-0.5 mm noise made a
// right model read "45% within 0.1 mm", and Qwen spent its time analysing the noise instead of exporting.)
function smallestEig(C) {
  const [a, b, c, d, e, f] = [C[0][0], C[1][1], C[2][2], C[0][1], C[1][2], C[0][2]];
  const p1 = d * d + e * e + f * f, q = (a + b + c) / 3;
  if (p1 < 1e-18) return Math.min(a, b, c);
  const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1, p = Math.sqrt(p2 / 6);
  const B = [[a - q, d, f], [d, b - q, e], [f, e, c - q]].map(r => r.map(x => x / p));
  const det = B[0][0] * (B[1][1] * B[2][2] - B[1][2] * B[2][1]) - B[0][1] * (B[1][0] * B[2][2] - B[1][2] * B[2][0]) + B[0][2] * (B[1][0] * B[2][1] - B[1][1] * B[2][0]);
  const phi = Math.acos(Math.max(-1, Math.min(1, det / 2))) / 3;
  return q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
}
// 2.130: a mesh that came out of a CAD program has no noise. Its flat faces are cut into triangles that lie in exactly one
// plane with a neighbour (81 to 100 % of the surface of 19 CAD meshes, at most 53 % of 17 scans). Its
// long, thin triangles read as up to 2.3 mm of noise, and the model was told to round the sizes of a clean part.
function fromCad(T) {
  const nt = T.length / 9, edges = new Map(), at = o => `${T[o]},${T[o + 1]},${T[o + 2]}`, N = [], flat = new Uint8Array(nt), area = new Float64Array(nt);
  let total = 0, inPlane = 0;
  for (let t = 0; t < nt; t++) {
    const o = t * 9, c = cross([T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]]), l = Math.hypot(...c) || 1;
    N.push(c.map(x => x / l)); total += area[t] = l / 2;
    const p = [at(o), at(o + 3), at(o + 6)];
    for (let i = 0; i < 3; i++) {
      const a = p[i], b = p[(i + 1) % 3], k = a < b ? `${a}|${b}` : `${b}|${a}`, q = edges.get(k);
      if (q === undefined) edges.set(k, t);
      else if (N[t][0] * N[q][0] + N[t][1] * N[q][1] + N[t][2] * N[q][2] > 1 - 1e-7) flat[t] = flat[q] = 1;
    }
  }
  for (let t = 0; t < nt; t++) if (flat[t]) inPlane += area[t];
  return inPlane > 0.75 * total;
}
function scanNoise(T) {
  const nt = T.length / 9; if (nt < 1000) return 0;
  if (nt < 100000 && fromCad(T)) return 0;                 // (with more triangles than that they are short, and read right)
  // Triangle centres and normals; a ball three typical edges wide; only triangles facing the same way count (so a
  // thin wall's other side is not taken for noise).
  const C = new Float64Array(nt * 3), N = new Float64Array(nt * 3), el = [];
  for (let t = 0; t < nt; t++) {
    const o = t * 9, u = [T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], v = [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]];
    const c = cross(u, v), l = Math.hypot(...c) || 1;
    for (let k = 0; k < 3; k++) { C[t * 3 + k] = (T[o + k] + T[o + 3 + k] + T[o + 6 + k]) / 3; N[t * 3 + k] = c[k] / l; }
    if (t % Math.max(1, Math.floor(nt / 2000)) === 0) el.push(Math.hypot(...u));
  }
  const R = 2.5 * median(el), g = new Map(), key = (x, y, z) => `${Math.floor(x / R)},${Math.floor(y / R)},${Math.floor(z / R)}`;
  if (!(R > 0)) return 0;
  for (let t = 0; t < nt; t++) { const k = key(C[t * 3], C[t * 3 + 1], C[t * 3 + 2]); let a = g.get(k); if (!a) g.set(k, a = []); a.push(t); }
  // Places picked by area, so many tiny triangles in one corner do not outvote the big faces.
  const area = new Float64Array(nt); let total = 0;
  for (let t = 0; t < nt; t++) { const o = t * 9; total += area[t] = Math.hypot(...cross([T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]])) / 2; }
  const picks = []; let acc = 0, next = total / 6000;
  for (let t = 0; t < nt && picks.length < 3000; t++) { acc += area[t]; if (acc >= next) { picks.push(t); next += total / 3000; } }
  const out = [];
  for (const s of picks) {
    const p = [C[s * 3], C[s * 3 + 1], C[s * 3 + 2]], c0 = p.map(v => Math.floor(v / R)), pts = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const a = g.get(`${c0[0] + dx},${c0[1] + dy},${c0[2] + dz}`); if (!a) continue;
      for (const t of a) {
        if ((C[t * 3] - p[0]) ** 2 + (C[t * 3 + 1] - p[1]) ** 2 + (C[t * 3 + 2] - p[2]) ** 2 > R * R) continue;
        if (Math.abs(N[t * 3] * N[s * 3] + N[t * 3 + 1] * N[s * 3 + 1] + N[t * 3 + 2] * N[s * 3 + 2]) < 0.5) continue;
        // Only near this triangle's own plane (a thin wall's other side, whichever way its faces point, is not noise).
        if (Math.abs((C[t * 3] - p[0]) * N[s * 3] + (C[t * 3 + 1] - p[1]) * N[s * 3 + 1] + (C[t * 3 + 2] - p[2]) * N[s * 3 + 2]) > R / 2) continue;
        for (let k = 0; k < 3; k++) pts.push([T[t * 9 + k * 3], T[t * 9 + k * 3 + 1], T[t * 9 + k * 3 + 2]]);
      }
    }
    if (pts.length < 18) continue;
    const m = [0, 1, 2].map(k => pts.reduce((sum, q) => sum + q[k], 0) / pts.length), M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const q of pts) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[r][c] += (q[r] - m[r]) * (q[c] - m[c]) / pts.length;
    out.push(Math.sqrt(Math.max(0, smallestEig(M))));
  }
  return out.length >= 50 ? median(out) : 0;
}

// 2.54: how much of a scan's surface part_sketches' pieces and cuts cover (scan file -> share), so that the comparison
// knows when a model is as close as those sketches get.
// Tests only (see agent.js OAK_OFF): open = judge model surface over holes in the scan too, stuck = no NEARLY THERE / NO CLOSER,
// shift = no WHOLE MODEL IS ... TOO HIGH line.
const OFF = new Set(String(process.env.OAK_OFF || '').split(',').map(x => x.trim()).filter(Boolean));
const sketched = new Map();
// 2.58: the last part_sketches answer per scan, so Oakbloom can build the pieces itself when the model made no part.
const sketchData = new Map();
const sketchesOf = f => sketchData.get(f) || null;
// 2.56: the last comparison with each scan ({ w03, n }), so a model that keeps changing one place without getting closer is told to finish.
const compared = new Map();
// 2.123: Oakbloom's own builds write the part in exactly squared axes, a fraction of a degree off the scan's own frame.
// That small turn (D: a point p of the scan's frame lies at D p in the file) stands in the STL's 80 free bytes.
function stlTurn(file) {
  try {
    if (path.extname(file).toLowerCase() !== '.stl') return null;
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(80); fs.readSync(fd, b, 0, 80, 0); fs.closeSync(fd);
    const tag = b.toString('latin1', 0, 8);
    if (tag !== 'OAKTURN1' && tag !== 'OAKTURN2') return null;
    const d = []; for (let k = 0; k < 9; k++) d.push(b.readDoubleLE(8 + 8 * k));
    if (!d.every(Number.isFinite)) return null;
    const D = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)];
    D.mid = tag === 'OAKTURN2';                              // 2.203: the turn is about the middle of the part's box, not the file's origin
    return D;
  } catch { return null; }
}
// 2.161: a mesh without the closed shells that lie INSIDE its biggest shell (hollows sealed inside the part: a file
// made for printing holds thin ones; no scan sees them and no build makes them, yet they counted as surface the build
// had missed: belt idler 75 % for a build that is 98 % right). The same rule as oak_skin.inner_shells.
function outerOnly(T) {
  try {
    const n = T.length / 9; if (n < 8 || n > 400000 || String(process.env.OAK_OFF || '').split(',').includes('innershells')) return T;
    const ids = new Map(), F = new Int32Array(n * 3); let nv = 0;
    for (let i = 0; i < n * 3; i++) { const k = Math.round(T[i * 3] * 1e4) + ',' + Math.round(T[i * 3 + 1] * 1e4) + ',' + Math.round(T[i * 3 + 2] * 1e4); let v = ids.get(k); if (v === undefined) { v = nv++; ids.set(k, v); } F[i] = v; }
    const par = new Int32Array(nv); for (let i = 0; i < nv; i++) par[i] = i;
    const find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    for (let t = 0; t < n; t++) { const a = find(F[t * 3]); for (let c = 1; c < 3; c++) { const b = find(F[t * 3 + c]); if (b !== a) par[b] = a; } }
    const sh = new Map(), of = new Int32Array(n);
    for (let t = 0; t < n; t++) {
      const r = find(F[t * 3]); let s = sh.get(r); if (!s) { s = { id: sh.size, v: 0, n: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], tris: [] }; sh.set(r, s); }
      const o = t * 9, [ax, ay, az, bx, by, bz, cx, cy, cz] = [T[o], T[o + 1], T[o + 2], T[o + 3], T[o + 4], T[o + 5], T[o + 6], T[o + 7], T[o + 8]];
      s.v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx); s.n++; s.tris.push(t); of[t] = s.id;
      for (let k = 0; k < 9; k++) { const x = T[o + k], j = k % 3; if (x < s.lo[j]) s.lo[j] = x; if (x > s.hi[j]) s.hi[j] = x; }
    }
    if (sh.size < 2 || sh.size > 500) return T;
    const all = [...sh.values()], big = all.reduce((a, b) => (Math.abs(b.v) > Math.abs(a.v) ? b : a));
    const ed = new Map(); let odd = 0;   // (the biggest must be closed for "inside" to mean anything: every edge twice)
    for (const t of big.tris) for (let c = 0; c < 3; c++) { const a = F[t * 3 + c], b = F[t * 3 + (c + 1) % 3], k = a < b ? a * nv + b : b * nv + a; ed.set(k, (ed.get(k) || 0) + 1); }
    for (const c of ed.values()) if (c !== 2) odd++;
    if (odd > 0.002 * ed.size) return T;
    const inside = (px, py, pz) => {    // a ray up from the point: an odd count of the biggest's triangles above it
      const x = px + 1.37e-5, y = py + 2.11e-5; let cnt = 0;
      for (const t of big.tris) {
        const o = t * 9, ax = T[o], ay = T[o + 1], bx = T[o + 3], by = T[o + 4], cx = T[o + 6], cy = T[o + 7];
        const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(den) < 1e-12) continue;
        const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, w = 1 - u - v;
        if (u >= 0 && v >= 0 && w >= 0 && u * T[o + 2] + v * T[o + 5] + w * T[o + 8] > pz) cnt++;
      }
      return cnt % 2 === 1;
    };
    const drop = new Set(), others = [];
    for (const s of all) {
      if (s === big) continue;
      // 2.164: a second part in the file (at least 15 % of the biggest, not within its box) is not this part's surface either
      if (Math.abs(s.v) >= 0.15 * Math.abs(big.v) && [0, 1, 2].some(j => s.lo[j] < big.lo[j] - 0.5 || s.hi[j] > big.hi[j] + 0.5) && !String(process.env.OAK_OFF || '').split(',').includes('otherparts')) { drop.add(s.id); others.push(s); continue; }
      if ([0, 1, 2].some(j => s.lo[j] < big.lo[j] - 1e-6 || s.hi[j] > big.hi[j] + 1e-6)) continue;
      let ok = true;
      for (let q = 0; q < 5 && ok; q++) { const o = s.tris[Math.floor(q * (s.n - 1) / 4)] * 9; ok = inside((T[o] + T[o + 3] + T[o + 6]) / 3, (T[o + 1] + T[o + 4] + T[o + 7]) / 3, (T[o + 2] + T[o + 5] + T[o + 8]) / 3); }
      if (ok) drop.add(s.id);
    }
    for (const s of all) if (s !== big && !drop.has(s.id) && others.some(o => [0, 1, 2].every(j => s.lo[j] >= o.lo[j] - 1e-6 && s.hi[j] <= o.hi[j] + 1e-6))) drop.add(s.id);   // (what lies within a second part goes with it)
    if (!drop.size) return T;
    let m = 0; for (let t = 0; t < n; t++) if (!drop.has(of[t])) m++;
    const out = new Float32Array(m * 9); let w = 0;
    for (let t = 0; t < n; t++) if (!drop.has(of[t])) { out.set(T.subarray(t * 9, t * 9 + 9), w); w += 9; }
    return out;
  } catch { return T; }
}
function compare(modelFile, scanFile, opts = {}) {
  const Sc = outerOnly(readMesh(scanFile)), turn = stlTurn(modelFile);
  // (the part back in the frame it was built in: D transposed)
  const M0 = turn ? unturn(readMesh(modelFile), turn) : readMesh(modelFile);
  const ixS = makeIndex(Sc);
  // 2.44: line the model up with the scan first (a model built at the origin is still compared fairly).
  const al = align(M0, Sc, ixS);
  const M = al.moved ? moveMesh(M0, al.R, al.t) : M0;
  const bm = boxOf(M0), bs = boxOf(Sc);
  const ixM = makeIndex(M);
  // Scan -> model: where the scan has something the model does not (or not in the same place).
  const ps = samples(Sc, 60000);
  const ds = ps.map(p => nearest(ixM, p));
  // Model -> scan: surfaces in the model that the scan does not have (an invented hole or wall).
  const pm0 = samples(M, 30000);
  const dm0 = pm0.map(p => nearest(ixS, p));
  // 2.56: where the scan file itself has a hole (no surface), the model's surface there has nothing to lie on and was
  // listed as "not in the scan" (gear: the keyway walls in the middle of the bore, up to 1.9 mm, in every run). A model
  // point far from the scan whose nearest scan point is on the rim of such a hole is not judged.
  const rim = OFF.has('open') ? null : openRims(Sc), unjudged = [];
  const pm = [], dm = [];
  pm0.forEach((p, i) => {
    if (rim && dm0[i] > 0.3) { const at = [0, 0, 0]; nearest(ixS, p, Infinity, at); if (nearRim(rim, at, 0.6)) { unjudged.push(p); return; } }
    pm.push(p); dm.push(dm0[i]);
  });
  // How close counts as "on the scan": 0.1 mm, or more for a rough scan (2 x its noise, in 0.05 mm steps).
  const noise = scanNoise(Sc), tol = Math.max(0.1, Math.ceil(2 * noise * 20) / 20), over = Math.max(0.3, 2 * tol);
  const a = stats(ds, tol), b = stats(dm, tol);
  // Colour every scan triangle by its centre's distance (sampled ones exactly, the rest from the nearest sample).
  // (a triangle without a sample of its own takes the distance of the sampled triangle before it in the file)
  const perTri = (cnt, pts, dist) => { const out = new Float32Array(cnt).fill(-1); pts.forEach((q, i) => { if (out[q[3]] < dist[i]) out[q[3]] = dist[i]; }); let last = dist.length ? dist[0] : 0; for (let t = 0; t < cnt; t++) { if (out[t] < 0) out[t] = last; else last = out[t]; } return out; };
  const n = Sc.length / 9, colors = new Uint8Array(n * 3), dsT = perTri(n, ps, ds);
  for (let t = 0; t < n; t++) colors.set(colorFor(dsT[t], tol), t * 3);
  const box = { min: bm.min.map((v, i) => Math.min(v, bs.min[i])), max: bm.max.map((v, i) => Math.max(v, bs.max[i])) };
  // The model's own surfaces that are far from the scan are drawn too (an invented hole or wall has no scan to colour).
  const mn = M.length / 9, dmT = perTri(mn, pm, dm), far = [], farCol = [];
  for (let t = 0; t < mn; t++) { const d = dmT[t]; if (d > over) { for (let k = 0; k < 9; k++) far.push(M[t * 9 + k]); farCol.push(...colorFor(d, tol)); } }
  const meshes = [{ tri: Sc, colors }];
  if (far.length) meshes.push({ tri: Float32Array.from(far), colors: Uint8Array.from(farCol) });
  // A tilted scan is drawn along its own axes, as in view_part.
  const own = partAxes(Sc), turned = turnOf(own, Sc);
  if (turned > 0) for (const m of meshes) m.tri = toFrame(m.tri, own);
  const image = render(meshes, turned > 0 ? {} : { box });
  // 2.51: a model built in the part's own axes gets its places in those axes (file coordinates of a turned scan
  // mean nothing to whoever built it)
  const inOwn = pts => (al.own && own ? pts.map(p => { const d = [p[0] - own.centre[0], p[1] - own.centre[1], p[2] - own.centre[2]]; return [dot(d, own.axes[0]), dot(d, own.axes[1]), dot(d, own.axes[2]), p[3]]; }) : pts);
  const offScan = hotspots(inOwn(ps), ds, over), offModel = hotspots(inOwn(pm), dm, over);
  const lines = [
    `Compared the model ${path.basename(modelFile)} with the scan ${path.basename(scanFile)} (millimetres, in the files' own coordinates).`,
    `Model size ${bm.size.map(fmt).join(' x ')}; scan size ${bs.size.map(fmt).join(' x ')}.`,
    `Scan to model: ${a.w01.toFixed(0)}% of the scan within ${fmt(tol)} mm, ${a.w03.toFixed(0)}% within ${fmt(over)} mm; average ${fmt(a.mean)}, 95% within ${fmt(a.p95)}, worst ${fmt(a.max)}.`,
    `Model to scan: ${b.w01.toFixed(0)}% of the model's surface within ${fmt(tol)} mm of the scan, ${b.w03.toFixed(0)}% within ${fmt(over)} mm; worst ${fmt(b.max)}.`,
  ];
  if (tol > 0.1) lines.splice(2, 0, `The scan itself is rough (about ±${fmt(noise)} mm on its flat areas), so here "on the scan" means within ${fmt(tol)} mm and places are listed only from ${fmt(over)} mm. That roughness is the scanner, not the model: do not analyse or fix it.`);
  const shift = OFF.has('shift') ? null : shiftOf(bm, turned > 0 ? boxOf(toFrame(Sc, own)) : bs);
  if (al.moved) {
    const ang = Math.acos(Math.max(-1, Math.min(1, (al.R[0][0] + al.R[1][1] + al.R[2][2] - 1) / 2))) * 180 / Math.PI;
    lines.splice(1, 0, al.own && !shift ? 'The scan lies turned in its file and the model is built in the part\'s own axes, so Oakbloom laid the model onto the scan first: that is as it should be, the line-up is right. The places below are in the part\'s own axes, the ones you built in.' : `The model was not in the same place as the scan, so Oakbloom lined it up first (moved ${fmt(Math.hypot(...al.t))} mm${ang > 0.5 ? `, turned ${Math.round(ang)}°` : ''}). The places below are in the scan's coordinates.`);
  }
  if (unjudged.length >= 20) { const h = hotspots(inOwn(unjudged), unjudged.map(() => 1), 0); lines.push(`Not judged (the scan file has a hole there, no surface to compare with): ${h.slice(0, 3).map(span).join('; ')}. Leave the model as it is there.`); }
  if (offScan.length) lines.push(`Places where the scan has shape the model does not match (over ${fmt(over)} mm):`, ...offScan.map(h => `- ${span(h)}: up to ${fmt(h.max)} mm`));
  if (offModel.length) lines.push(`Places where the model has surfaces the scan does not have (over ${fmt(over)} mm), for example a hole, wall or fillet that is not really there:`, ...offModel.map(h => `- ${span(h)}: up to ${fmt(h.max)} mm`));
  if (!offScan.length && !offModel.length) lines.push(`No places over ${fmt(over)} mm: the model matches the scan. The part is done: export STEP and give your answer; do not compare or change it again.`);
  else if (a.w01 >= 95 && b.w01 >= 95 && Math.max(a.max, b.max) < Math.max(1, 4 * tol)) lines.push(`Almost all of it is within ${fmt(tol)} mm and nothing is off by ${fmt(Math.max(1, 4 * tol))} mm or more: this is good enough. Fix a listed place only if it is a real feature (a hole or wall), not scan noise; otherwise export STEP and give your answer.`);
  lines.push((turned > 0 ? `(The scan lies turned about ${Math.round(turned)}° in its file, so the picture is drawn along its own axes${al.own ? '' : '; the numbers above are in the file\'s coordinates'}.) ` : '') +
    // 2.47: the coloured picture is for the user; the places it shows are the ones listed above.
    `The user sees the scan coloured by how far it is from the model (green within ${fmt(tol)} mm, yellow within ${fmt(over)} mm, orange within ${fmt(Math.max(1, 4 * tol))} mm, red more). ` +
    'Fix the listed places in the model (or explain why they are scan noise), then compare again. Do not say the scan confirms a feature that is listed here.');
  // 2.45: a bad match is said first and plainly (seen on the test PC: Qwen read 2% within 0.1 mm and went on as if nothing was wrong).
  // 2.54: a part with slopes, ribs and rounded edges cannot match where part_sketches left those out. A model that
  // reaches about what the sketches cover, with little of its own surface off the scan, is finished: said first, in
  // place of "does not match" (seen on the test PC: after 56 % on the race bracket the model spent ten minutes re-reading
  // and exporting again without changing anything).
  const sk = typeof opts.sketched === 'number' && opts.sketched < 0.85 ? opts.sketched : null;
  if (sk !== null && a.w03 >= 100 * sk - 12 && b.w03 >= 70 && !shift) {
    lines.pop();
    lines.unshift(`AS CLOSE AS THE SKETCHES GET: part_sketches covers about ${Math.round(sk * 20) * 5} % of this part's surface (the rest is slopes, ribs and rounded edges), and ${a.w03.toFixed(0)}% of the scan is within ${fmt(over)} mm of the model. The places listed below are what the sketches leave out. The part is done: export STEP and give your answer, saying what is left out. Do not compare, measure or change it again.`);
    return { ok: true, text: lines.join('\n'), summary: `as close as the sketches get: ${a.w01.toFixed(0)}% within ${fmt(tol)} mm`, image, forUser: true, sources: [], done: true, score: { w03: a.w03, b03: b.w03, w01: a.w01, b01: b.w01, w05: a.w05, b05: b.w05, w10: a.w10, b10: b.w10, n: opts.before ? opts.before.n + 1 : 1 } };
  }
  // 2.56: nearly there, or no closer than last time: finish with what is left named (seen on the test PC: the gear at
  // 94 % within 0.3 mm with one tooth off spent ten minutes inspecting and re-reading, then ran out of time).
  const before = opts.before, score = { w03: a.w03, b03: b.w03, w01: a.w01, b01: b.w01, w05: a.w05, b05: b.w05, w10: a.w10, b10: b.w10, n: before ? before.n + 1 : 1 };
  const nearly = a.w03 >= 90 && b.w03 >= 88, stuck = before && before.n >= 1 && a.w03 - before.w03 < 1 && a.w03 >= 80 && b.w03 >= 75;
  if ((nearly || stuck) && (offScan.length || offModel.length) && !OFF.has('stuck') && !shift) {
    lines.pop();
    lines.unshift(nearly
      ? `NEARLY THERE: ${a.w03.toFixed(0)}% of the scan is within ${fmt(over)} mm of the model. Fix a listed place only if it is one clear change (one point or one size); otherwise export STEP now and give your answer, naming the places that are still off. Do not inspect, measure or compare again without a change.`
      : `NO CLOSER THAN LAST TIME (${a.w03.toFixed(0)}% within ${fmt(over)} mm, before ${before.w03.toFixed(0)}%): export STEP now and give your answer, naming the places that are still off. Do not inspect, measure or compare again.`);
    return { ok: true, text: lines.join('\n'), summary: `${nearly ? 'nearly there' : 'no closer'}: ${a.w03.toFixed(0)}% within ${fmt(over)} mm`, image, forUser: true, sources: [], score };
  }
  if (a.w01 < 60 || b.w01 < 60) lines.unshift(`THE MODEL DOES NOT MATCH THE SCAN (only ${Math.min(a.w01, b.w01).toFixed(0)}% within ${fmt(tol)} mm). Do not export or finish yet. ` +
    (offModel.length ? 'The model has shapes the scan does not have (listed below): remove them, or cut them into the part if they are holes. ' : '') +
    (offScan.length ? 'The scan has shapes the model is missing (listed below): add them. ' : '') +
    'Change the model in the CAD program, export the STL again and compare again.');
  // 2.57: a model built in the part's own axes but shifted as a whole (gear on the test PC: a piece drawn with no sketch
  // offset put the part 7.7 mm too high; the line-up slid it half way back, so the places said "up to 4 mm" and the
  // model never found the cause). Same size along an axis, both ends off by the same amount: say it plainly.
  if (shift) lines.unshift(`THE WHOLE MODEL IS ${fmt(Math.abs(shift.by))} mm TOO ${shift.by > 0 ? (shift.axis === 'z' ? 'HIGH' : 'FAR TOWARD +') : (shift.axis === 'z' ? 'LOW' : 'FAR TOWARD -')}${shift.axis === 'z' ? '' : shift.axis} along ${shift.axis}: the model runs from ${fmt(shift.m[0])} to ${fmt(shift.m[1])}, the scan (in the part's own axes) from ${fmt(shift.s[0])} to ${fmt(shift.s[1])}. Check each sketch's offset (a sketch drawn without its offset starts at 0) and rebuild that piece at the right offset; do not move or change anything else first.`);
  const ok = !offScan.length && !offModel.length;
  // 2.64: finished by this compare's own words (matches, or good enough), for Oakbloom's own build (agent.js app first).
  const done = !shift && a.w01 >= 60 && b.w01 >= 60 && (ok || (a.w01 >= 95 && b.w01 >= 95 && Math.max(a.max, b.max) < Math.max(1, 4 * tol)));
  return { ok: true, text: lines.join('\n'), summary: ok ? `matches: ${a.w01.toFixed(0)}% within ${fmt(tol)} mm` : `worst ${fmt(Math.max(a.max, b.max))} mm, ${a.w01.toFixed(0)}% within ${fmt(tol)} mm`, image, forUser: true, sources: [], score, done };
}

function view(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') {
    const buf = fs.readFileSync(file);
    if (buf.length > 12 * 1024 * 1024) throw new Error('the picture is too large (over 12 MB)');
    if (!buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('this is not a PNG picture');
    return { ok: true, text: `The picture ${path.basename(file)}.`, summary: 'picture', image: buf, sources: [] };
  }
  const T = readMesh(file), b = boxOf(T);
  // 2.44: a scan that lies tilted in its file is drawn along its own axes (largest spread left-right, smallest up),
  // so "from above" really looks along a gear's axle.
  const own = (T.length / 9) > 20 ? partAxes(T) : null, turned = turnOf(own, T);
  const image = render([{ tri: turned > 0 ? toFrame(T, own) : T, color: [110, 150, 205] }]);
  return { ok: true, image, sources: [], summary: `${(T.length / 9).toLocaleString('en-GB')} triangles, ${b.size.map(fmt).join(' x ')} mm`,
    text: `Drew ${path.basename(file)} (${(T.length / 9).toLocaleString('en-GB')} triangles; size ${b.size.map(fmt).join(' x ')}; from ${b.min.map(fmt).join(', ')} to ${b.max.map(fmt).join(', ')}). ` +
      'The picture shows it from four sides: top left a 3D view, top right from above, bottom left from the front, bottom right from the right. ' +
      (turned > 0 ? `The part lies turned about ${Math.round(turned)}° in the file, so it is drawn along its own axes (its thinnest direction up), not the file's x, y and z. ` : '') +
      'Count teeth, holes and lobes in the picture, not only from numbers.' };
}

// ---------- tools ----------
const DEFS = [
  { type: 'function', function: { name: 'view_part', description: 'Look at a 3D part or a picture file: Oakbloom draws an STL or OBJ from four sides (3D view, above, front, right), or shows a PNG picture, and gives you the picture. Use it to see the shape of a scan or of the part you built (export it as STL first), to count teeth, holes and lobes, and to look at pictures that tools saved. The path is a file in the Parts folder (full path, /parts/..., or a path inside it) or in the workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The STL, OBJ or PNG file.' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'compare_to_scan', description: 'Check a built part against the scan: how far the scan is from the model, in millimetres, the places that are off (with coordinates), and (for the user) a picture of the scan coloured by the difference. Both files must be meshes (STL or OBJ): export the CAD model as STL into the Parts folder first. Use it after building and before saying the part is done.',
    parameters: { type: 'object', properties: { model: { type: 'string', description: 'The built part as STL (or OBJ).' }, scan: { type: 'string', description: 'The scan (STL or OBJ).' } }, required: ['model', 'scan'] } } },
  { type: 'function', function: { name: 'find_features', description: 'Measure a scan (or any STL/OBJ part) in one step: Oakbloom finds its flat faces (direction, position, size), round holes and bosses (diameter, axis, length, keyways), hole circles (count and pitch circle) and teeth (count, tip and root diameter), in the part\'s own axes. Use it right after view_part, before measuring anything else.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The STL or OBJ file.' } }, required: ['path'] } } },
  // 2.50 (lib/sketches.js): the outlines themselves, as sketch points.
  { type: 'function', function: { name: 'part_sketches', description: 'Get a scan\'s outlines as ready sketches: each solid piece of the part with its outline as sketch points, and the holes with their depth (a gear comes as one tooth gap to cut and repeat). Use it after find_features and draw these points instead of working out an outline yourself.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The STL or OBJ file.' }, along: { type: 'string', enum: ['x', 'y', 'z'], description: 'Slicing direction; normally left out' } }, required: ['path'] } } },
];
const NAMES = new Set(DEFS.map(d => d.function.name));

// resolve(p): a full path to a readable file (Parts folder or workspace), or throws.
function tools(resolve) {
  return {
    DEFS,
    has: name => NAMES.has(name),
    label(name, args) {
      if (name === 'view_part') return `Looking at: ${path.basename(String(args.path || ''))}`;
      if (name === 'find_features') return `Finding faces and holes: ${path.basename(String(args.path || ''))}`;
      if (name === 'part_sketches') return `Tracing outlines: ${path.basename(String(args.path || ''))}`;
      return `Comparing ${path.basename(String(args.model || ''))} with ${path.basename(String(args.scan || ''))}`;
    },
    async execute(name, args, chatId = '') {
      try {
        if (name === 'view_part') return view(resolve(args.path));
        if (name === 'find_features') { const r = require('./features').find(resolve(args.path)); delete r.data; return r; }
        if (name === 'part_sketches') { const f = resolve(args.path), r = require('./sketches').find(f, { along: args.along, measure: !String(process.env.OAK_OFF || '').split(',').includes('edges') }); if (r.data && typeof r.data.share === 'number') sketched.set(f, r.data.share); if (r.data) sketchData.set(f, r.data); delete r.data; r.scan = f; return r; }
        // 2.58: the score stays on the result for Oakbloom itself (agent.js keeps the best part so far); it is not sent to the model.
        { const scan = resolve(args.scan), model = resolve(args.model); if (path.resolve(scan) === path.resolve(model)) throw new Error('model and scan are the same file, so there is nothing to compare: give the STL of the built part as model'); const r = compare(model, scan, { sketched: sketched.get(scan), before: compared.get(chatId + '|' + scan) }); if (r.score) { compared.set(chatId + '|' + scan, r.score); r.score = { ...r.score, scan, model }; } return r; }
      } catch (e) {
        return { ok: false, text: `Error: ${e.message}`, summary: cut(e.message, 120), sources: [] };
      }
    },
  };
}

module.exports = { tools, sketchesOf, meshVolume, readMesh, outerOnly, render, compare, view, boxOf, png, ownAxes, partAxes, turnOf, toFrame, tilt, scanNoise, fromCad, stlTurn, unturn, place, pointTri, bands };
