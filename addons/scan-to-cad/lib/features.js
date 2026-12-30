// Oakbloom Core - finding a part's faces, holes and teeth (2.45). Plain Node, no third-party code.
// find_features reads an STL or OBJ (a scan or an exported model) and lists what a person would measure:
// flat faces (direction, position, size), round holes and bosses (diameter, axis, depth), hole circles (count,
// pitch circle) and toothed or lobed outlines (count, tip and root diameter). Small models on the test PC used 10-20
// ScanRuler steps to measure a part and still misread it (a 17-tooth gear became a "5-lobed star"); this gives the
// same numbers in one step, in the part's own axes, with a picture coloured by feature.
//
// How: weld the corners, grow flat regions over neighbouring triangles (normal within 6° of the region's, close to
// its plane), then take what is left in connected pieces. A piece whose normals all lie square to one direction
// wraps around that direction: fit a circle (Kasa) across it. A good fit is a hole or a boss; a piece that goes all
// the way round but is not a circle is an outline, and its radius around the axis rises and falls once per tooth.
'use strict';
const path = require('node:path');
const p3 = require('../host').lib('parts3d');

const fmt = n => (Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2));
const r2 = n => (Math.abs(n) < 0.005 ? 0 : n);
function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
const DEG = Math.PI / 180;

// ---------- mesh with neighbours ----------
function build(T) {
  const n = T.length / 9, b = p3.boxOf(T), diag = Math.hypot(...b.size);
  const q = Math.max(1e-4, diag * 1e-6), key = new Map(), vid = new Uint32Array(n * 3), V = [];
  for (let i = 0; i < n * 3; i++) {
    const x = T[i * 3], y = T[i * 3 + 1], z = T[i * 3 + 2];
    const k = `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;
    let id = key.get(k); if (id === undefined) { id = V.length / 3; key.set(k, id); V.push(x, y, z); }
    vid[i] = id;
  }
  const N = new Float64Array(n * 3), A = new Float64Array(n), C = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = t * 9, u = [T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]], v = [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]];
    const c = cross(u, v), l = Math.hypot(...c);
    A[t] = l / 2; if (l > 0) { N[t * 3] = c[0] / l; N[t * 3 + 1] = c[1] / l; N[t * 3 + 2] = c[2] / l; }
    for (let k = 0; k < 3; k++) C[t * 3 + k] = (T[o + k] + T[o + 3 + k] + T[o + 6 + k]) / 3;
  }
  // Neighbours across shared edges.
  const nv = V.length / 3, edges = new Map(), nb = Array.from({ length: n }, () => []);
  for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) {
    const a = vid[t * 3 + e], c = vid[t * 3 + (e + 1) % 3]; if (a === c) continue;
    const k = a < c ? a * nv + c : c * nv + a, o = edges.get(k);
    if (o === undefined) edges.set(k, t); else if (o >= 0) { nb[t].push(o); nb[o].push(t); edges.set(k, -1 - t); }
    else { const first = -1 - o; nb[t].push(first); nb[first].push(t); }
  }
  // Edges with one triangle only: holes in the mesh (a scan that missed a side).
  let open = 0;
  for (const [k, o] of edges) if (o >= 0) { const a = Math.floor(k / nv), c = k - a * nv; open += Math.hypot(V[a * 3] - V[c * 3], V[a * 3 + 1] - V[c * 3 + 1], V[a * 3 + 2] - V[c * 3 + 2]); }
  let area = 0; for (let t = 0; t < n; t++) area += A[t];
  return { T, n, N, A, C, nb, box: b, diag, area, open, noise: 0 };
}
// A rough scan: normals averaged with their neighbours (a few rounds), so a flat face reads flat.
function smooth(m, rounds) {
  let N = m.N; const raw = m.N;
  for (let r = 0; r < rounds; r++) {
    const out = new Float64Array(N.length);
    for (let t = 0; t < m.n; t++) {
      let x = N[t * 3] * m.A[t], y = N[t * 3 + 1] * m.A[t], z = N[t * 3 + 2] * m.A[t];
      // Not across an edge: only neighbours turned less than 35° from this triangle (a rim stays sharp).
      for (const u of m.nb[t]) {
        if (raw[t * 3] * raw[u * 3] + raw[t * 3 + 1] * raw[u * 3 + 1] + raw[t * 3 + 2] * raw[u * 3 + 2] < 0.82) continue;
        x += N[u * 3] * m.A[u]; y += N[u * 3 + 1] * m.A[u]; z += N[u * 3 + 2] * m.A[u];
      }
      const l = Math.hypot(x, y, z) || 1; out[t * 3] = x / l; out[t * 3 + 1] = y / l; out[t * 3 + 2] = z / l;
    }
    N = out;
  }
  m.N = N;
}

// ---------- flat faces ----------
function growPlanes(m) {
  const { n, N, A, C, nb, diag } = m, lab = new Int32Array(n).fill(-1), regions = [];
  const tol = Math.max(0.08 + diag * 0.0008, 3 * m.noise), cosMax = Math.cos(6 * DEG);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[b] - A[a]);
  for (const s of order) {
    if (lab[s] >= 0 || !A[s]) continue;
    const id = regions.length, list = [s]; lab[s] = id;
    let sa = A[s], sn = [N[s * 3] * A[s], N[s * 3 + 1] * A[s], N[s * 3 + 2] * A[s]], sc = [C[s * 3] * A[s], C[s * 3 + 1] * A[s], C[s * 3 + 2] * A[s]];
    let nr = norm(sn), cen = sc.map(v => v / sa);
    for (let h = 0; h < list.length; h++) for (const t of nb[list[h]]) {
      if (lab[t] >= 0 || !A[t]) continue;
      const nt = [N[t * 3], N[t * 3 + 1], N[t * 3 + 2]];
      if (dot(nt, nr) < cosMax) continue;
      const ct = [C[t * 3], C[t * 3 + 1], C[t * 3 + 2]];
      if (Math.abs(dot([ct[0] - cen[0], ct[1] - cen[1], ct[2] - cen[2]], nr)) > tol) continue;
      lab[t] = id; list.push(t); sa += A[t];
      for (let k = 0; k < 3; k++) { sn[k] += nt[k] * A[t]; sc[k] += ct[k] * A[t]; }
      if ((list.length & (list.length - 1)) === 0 || list.length < 64) { nr = norm(sn); cen = sc.map(v => v / sa); }
    }
    nr = norm(sn); cen = sc.map(v => v / sa);
    // How spread the normals are: a strip of a faceted cylinder spreads, a real flat face does not.
    let spread = 0; for (const t of list) spread += A[t] * Math.acos(Math.min(1, Math.abs(N[t * 3] * nr[0] + N[t * 3 + 1] * nr[1] + N[t * 3 + 2] * nr[2])));
    regions.push({ id, list, area: sa, normal: nr, centre: cen, spread: spread / sa / DEG });
  }
  return { lab, regions };
}

function basis(a) {
  const h = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(a, h)); return [u, cross(a, u)];
}
// Weighted circle fit (Kasa): x²+y²+Dx+Ey+F=0.
function circle(pts) {
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0];
  for (const [x, y, w] of pts) {
    const z = -(x * x + y * y), r = [x, y, 1];
    for (let i = 0; i < 3; i++) { R[i] += w * r[i] * z; for (let j = 0; j < 3; j++) S[i][j] += w * r[i] * r[j]; }
  }
  const s = solve3(S, R); if (!s) return null;
  const cx = -s[0] / 2, cy = -s[1] / 2, rr = cx * cx + cy * cy - s[2];
  if (!(rr > 0)) return null;
  const r = Math.sqrt(rr); let e = 0, W = 0;
  for (const [x, y, w] of pts) { const d = Math.hypot(x - cx, y - cy) - r; e += w * d * d; W += w; }
  return { cx, cy, r, rms: Math.sqrt(e / (W || 1)) };
}
function solve3(M, b) {
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(M); if (Math.abs(d) < 1e-18) return null;
  return [0, 1, 2].map(k => det(M.map((r, i) => r.map((v, j) => (j === k ? b[i] : v)))) / d);
}

// ---------- round and toothed walls ----------
// The walls that run along one direction (their normals square to it), in connected pieces.
function walls(m, axis) {
  const { n, nb, A, N } = m, ok = new Uint8Array(n), seen = new Uint8Array(n), out = [], lim = Math.sin(12 * DEG);
  for (let t = 0; t < n; t++) ok[t] = A[t] > 0 && Math.abs(N[t * 3] * axis[0] + N[t * 3 + 1] * axis[1] + N[t * 3 + 2] * axis[2]) < lim ? 1 : 0;
  for (let s = 0; s < n; s++) {
    if (!ok[s] || seen[s]) continue;
    const list = [s]; seen[s] = 1;
    for (let h = 0; h < list.length; h++) for (const t of nb[list[h]]) if (ok[t] && !seen[t]) { seen[t] = 1; list.push(t); }
    let a = 0; for (const t of list) a += A[t];
    out.push({ list, area: a });
  }
  return out;
}
// Fits one wall piece around the axis: a round hole or boss (maybe with a cut-out such as a keyway), a toothed
// outline, or null.
function fitWall(m, list, axis, lab, regions) {
  const { N, A, C, T } = m;
  const [u, v] = basis(axis), pts = [];
  let lo = Infinity, hi = -Infinity, W = 0;
  for (const t of list) {
    W += A[t];
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, p = [T[o], T[o + 1], T[o + 2]];
      pts.push([dot(p, u), dot(p, v), A[t] / 3, t]);
      const h = dot(p, axis); if (h < lo) lo = h; if (h > hi) hi = h;
    }
  }
  // Circle through the points, then again through the ones that sit on it (a keyway's walls are left out).
  let c = circle(pts), inl = pts;
  for (let it = 0; it < 4 && c; it++) {
    const tol = Math.max(0.06, 0.02 * c.r, 3 * m.noise, 3 * c.rms * (it ? 1 : 0.5));
    inl = pts.filter(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) < tol);
    if (inl.length < 6) { c = null; break; }
    c = circle(inl);
  }
  // How far round the centre the triangles reach (1° steps; each triangle covers the angles between its corners).
  const angBins = P => {
    const bins = new Uint8Array(360), tri = new Map();
    for (const p of P) { const a = (Math.atan2(p[1] - c.cy, p[0] - c.cx) / DEG + 360) % 360; (tri.get(p[3]) || tri.set(p[3], []).get(p[3])).push(a); }
    for (const as of tri.values()) {
      as.sort((x, y) => x - y);
      let gap = 360 - (as[as.length - 1] - as[0]), from = as[0], to = as[as.length - 1];
      for (let i = 1; i < as.length; i++) if (as[i] - as[i - 1] > gap) { gap = as[i] - as[i - 1]; from = as[i]; to = as[i - 1] + 360; }
      if (to - from > 90) continue;
      for (let a = Math.floor(from); a <= Math.floor(to); a++) bins[((a % 360) + 360) % 360] = 1;
    }
    return bins;
  };
  const arcOf = P => angBins(P).reduce((s, b) => s + b, 0);
  const centreAt = (cx, cy) => [0, 1, 2].map(k => u[k] * cx + v[k] * cy + axis[k] * (lo + hi) / 2);
  if (c) {
    let wIn = 0; for (const p of inl) wIn += p[2];
    // On a real round face the normals point along the radius.
    let rad = 0, inward = 0, wr = 0;
    const inTri = new Set(inl.map(p => p[3]));
    for (const t of inTri) {
      const p = [C[t * 3], C[t * 3 + 1], C[t * 3 + 2]], dx = dot(p, u) - c.cx, dy = dot(p, v) - c.cy, l = Math.hypot(dx, dy) || 1;
      const nu = N[t * 3] * u[0] + N[t * 3 + 1] * u[1] + N[t * 3 + 2] * u[2], nv = N[t * 3] * v[0] + N[t * 3 + 1] * v[1] + N[t * 3 + 2] * v[2];
      const cs = (nu * dx + nv * dy) / l; rad += A[t] * Math.abs(cs); inward += A[t] * cs; wr += A[t];
    }
    const arc = arcOf(inl);
    if (wIn / W > 0.7 && rad / wr > 0.9 && arc >= 90 && c.rms < Math.max(0.05, 0.015 * c.r, 1.5 * m.noise)) {
      const hole = inward < 0, out = { kind: 'round', r: c.r, rms: c.rms, axis, centre: centreAt(c.cx, c.cy), lo, hi, arc, area: W, hole, list };
      // What is off the circle: a cut-out (keyway, slot) or a flat.
      const off = pts.filter(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) >= Math.max(0.06, 0.02 * c.r, 3 * m.noise));
      let wOff = 0; for (const p of off) wOff += p[2];
      if (off.length && wOff > 0.03 * W && arc < 350) {
        // The gap in the circle: the longest run of empty 1° steps.
        const bins = angBins(inl);
        let best = 0, bestEnd = 0, run = 0; for (let i = 0; i < 720; i++) { if (!bins[i % 360]) { run++; if (run > best) { best = run; bestEnd = i; } } else run = 0; }
        const mid = ((bestEnd - best / 2 + 0.5) % 360 + 360) % 360;
        // Depth along the middle of the gap, from the circle (a keyway's floor, measured as a fitter would).
        const cm = Math.cos(mid * DEG), sn = Math.sin(mid * DEG);
        let depth = 0, outward = false;
        for (const [x, y] of off) { const d = (x - c.cx) * cm + (y - c.cy) * sn - c.r, e = Math.hypot(x - c.cx, y - c.cy) - c.r; if (Math.abs(d) > Math.abs(depth) && Math.abs(Math.atan2((y - c.cy) * cm - (x - c.cx) * sn, (x - c.cx) * cm + (y - c.cy) * sn)) < Math.max(best, 10) * DEG) { depth = d; outward = e > 0; } }
        out.cut = { width: 2 * c.r * Math.sin(Math.min(best, 179) * DEG / 2), depth: Math.abs(depth), outward, angle: mid,
          dir: [0, 1, 2].map(k => u[k] * cm + v[k] * sn) };
      }
      return out;
    }
  }
  // Not a circle: does it go all the way round, rising and falling (teeth, lobes)?
  const c0 = circle(pts); if (!c0) return null;
  c = c0;
  const arc = arcOf(pts); if (arc < 330) return null;
  const prof = new Float64Array(720).fill(-1);
  for (const [x, y] of pts) {
    const b = Math.floor(((Math.atan2(y - c.cy, x - c.cx) / DEG + 360) % 360) * 2) % 720, r = Math.hypot(x - c.cx, y - c.cy);
    if (r > prof[b]) prof[b] = r;
  }
  for (let pass = 0; pass < 720 && prof.some(x => x < 0); pass++) for (let i = 0; i < 720; i++) if (prof[i] < 0) { const a = prof[(i + 719) % 720], b = prof[(i + 1) % 720]; if (a >= 0 || b >= 0) prof[i] = Math.max(a, b); }
  const sm = prof.map((_, i) => (prof[(i + 718) % 720] + prof[(i + 719) % 720] + prof[i] + prof[(i + 1) % 720] + prof[(i + 2) % 720]) / 5);
  // Tip and root from the high and low tenth (a gap in a scan does not drag the root down).
  const sorted = Float64Array.from(sm).sort(), mn = sorted[36], mx = sorted[683];
  if (mx - mn < Math.max(0.3, 0.05 * mx, 6 * m.noise)) return null;
  const hiT = mn + 0.6 * (mx - mn), loT = mn + 0.4 * (mx - mn);
  let start = 0; for (let i = 1; i < 720; i++) if (sm[i] < sm[start]) start = i;
  let state = 0, ups = 0; const peaks = [];
  for (let k = 1; k <= 720; k++) {
    const x = sm[(start + k) % 720];
    if (!state && x > hiT) { state = 1; ups++; peaks.push(x); } else if (state && x < loT) state = 0;
    else if (state && x > peaks[peaks.length - 1]) peaks[peaks.length - 1] = x;
  }
  // Teeth and the corners of a hexagon are all alike; a box or an L seen end-on is not a toothed outline.
  if (ups < 5 || Math.min(...peaks) < 0.95 * Math.max(...peaks)) return null;
  // A few big flat sides (a hexagon, a square) are corners, not teeth.
  const share = new Map(); for (const t of list) { const r = lab[t]; share.set(r, (share.get(r) || 0) + A[t]); }
  const bigSides = [...share.entries()].filter(([r, a]) => r >= 0 && regions[r].spread < 2.5 && a > 0.06 * W).length;
  const polygon = bigSides >= 5 && bigSides <= 8 && ups <= 8;
  return { kind: polygon ? 'polygon' : 'outline', teeth: ups, tip: mx, root: mn, r: c.r, axis, centre: centreAt(c.cx, c.cy), lo, hi, arc, area: W, list, hole: false };
}

// ---------- the report ----------
function dirName(nv) {
  const names = ['x', 'y', 'z'], k = [0, 1, 2].reduce((b, i) => (Math.abs(nv[i]) > Math.abs(nv[b]) ? i : b), 0);
  const off = Math.acos(Math.min(1, Math.abs(nv[k]))) / DEG;
  if (off < 1) return (nv[k] > 0 ? '+' : '-') + names[k];
  return `(${nv.map(x => r2(x).toFixed(2)).join(', ')})`;
}
const pt = p => `(${p.map(x => fmt(r2(x))).join(', ')})`;

function find(file) {
  let T = p3.readMesh(file);
  if (T.length / 9 < 4) throw new Error('the mesh has too few triangles');
  // A part that lies turned in its file is measured along its own axes, as view_part draws it.
  const own = T.length / 9 > 20 ? p3.partAxes(T) : null, turned = p3.turnOf(own, T);
  const inFile = p3.boxOf(T).size;                                   // 2.204: the size as the file has it, said first (the model gave the turned size as the file's)
  if (turned > 0) T = p3.toFrame(T, own);
  const m = build(T);
  // A rough scan (2.45, seen on the test PC: ±0.2-0.5 mm) gets wider limits and smoothed normals.
  m.noise = p3.scanNoise(T);
  if (m.noise > 0.03) smooth(m, 3);
  const { regions, lab } = growPlanes(m);
  const minFace = Math.max(0.002 * m.area, 1e-6);
  const planes = regions.filter(r => r.area >= minFace && r.spread < 2.5 && r.list.length >= 1).sort((a, b) => b.area - a.area);
  const inPlane = new Uint8Array(m.n);
  for (const r of planes) for (const t of r.list) inPlane[t] = 1;
  // Merge flat pieces that lie in one plane (a face cut in two by a slot).
  const faces = [];
  for (const r of planes) {
    const off = dot(r.centre, r.normal);
    const f = faces.find(g => dot(g.normal, r.normal) > Math.cos(1 * DEG) && Math.abs(g.off - off) < 0.05 + m.diag * 0.0003);
    if (f) { f.area += r.area; f.parts++; f.lists.push(r.list); } else faces.push({ normal: r.normal, off, area: r.area, parts: 1, lists: [r.list] });
  }
  for (const f of faces) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const l of f.lists) for (const t of l) for (let k = 0; k < 9; k++) { const v = T[t * 9 + k]; if (v < lo[k % 3]) lo[k % 3] = v; if (v > hi[k % 3]) hi[k % 3] = v; }
    f.lo = lo; f.hi = hi;
  }
  // Round and toothed walls, along each main direction: the directions of the big flat faces (a gear's face, a
  // plate's top), or the part's own axes when it has none.
  const dirs = [];
  const plus = d => { const k = [0, 1, 2].reduce((b, i) => (Math.abs(d[i]) > Math.abs(d[b]) ? i : b), 0); return d[k] < 0 ? d.map(x => -x) : d; };
  for (const f of faces) if (f.area > 0.03 * m.area && !dirs.some(d => Math.abs(dot(d, f.normal)) > Math.cos(3 * DEG))) dirs.push(plus(f.normal));
  for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) if (dirs.length < 3 && !dirs.some(e => Math.abs(dot(d, e)) > Math.cos(3 * DEG))) dirs.push(d);
  const found = [];
  for (const d of dirs) for (const pc of walls(m, d)) {
    if (pc.area < 0.0005 * m.area || pc.list.length < 4) continue;
    const f = fitWall(m, pc.list, d, lab, regions); if (f) found.push(f);
  }
  // One hole cut into several pieces (by a cross hole or a slot) is one hole.
  const rounds = [];
  for (const f of found.filter(x => x.kind === 'round')) {
    const g = rounds.find(h => Math.abs(dot(h.axis, f.axis)) > Math.cos(2 * DEG) && Math.abs(h.r - f.r) < 0.05 + 0.01 * f.r && h.hole === f.hole &&
      Math.hypot(...cross(f.axis, [0, 1, 2].map(k => f.centre[k] - h.centre[k]))) < 0.1 + 0.01 * f.r);
    if (g) {
      const ga = dot(g.centre, g.axis), fa = dot(f.centre, g.axis), gl = (g.hi - g.lo) / 2, fl = (f.hi - f.lo) / 2;
      const a = Math.min(ga - gl, fa - fl), b = Math.max(ga + gl, fa + fl);
      g.centre = [0, 1, 2].map(k => g.centre[k] + g.axis[k] * ((a + b) / 2 - ga));
      g.lo = a; g.hi = b; g.arc = Math.min(360, g.arc + f.arc); g.area += f.area; g.list = g.list.concat(f.list); g.pieces = (g.pieces || 1) + 1;
    } else rounds.push({ ...f });
  }
  rounds.sort((a, b) => b.r - a.r);
  const outlines = found.filter(x => x.kind === 'outline').sort((a, b) => b.area - a.area);
  const polygons = found.filter(x => x.kind === 'polygon');
  // Flat faces that are a tooth's sides or facets of a round face belong to that, not to the list of faces.
  const inOutline = new Uint8Array(m.n); for (const o of [...outlines, ...polygons, ...rounds]) for (const t of o.list) inOutline[t] = 1;
  const flat = faces.filter(f => { let a = 0; for (const l of f.lists) for (const t of l) if (inOutline[t]) a += m.A[t]; return a < 0.5 * f.area; });
  // Holes of one size, side by side, on one circle: a hole circle (bolt pattern).
  const patterns = [], used = new Set();
  for (const h of rounds) {
    if (used.has(h) || !h.hole) continue;
    const same = rounds.filter(g => !used.has(g) && g.hole && Math.abs(g.r - h.r) < 0.05 + 0.01 * h.r && Math.abs(dot(g.axis, h.axis)) > Math.cos(2 * DEG));
    if (same.length < 3) continue;
    const [u, v] = basis(h.axis), c = circle(same.map(g => [dot(g.centre, u), dot(g.centre, v), 1]));
    if (!c || c.rms > 0.05 + 0.01 * c.r || c.r < h.r) continue;
    same.forEach(g => used.add(g));
    const centre = [0, 1, 2].map(k => u[k] * c.cx + v[k] * c.cy + h.axis[k] * dot(h.centre, h.axis));
    patterns.push({ count: same.length, d: 2 * h.r, pcd: 2 * c.r, centre, axis: h.axis, members: same });
  }

  // ---------- words ----------
  const L = [];
  const b = m.box;
  L.push(`Features of ${path.basename(file)} (${(m.n).toLocaleString('en-GB')} triangles; ${turned > 0 ? `size as it lies in the file ${inFile.map(fmt).join(' x ')} mm; along the part's own axes ${b.size.map(fmt).join(' x ')} mm` : `size ${b.size.map(fmt).join(' x ')} mm`}, from ${pt(b.min)} to ${pt(b.max)}).`);
  if (m.noise > 0.03) L.push(`The scan is rough (about ±${fmt(m.noise)} mm), so sizes here are good to about ${fmt(Math.max(0.1, 2 * m.noise))} mm.`);
  if (turned > 0) L.push(`The part lies turned about ${Math.round(turned)}° in its file, so everything below is in the part's own axes (largest spread along x, thinnest along z, centred on the part), as view_part draws it. Build it in these axes: compare_to_scan lines the model up with the scan by itself.`);
  for (const o of outlines) {
    L.push(`TOOTHED OUTLINE: ${o.teeth} teeth (or lobes) around the axis ${dirName(o.axis)} through ${pt(o.centre)}: tip diameter ${fmt(2 * o.tip)}, root diameter ${fmt(2 * o.root)}, ${fmt(o.hi - o.lo)} long along the axis.` +
      (o.teeth >= 6 ? ` For a spur gear: module about ${fmt(2 * o.tip / (o.teeth + 2))} (tip diameter / (teeth + 2)).` : ''));
  }
  if (patterns.length) for (const p of patterns) {
    L.push(`HOLE CIRCLE: ${p.count} holes, each hole Ø${fmt(p.d)}, their centres on a circle of Ø${fmt(p.pcd)} around ${pt(p.centre)}, axis ${dirName(p.axis)}, ${fmt(360 / p.count)}° apart if spaced evenly; hole centres ${p.members.map(g => pt(g.centre)).join(', ')}.`);
  }
  const rest = rounds.filter(r => !used.has(r));
  if (rounds.length) {
    L.push(`ROUND FACES (${rounds.length}${rest.length < rounds.length ? `, of which ${rounds.length - rest.length} in the hole circle above` : ''}):`);
    for (const r of rest.slice(0, 20)) {
      const what = r.hole ? 'hole' : 'boss (round outside)';
      L.push(`- ${what} Ø${fmt(2 * r.r)}, axis ${dirName(r.axis)} through ${pt(r.centre)}, ${fmt(r.hi - r.lo)} long` + (r.arc < 340 && !r.cut ? `, goes only ${r.arc}° round (a cut-out such as a keyway or slot, or a rounded edge)` : '') + '.' +
        (r.cut ? ` It has a cut-out (a keyway, slot or flat) about ${fmt(r.cut.width)} wide and ${fmt(r.cut.depth)} deep, toward ${dirName(r.cut.dir)}.` : ''));
    }
    if (rest.length > 20) L.push(`- and ${rest.length - 20} more smaller ones.`);
  }
  for (const o of polygons) L.push(`OUTLINE WITH ${o.teeth} CORNERS (flat sides) around the axis ${dirName(o.axis)} through ${pt(o.centre)}: across the corners Ø${fmt(2 * o.tip)}, across the flats about ${fmt(2 * o.root)}.`);
  if (flat.length) {
    L.push(`FLAT FACES (${flat.length}, largest first; "facing" is the way the face points out of the material, "at" its position along that direction):`);
    for (const f of flat.slice(0, 14)) {
      const k = [0, 1, 2].reduce((bi, i) => (Math.abs(f.normal[i]) > Math.abs(f.normal[bi]) ? i : bi), 0);
      const named = dirName(f.normal), at = named.length <= 2 ? `${'xyz'[k]} = ${fmt(r2(f.off * Math.sign(f.normal[k])))}` : `distance ${fmt(r2(f.off))} from the origin`;
      L.push(`- facing ${named}, at ${at}, area ${fmt(f.area)} mm²${f.parts > 1 ? ` (in ${f.parts} pieces)` : ''}, spans ${[0, 1, 2].map(i => `${'xyz'[i]} ${fmt(r2(f.lo[i]))}..${fmt(r2(f.hi[i]))}`).join(', ')}.`);
    }
    if (flat.length > 14) L.push(`- and ${flat.length - 14} smaller flat faces.`);
  }
  if (m.open > 2 * m.diag) L.push(`The mesh is not closed (${fmt(m.open)} mm of open edges): the scan missed some surfaces, so faces there are not listed. Look at the part with view_part and fill in what is missing from what the rest shows (a gear's other face is usually flat and parallel to the one found).`);
  const tagged = new Uint8Array(m.n);
  for (const f of faces) for (const l of f.lists) for (const t of l) tagged[t] = 1;
  for (const r of [...rounds, ...outlines, ...polygons]) for (const t of r.list) tagged[t] = 1;
  let covered = 0; for (let t = 0; t < m.n; t++) if (tagged[t]) covered += m.A[t];
  const share = Math.round(100 * covered / m.area);
  L.push(`These cover ${share}% of the surface${share < 85 ? '; the rest is curved in other ways (fillets, chamfers, cones, free-form or noise): look at it with view_part' : ''}.`);
  // 2.47: the coloured picture is for the user. The model gets the numbers (a picture costs it room, and it had one from view_part).
  L.push('Keep hole sizes as measured. The user sees these features in colour in the chat; to check a count yourself, look at the part with view_part.');

  // ---------- picture ----------
  const colors = new Uint8Array(m.n * 3);
  for (let t = 0; t < m.n; t++) colors.set([175, 178, 184], t * 3);
  for (const f of faces) for (const l of f.lists) for (const t of l) colors.set([95, 140, 205], t * 3);
  for (const r of rounds) for (const t of r.list) colors.set(r.hole ? [235, 140, 50] : [80, 170, 95], t * 3);
  for (const o of [...outlines, ...polygons]) for (const t of o.list) colors.set([150, 95, 200], t * 3);
  const image = p3.render([{ tri: T, colors }]);
  const sum = [outlines.length ? `${outlines.map(o => o.teeth).join('+')} teeth` : '', patterns.length ? patterns.map(p => `${p.count} holes on Ø${fmt(p.pcd)}`).join(', ') : '',
    `${rounds.length - used.size ? `${rounds.length - used.size} ${used.size ? 'more ' : ''}round` : ''}`, `${flat.length} flat`].filter(Boolean).join(', ');
  return { ok: true, text: L.join('\n'), summary: sum, image, forUser: true, sources: [], data: { faces: flat, rounds, polygons, outlines, patterns, turned } };
}

module.exports = { find };
