// Oakbloom Core - clean sketches from a scan (2.50). Plain Node, no third-party code.
// part_sketches slices an STL or OBJ along one direction, level by level (a level = the stretch between two flat faces
// that find_features found across that direction), and gives each level's outline as a closed list of sketch points,
// with its round holes as circles: ready to draw and extrude in a CAD program. A toothed outline is given as ONE gap
// between two teeth, averaged over all teeth, to cut from a disc and repeat.
// Why: with only sizes (tip and root diameter, "a wall 4 thick"), small models drew rectangles for tooth gaps, flipped
// walls and guessed outlines. The outline itself, in the sketch's own coordinates, leaves nothing to work out.
'use strict';
const path = require('node:path');
const p3 = require('../host').lib('parts3d');

const PLANES = [
  // slicing direction, the sketch plane, how sketch (x, y) come from part (x, y, z), and where an extrusion goes
  { axis: 'x', plane: 'YZ', uv: p => [p[1], p[2]], says: 'sketch x = part y, sketch y = part z' },
  { axis: 'y', plane: 'XZ', uv: p => [p[0], -p[2]], says: 'sketch x = part x, sketch y = MINUS part z' },
  { axis: 'z', plane: 'XY', uv: p => [p[0], p[1]], says: 'sketch x = part x, sketch y = part y' },
];
const MAX_POINTS = 64;

// ---------- slicing ----------
// The loops where the plane (coordinate k = h) cuts the mesh, as lists of [u, v] in the sketch's coordinates.
function slice(T, k, h, uv) {
  const segs = [];
  for (let t = 0; t < T.length; t += 9) {
    const d0 = T[t + k] - h, d1 = T[t + 3 + k] - h, d2 = T[t + 6 + k] - h;
    if ((d0 > 0 && d1 > 0 && d2 > 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0)) continue;
    const d = [d0, d1, d2], cut = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3, da = d[i], db = d[j];
      if ((da > 0) !== (db > 0)) { const s = da / (da - db), a = t + 3 * i, b = t + 3 * j; cut.push(uv([T[a] + (T[b] - T[a]) * s, T[a + 1] + (T[b + 1] - T[a + 1]) * s, T[a + 2] + (T[b + 2] - T[a + 2]) * s])); }
    }
    if (cut.length === 2 && Math.hypot(cut[0][0] - cut[1][0], cut[0][1] - cut[1][1]) > 1e-9) segs.push(cut);
  }
  return segs;
}
// Line pieces to closed loops. A scan has places it missed, so a loop often arrives in several open pieces: these
// are joined end to end across the gap, nearest ends first, when the gap is at most maxGap (0 = no bridging).
// Each loop carries .bridged, the length that was filled in.
function chain(segs, tol, maxGap = 0) {
  const key = p => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
  const at = new Map();
  segs.forEach((s, i) => { for (const e of [0, 1]) { const k = key(s[e]); if (!at.has(k)) at.set(k, []); at.get(k).push([i, e]); } });
  const used = new Uint8Array(segs.length), loops = [], open = [];
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const grow = pts => {
    for (let guard = 0; guard < segs.length + 2; guard++) {
      const end = pts[pts.length - 1], next = (at.get(key(end)) || []).find(([j]) => !used[j]);
      if (!next) break;
      used[next[0]] = 1; pts.push(segs[next[0]][1 - next[1]]);
    }
  };
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const pts = [segs[i][0], segs[i][1]];
    grow(pts); pts.reverse(); grow(pts);
    if (pts.length >= 4 && dist(pts[0], pts[pts.length - 1]) <= 20 * tol) { pts.pop(); pts.bridged = 0; loops.push(pts); }
    else if (maxGap > 0) { let len = 0; for (let q = 1; q < pts.length; q++) len += dist(pts[q - 1], pts[q]); if (len > 4 * tol) { pts.len = len; pts.bridged = 0; open.push(pts); } }
  }
  if (!open.length) return loops;
  // the longest pieces only (stray bits of a scan come by the hundred)
  open.sort((a, b) => b.len - a.len); open.length = Math.min(open.length, 120);
  for (let guard = 0; guard < 400 && open.length; guard++) {
    let best = null;
    for (let i = 0; i < open.length; i++) for (let j = i; j < open.length; j++) {
      const A = open[i], B = open[j];
      if (i === j) { const d = dist(A[0], A[A.length - 1]); if (d <= maxGap && d < 0.5 * A.len && (!best || d < best.d)) best = { d, i, j }; continue; }
      for (const ea of [0, 1]) for (const eb of [0, 1]) {
        const d = dist(ea ? A[A.length - 1] : A[0], eb ? B[B.length - 1] : B[0]);
        if (d <= maxGap && (!best || d < best.d)) best = { d, i, j, ea, eb };
      }
    }
    if (!best) break;
    const A = open[best.i];
    if (best.i === best.j) { A.bridged += best.d; open.splice(best.i, 1); if (A.length >= 4) loops.push(A); continue; }
    const B = open[best.j];
    const a = best.ea ? A : A.slice().reverse(), b = best.eb ? B.slice().reverse() : B;   // a's end meets b's start
    const J = a.concat(b); J.len = A.len + B.len + best.d; J.bridged = A.bridged + B.bridged + best.d;
    open.splice(best.j, 1); open[best.i] = J;
  }
  return loops;
}
const area = L => { let a = 0; for (let i = 0, j = L.length - 1; i < L.length; j = i++) a += L[j][0] * L[i][1] - L[i][0] * L[j][1]; return a / 2; };
const perimeter = L => { let s = 0; for (let i = 0, j = L.length - 1; i < L.length; j = i++) s += Math.hypot(L[i][0] - L[j][0], L[i][1] - L[j][1]); return s; };
function inside(L, [x, y]) { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const [xi, yi] = L[i], [xj, yj] = L[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }

// ---------- cleaning one loop ----------
function circleFit(P) {
  let sx = 0, sy = 0; for (const p of P) { sx += p[0]; sy += p[1]; }
  const mx = sx / P.length, my = sy / P.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of P) { const u = p[0] - mx, v = p[1] - my; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
  const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-12) return null;
  const a = (suuu + suvv) / 2, b = (svvv + svuu) / 2, uc = (a * svv - b * suv) / det, vc = (b * suu - a * suv) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / P.length);
  let e = 0; for (const p of P) e += (Math.hypot(p[0] - mx - uc, p[1] - my - vc) - r) ** 2;
  return { c: [mx + uc, my + vc], r, rms: Math.sqrt(e / P.length) };
}
function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1e-18, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
// Douglas-Peucker on a closed loop: returns the kept indexes, in order.
function keep(L, tol) {
  // start at the two points furthest apart, so that no real corner is lost at the seam
  let a = 0, b = 0, far = -1;
  for (let i = 0; i < L.length; i++) { const d = Math.hypot(L[i][0] - L[0][0], L[i][1] - L[0][1]); if (d > far) { far = d; a = i; } }
  far = -1; for (let i = 0; i < L.length; i++) { const d = Math.hypot(L[i][0] - L[a][0], L[i][1] - L[a][1]); if (d > far) { far = d; b = i; } }
  const on = new Uint8Array(L.length); on[a] = on[b] = 1;
  const run = (i, j) => {   // i -> j going forward (wrapping)
    const n = (j - i + L.length) % L.length; if (n < 2) return;
    let worst = -1, at = -1;
    for (let s = 1; s < n; s++) { const q = (i + s) % L.length, d = segDist(L[q], L[i], L[j]); if (d > worst) { worst = d; at = q; } }
    if (worst > tol) { on[at] = 1; run(i, at); run(at, j); }
  };
  run(a, b); run(b, a);
  const out = []; for (let i = 0; i < L.length; i++) if (on[i]) out.push(i);
  return out;
}
// A line through the raw points between two kept corners (total least squares): { p, d } or null when too few points.
function lineOf(L, i, j) {
  const pts = []; for (let q = i; ; q = (q + 1) % L.length) { pts.push(L[q]); if (q === j) break; }
  if (pts.length < 4) return null;
  const inner = pts.slice(1, -1);   // the corners themselves are rounded off on a scan
  let mx = 0, my = 0; for (const p of inner) { mx += p[0]; my += p[1]; } mx /= inner.length; my /= inner.length;
  let xx = 0, xy = 0, yy = 0; for (const p of inner) { const u = p[0] - mx, v = p[1] - my; xx += u * u; xy += u * v; yy += v * v; }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy);
  return { p: [mx, my], d: [Math.cos(th), Math.sin(th)] };
}
function meet(A, B) {
  const den = A.d[0] * B.d[1] - A.d[1] * B.d[0]; if (Math.abs(den) < 0.17) return null;   // nearly parallel (under 10°)
  const t = ((B.p[0] - A.p[0]) * B.d[1] - (B.p[1] - A.p[1]) * B.d[0]) / den;
  return [A.p[0] + A.d[0] * t, A.p[1] + A.d[1] * t];
}
// A loop as few crisp points: straight runs are fitted as lines and met at their corners, edges that are level or
// upright within 1.5° are made exactly so, and numbers are rounded to what the mesh can carry.
function clean(L, tol, digits, sharp = false) {
  let t = tol, idx = keep(L, t);
  while (idx.length > MAX_POINTS && t < 40 * tol) { t *= 1.5; idx = keep(L, t); }
  const n = idx.length;
  if (n < 3) return null;
  const lines = idx.map((i, s) => lineOf(L, i, idx[(s + 1) % n]));
  let P = idx.map((i, s) => {
    const before = lines[(s - 1 + n) % n], after = lines[s];
    const m = before && after ? meet(before, after) : null;
    return m && Math.hypot(m[0] - L[i][0], m[1] - L[i][1]) < 6 * t ? m : L[i].slice();
  });
  if (sharp) {
    // A rounded corner arrives as one or two short edges between two long straight ones: the long ones are carried on
    // to where they meet, and the corner is drawn sharp there.
    const long = idx.map((i, s) => { const j = idx[(s + 1) % n]; return !!lines[s] && Math.hypot(L[j][0] - L[i][0], L[j][1] - L[i][1]) > 4 * t; });
    const out = [];
    for (let s = 0; s < n; s++) {
      if (long[s]) continue;                       // vertices are emitted at the start of each run of short edges
      if (long[(s - 1 + n) % n]) {
        let e = s; while (!long[(e + 1) % n] && e - s < 3) e++;
        const A = lines[(s - 1 + n) % n], B = lines[(e + 1) % n], m = long[(e + 1) % n] && A && B ? meet(A, B) : null;
        let span = 0; for (let q = s; q <= e; q++) { const i = idx[q % n], j = idx[(q + 1) % n]; span += Math.hypot(L[j][0] - L[i][0], L[j][1] - L[i][1]); }
        if (m && Math.hypot(m[0] - L[idx[s]][0], m[1] - L[idx[s]][1]) < Math.min(0.8 * span + t, 6 * t)) { for (let q = s; q <= e + 1; q++) out.push([q % n, q === s ? m : null]); s = e; }
      }
    }
    if (out.length) {
      const gone = new Map(out.map(([q, m]) => [q, m]));
      const Q = []; for (let s = 0; s < n; s++) { if (!gone.has(s)) Q.push(P[s]); else if (gone.get(s)) Q.push(gone.get(s)); }
      if (Q.length >= 3) P = Q;
    }
  }
  const n2 = P.length;
  for (let pass = 0; pass < 2; pass++) for (let s = 0; s < n2; s++) {
    const a = P[s], b = P[(s + 1) % n2], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (len < 4 * t) continue;
    if (Math.abs(dy) / len < 0.026) { const y = (a[1] + b[1]) / 2; a[1] = b[1] = y; }
    else if (Math.abs(dx) / len < 0.026) { const x = (a[0] + b[0]) / 2; a[0] = b[0] = x; }
  }
  const f = 10 ** digits, rnd = v => { const r = Math.round(v * f) / f; return Object.is(r, -0) ? 0 : r; };
  P = P.map(p => [rnd(p[0]), rnd(p[1])]);
  P = P.filter((p, s) => { const q = P[(s + 1) % P.length]; return p[0] !== q[0] || p[1] !== q[1]; });
  // points that ended up on one straight line are dropped
  P = P.filter((p, s) => { const a = P[(s - 1 + P.length) % P.length], b = P[(s + 1) % P.length]; return segDist(p, a, b) > 0.4 / f || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9; });
  if (area(P) < 0) P.reverse();
  return { points: P, loose: t > tol };
}
// A round hole with a keyway or slot: the circle that most of the loop lies on, and each stretch that leaves it as a
// small closed outline that reaches into the circle (so that circle and cut-out can be cut together in one sketch).
function notched(L, noise, digits) {
  let c = circleFit(L); if (!c) return null;
  const lim = () => Math.max(0.06, 3 * noise) + 0.01 * c.r;
  let inl = L;
  // The keyway pulls a plain fit off the bore: keep the closer half first, then tighten.
  for (let pass = 0; pass < 10; pass++) {
    const res = L.map(p => Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r)), med = res.slice().sort((a, b) => a - b)[Math.floor(res.length * 0.5)];
    const band = Math.max(lim(), 1.2 * med);
    inl = L.filter((p, i) => res[i] < band); if (inl.length < 8) return null;
    c = circleFit(inl); if (!c) return null;
  }
  inl = L.filter(p => Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r) < lim());
  const off = L.map(p => Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r) >= lim());
  if (inl.length < 0.55 * L.length) return null;
  if (off.every(x => !x)) return { c: c.c, r: c.r, cuts: [] };
  const n = L.length, runs = [];
  let start = off.findIndex((x, i) => x && !off[(i - 1 + n) % n]);
  for (let guard = 0; start >= 0 && guard < n; guard++) {
    let end = start; while (off[(end + 1) % n] && end - start < n) end++;
    runs.push([start, end]);
    let nx = -1; for (let q = end + 1; q < start + n; q++) if (off[q % n] && !off[(q - 1 + n) % n]) { nx = q % n; break; }
    if (nx < 0 || nx === runs[0][0]) break; start = nx; if (start <= end % n && runs.length > 1) break;
  }
  const cuts = [];
  for (const [a, b] of runs) {
    const pts = []; for (let q = a - 1; q <= b + 1; q++) pts.push(L[(q + n) % n]);
    if (pts.length < 4) continue;
    const span = Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    const deep = Math.max(...pts.map(p => Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r)));
    if (deep < 0.3 || span < 0.3) continue;   // a dent in the scan, not a keyway
    // 2.81: a cut-out reaches out of the circle. A stretch well inside it means the outline is not a round hole at
    // all (a rounded rectangle pocket: its four corner arcs lie on one circle, the sides inside it; cut as that
    // circle, the pocket ate its own walls, -19 % volume)
    if (Math.min(...pts.map(p => Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r)) < -Math.max(0.3, 2 * lim())) return null;
    // 2.51: a keyway is a straight slot. Its two walls and its floor, measured, give four points and the true
    // width (the span between the points where the loop leaves the circle also counts the rounded mouth).
    const slot = slotOf(pts, c, deep, digits);
    if (slot) { cuts.push(slot); continue; }
    const inward = p => [c.c[0] + (p[0] - c.c[0]) * 0.7, c.c[1] + (p[1] - c.c[1]) * 0.7];
    const k = clean([inward(pts[0]), ...pts, inward(pts[pts.length - 1])], Math.max(0.1, 2 * noise), digits);
    if (k && k.points.length <= 16) cuts.push({ points: k.points, width: span, depth: deep });
  }
  // no real cut-out: a round hole with dents from the scan, when nearly all of it lies on the circle
  return cuts.length || inl.length > 0.8 * L.length ? { c: c.c, r: c.r, cuts } : null;
}
// The straight slot that a run of points off the circle describes, or null when it is not one (a flat, a round
// pocket, walls that are not parallel). Along = from the centre through the middle of the run.
function slotOf(pts, c, deep, digits) {
  const rad = p => Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r;
  const far = pts.filter(p => rad(p) > 0.5 * deep); if (far.length < 2 || deep < 0.5) return null;
  let dx = 0, dy = 0; for (const p of far) { dx += p[0] - c.c[0]; dy += p[1] - c.c[1]; }
  const l = Math.hypot(dx, dy); if (!(l > 0)) return null; dx /= l; dy /= l;
  let ab, top, d, b0, b1, w, floor;
  const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const spread = a => Math.max(...a) - Math.min(...a);
  // a keyway lies on a line through the centre: turn the direction until its two walls sit evenly about it
  for (let pass = 0; pass < 3; pass++) {
  ab = pts.map(p => [(p[0] - c.c[0]) * dx + (p[1] - c.c[1]) * dy, -(p[0] - c.c[0]) * dy + (p[1] - c.c[1]) * dx]);
  top = Math.max(...ab.map(q => q[0])); d = top - c.r; if (d < 0.5) return null;
  // the walls: points between a quarter and three quarters of the depth, on either side
  const wall = sgn => ab.filter(q => q[0] > c.r + 0.25 * d && q[0] < c.r + 0.75 * d && sgn * q[1] > 0).map(q => q[1]);
  let lo = wall(-1), hi = wall(1);
  if (!lo.length || !hi.length) {
    // a coarse loop has no point on a wall: the floor's two corners say the same
    const fl = ab.filter(q => q[0] > c.r + 0.75 * d).map(q => q[1]); if (fl.length < 2) return null;
    lo = [Math.min(...fl)]; hi = [Math.max(...fl)];
  }
  b0 = med(lo); b1 = med(hi); w = b1 - b0; if (w < 0.3 || w > 1.9 * c.r) return null;
  if (spread(lo) > Math.max(0.2, 0.15 * w) || spread(hi) > Math.max(0.2, 0.15 * w)) return null;
  // the floor is flat: the points between the walls lie near the top
  floor = ab.filter(q => q[1] > b0 + 0.25 * w && q[1] < b1 - 0.25 * w).map(q => q[0]);
  if (floor.length && top - med(floor) > Math.max(0.2, 0.15 * d)) return null;
  const t = Math.atan2((b0 + b1) / 2, c.r + d / 2); if (Math.abs(t) < 0.002) break;
  const cs = Math.cos(t), sn = Math.sin(t); [dx, dy] = [dx * cs - dy * sn, dx * sn + dy * cs];
  }
  const a1 = floor.length ? med(floor) : top, a0 = 0.7 * c.r, f = 10 ** digits;
  const P = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].map(([a, b]) => [Math.round((c.c[0] + a * dx - b * dy) * f) / f, Math.round((c.c[1] + a * dy + b * dx) * f) / f]);
  return { points: P, width: w, depth: a1 - c.r, slot: true };
}
// How far the loop's points lie from a drawn outline at most.
function away(L, P) {
  let worst = 0; const n = P.length, step = Math.max(1, Math.floor(L.length / 400));
  for (let i = 0; i < L.length; i += step) {
    const p = L[i]; let best = Infinity;
    for (let j = 0; j < n; j++) {
      const a = P[j], b = P[(j + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0, dx = p[0] - a[0] - t * ex, dy = p[1] - a[1] - t * ey, q = dx * dx + dy * dy;
      if (q < best) best = q;
    }
    if (best > worst) worst = best;
  }
  return Math.sqrt(worst);
}
function shape(L, noise, digits) {
  const c = circleFit(L), per = perimeter(L);
  if (c && Math.abs(per - 2 * Math.PI * c.r) < 0.03 * per) {
    if (c.rms < Math.max(0.012, 1.2 * noise) + 0.004 * c.r) return { circle: true, c: c.c, r: c.r };
    // a small hole with a rough wall is still a round hole: rounder than an octagon (rms 2.4 %, 5 % at the corners of its radius)
    if (noise > 0 && c.rms < Math.min(0.12, 0.021 * c.r) && L.every(p => Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r) < Math.min(0.25, 0.048 * c.r))) return { circle: true, c: c.c, r: c.r };
  }
  // An outline of straight edges keeps the same corners over a wide range of tolerances; scan ripple does not.
  // The smallest tolerance from which the corners stay is the one to use (a curved outline never settles: base).
  const base = Math.max(0.03, 1.5 * noise), cap = Math.min(0.6, 0.05 * Math.sqrt(Math.abs(area(L))));
  let tol = base;
  for (let t = base; t <= cap; t *= 1.5) { const n = keep(L, t).length; if (n <= MAX_POINTS && n === keep(L, 2.5 * t).length) { tol = t; break; } }
  const k = clean(L, tol, digits);
  if (k && tol > base) k.loose = false;
  if (k && k.points.length > 12) {
    // many points: mostly rounded corners and ripple. A coarser outline with the corners drawn sharp says the same
    // in a fraction of the text, as long as it covers the same area and stays close to the scan's line (2.51).
    let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity; for (const q of L) { if (q[0] < xa) xa = q[0]; if (q[0] > xb) xb = q[0]; if (q[1] < ya) ya = q[1]; if (q[1] > yb) yb = q[1]; }
    const d = Math.hypot(xb - xa, yb - ya), A = Math.abs(area(L));
    for (const f of [0.02, 0.012, 0.007]) {
      const c = clean(L, Math.max(0.25, Math.min(1.5, f * d)), Math.min(digits, 1), true);
      if (c && c.points.length <= 0.7 * k.points.length && Math.abs(Math.abs(area(c.points)) - A) < 0.02 * A && away(L, c.points) <= Math.max(0.6, 0.012 * d)) return { circle: false, points: c.points, loose: false, sharp: true };
    }
  }
  return k && { circle: false, ...k };
}

// ---------- one gap of a toothed outline ----------
// All teeth laid over each other (the outline's radius against its angle within one tooth pitch), averaged: the gap
// between two teeth as a closed list of points that reaches past the tip circle, to cut from a disc and repeat.
function gapOf(L, centre, teeth, tip, digits) {
  const P = 2 * Math.PI / teeth, B = 90, sum = new Float64Array(B), cnt = new Float64Array(B);
  const pol = L.map(p => [Math.hypot(p[0] - centre[0], p[1] - centre[1]), Math.atan2(p[1] - centre[1], p[0] - centre[0])]);
  // where the teeth sit: the angle (within one pitch) that the high points share
  const rmin = Math.min(...pol.map(q => q[0]));
  let cs = 0, sn = 0; for (const [r, a] of pol) if (r > rmin + 0.65 * (tip - rmin)) { cs += Math.cos(a * teeth); sn += Math.sin(a * teeth); }
  const a0 = Math.atan2(sn, cs) / teeth;   // the middle of a tooth
  // walk the outline as line pieces, so that sparse meshes fill every bin
  for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
    const steps = Math.max(1, Math.ceil(Math.hypot(L[i][0] - L[j][0], L[i][1] - L[j][1]) / (tip * P / B)));
    for (let s = 0; s < steps; s++) {
      const x = L[j][0] + (L[i][0] - L[j][0]) * s / steps - centre[0], y = L[j][1] + (L[i][1] - L[j][1]) * s / steps - centre[1];
      let ph = (Math.atan2(y, x) - a0) % P; if (ph < 0) ph += P;
      const b = Math.min(B - 1, Math.floor(ph / P * B)); sum[b] += Math.hypot(x, y); cnt[b]++;
    }
  }
  const r = Array.from(sum, (v, b) => (cnt[b] ? v / cnt[b] : NaN));
  for (let b = 0; b < B; b++) if (Number.isNaN(r[b])) { let q = 1; while (Number.isNaN(r[(b + q) % B]) && q < B) q++; r[b] = r[(b + q) % B]; }
  // a tooth is the same on both sides of its middle: average the two halves (halves the noise again)
  for (let b = 0; b < B / 2; b++) { const m = (r[b] + r[B - 1 - b]) / 2; r[b] = r[B - 1 - b] = m; }
  const prof = r.map((v, b) => { const a = a0 + (b + 0.5) / B * P; return [centre[0] + v * Math.cos(a), centre[1] + v * Math.sin(a)]; });
  const out = tip * 1.03 + 0.5, end = a => [centre[0] + out * Math.cos(a), centre[1] + out * Math.sin(a)];
  const loop = [end(a0), ...prof, end(a0 + P), end(a0 + P / 2)];
  const k = clean(loop, 0.03, digits);
  return k && { points: k.points, root: Math.min(...r), tip: Math.max(...r), middle: a0 * 180 / Math.PI };
}

// ---------- the levels along one direction ----------
// The part is cut at many heights. A level is a stretch where the outer outline stays the same; where it changes, a
// new level starts (the change is found to a hundredth, and put on a flat face that find_features measured there).
// Holes and pockets are followed through the cuts on their own, so each comes with where it starts and ends:
// a through hole is not closed again by the next level, and a blind hole gets its depth.
const centroid = L => { let a = 0, x = 0, y = 0; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const c = L[j][0] * L[i][1] - L[i][0] * L[j][1]; a += c; x += (L[j][0] + L[i][0]) * c; y += (L[j][1] + L[i][1]) * c; } return a ? [x / (3 * a), y / (3 * a)] : L[0]; };
const UNUV = [(u, v, h) => [h, u, v], (u, v, h) => [u, h, -v], (u, v, h) => [u, v, h]];
function levelsOf(T, k, feat, box, noise) {
  const lo = box.min[k], hi = box.max[k], len = hi - lo;
  if (!(len > 0)) return { levels: [], cuts: [] };
  const P = PLANES[k], tol = Math.max(1e-5, 2e-5 * Math.hypot(...box.size)), merge = Math.max(0.15, 3 * noise);
  const side = box.size.filter((_, i) => i !== k), gap = 0.15 * Math.hypot(...side), small = Math.max(0.02, 1e-4 * side[0] * side[1]);
  const across = feat.rounds.filter(r => Math.abs(r.axis[k]) < 0.9);
  const memo = new Map();
  const cut = h => {
    if (memo.has(h)) return memo.get(h);
    const loops = chain(slice(T, k, h, P.uv), tol, gap).filter(L => Math.abs(area(L)) > small);
    const depth = loops.map(L => loops.filter(M => M !== L && inside(M, L[0])).length);
    // 2.81: an island inside an opening (a boss standing inside a cast cover's wall) is an outline too, and an
    // opening in that island a hole (before, only the outermost outlines and the openings right inside them counted)
    const outer = loops.filter((_, i) => depth[i] % 2 === 0);
    // a hole that runs across the slicing direction shows as a slot here: not a hole of this direction
    const holes = loops.filter((_, i) => depth[i] % 2 === 1).map(L => ({ L, c: centroid(L), a: Math.abs(area(L)) })).filter(q => {
      const p = UNUV[k](q.c[0], q.c[1], h);
      return !across.some(r => { const d = [p[0] - r.centre[0], p[1] - r.centre[1], p[2] - r.centre[2]], t = d[0] * r.axis[0] + d[1] * r.axis[1] + d[2] * r.axis[2]; return Math.hypot(d[0] - t * r.axis[0], d[1] - t * r.axis[1], d[2] - t * r.axis[2]) < r.r * 1.1; });
    });
    const c = { h, outer, holes, outerItems: loops.map((L, i) => ({ L, c: centroid(L), a: Math.abs(area(L)), depth: depth[i] })).filter(q => q.depth % 2 === 0), A: outer.reduce((n, L) => n + Math.abs(area(L)), 0), n: outer.length };
    memo.set(h, c); return c;
  };
  const N = Math.max(64, Math.min(128, Math.round(len / 0.3))), step = len / N;
  const S = []; for (let i = 0; i < N; i++) S.push(cut(lo + (i + 0.5) * step));
  const faces = feat.faces.filter(f => Math.abs(f.normal[k]) > 0.995).map(f => f.off * Math.sign(f.normal[k]));
  const snap = h => { let best = null; for (const f of faces) if (Math.abs(f - h) <= Math.max(merge, 0.6 * step) && (best === null || Math.abs(f - h) < Math.abs(best - h))) best = f; return best; };
  const bisect = (a, b, isA) => { for (let q = 0; q < 8; q++) { const m = (a + b) / 2; if (isA(cut(m))) a = m; else b = m; } return (a + b) / 2; };

  // Each solid piece on its own: an outer outline is followed from cut to cut for as long as it stays the same. A
  // piece may be lost for a few cuts (a hole across the slicing direction splits it, or the scan missed a place) and
  // is picked up again. Outlines that keep changing (slopes, rounded transitions) form no piece.
  const maxGap = Math.ceil(0.25 * N), pieces = [];
  const like = (g, q) => Math.hypot(g.c[0] - q.c[0], g.c[1] - q.c[1]) < Math.max(0.4, 0.1 * Math.sqrt(q.a)) && Math.abs(g.a - q.a) < 0.015 * Math.max(g.a, q.a) && Math.abs(g.a0 - q.a) < 0.08 * Math.max(g.a0, q.a);
  S.forEach((c, i) => {
    for (const q of c.outerItems) {
      const g = pieces.filter(g => g.last < i && g.last >= i - maxGap && like(g, q)).sort((x, y) => Math.abs(x.a0 - q.a) - Math.abs(y.a0 - q.a))[0];
      if (g) { g.last = i; g.c = q.c; g.a = q.a; g.seen.push({ i, q }); } else pieces.push({ first: i, last: i, c: q.c, c0: q.c, a0: q.a, a: q.a, seen: [{ i, q }] });
    }
  });
  let levels = [];
  for (const g of pieces) {
    if (g.seen.length < 3) continue;
    const has = c => c.outerItems.some(q => like({ c: g.c0, a0: g.a0, a: g.a0 }, q) || like({ c: g.c, a0: g.a0, a: g.a }, q));
    let from = g.first === 0 && has(cut(lo + 0.02 * step)) ? lo : bisect(S[g.first].h, g.first === 0 ? lo : S[g.first - 1].h, has);
    let to = g.last === N - 1 && has(cut(hi - 0.02 * step)) ? hi : bisect(S[g.last].h, g.last === N - 1 ? hi : S[g.last + 1].h, has);
    // an end is put on the flat face measured there; edges are rounded, so that face may lie a little further out
    const faceAt = (h, dir) => {
      const p = UNUV[k](g.c[0], g.c[1], h); let best = null;
      for (const f of feat.faces) {
        if (Math.abs(f.normal[k]) <= 0.995) continue;
        const v = f.off * Math.sign(f.normal[k]), out = (v - h) * dir;
        if (out < -merge || out > Math.max(merge, 1.5)) continue;
        if (![0, 1, 2].every(q => q === k || (p[q] >= f.lo[q] - 1 && p[q] <= f.hi[q] + 1))) continue;
        if (best === null || (v - best) * dir > 0) best = v;
      }
      return best;
    };
    const f0 = faceAt(from, -1), f1 = faceAt(to, 1); if (f0 !== null) from = f0; if (f1 !== null) to = f1;
    if (to - from < 0.3) continue;
    // a thin piece whose outline grows or shrinks through it is a slice of a slope, not a plate
    if (Math.abs(g.a - g.a0) > 0.03 * g.a0 && to - from < 0.06 * len) continue;
    const mid = (g.first + g.last) / 2, rep = g.seen.slice().sort((x, y) => (x.q.L.bridged - y.q.L.bridged) || (Math.abs(x.i - mid) - Math.abs(y.i - mid)))[0];
    levels.push({ from, to, outer: [rep.q.L], c: rep.q.c, a: rep.q.a, open: false, island: rep.q.depth >= 2 });
  }
  // a piece that lies inside a bigger one, in outline and in height, adds nothing (the bits a cross hole leaves)
  levels = levels.filter(B => !levels.some(A => A !== B && A.a > B.a && A.from <= B.from + merge && A.to >= B.to - merge && inside(A.outer[0], B.c)));
  if (!levels.length) {   // nothing stays the same (a cone, a ball): the middle cut stands for the part
    const live = S.filter(c => c.A > 0); if (!live.length) return { levels: [], cuts: [] };
    const m = live[Math.floor(live.length / 2)];
    levels = [{ from: live[0].h - step / 2, to: live[live.length - 1].h + step / 2, outer: m.outer, c: [0, 0], a: m.A, open: true }];
  }
  // A piece that stops a little short of the piece it stands on (the rounded transition between them forms no piece)
  // is carried on to it, so that the bodies touch and join.
  for (const B of levels) for (const end of ['from', 'to']) {
    const dir = end === 'from' ? -1 : 1, h = B[end];
    if (levels.some(A => A !== B && Math.abs(A[end === 'from' ? 'to' : 'from'] - h) <= merge && (inside(A.outer[0], B.c) || inside(B.outer[0], A.c)))) continue;
    const near = levels.filter(A => A !== B && (inside(A.outer[0], B.c) || inside(B.outer[0], A.c))).map(A => A[end === 'from' ? 'to' : 'from']).filter(v => (v - h) * dir > 0 && (v - h) * dir <= Math.max(3, 4 * step));
    if (near.length) B[end] = dir < 0 ? Math.max(...near) : Math.min(...near);
  }
  // ends that meet are the same number
  const ends = levels.flatMap(l => [l.from, l.to]).sort((x, y) => x - y), same = [];
  for (const e of ends) { const grp = same[same.length - 1]; if (grp && e - grp[grp.length - 1] <= merge) grp.push(e); else same.push([e]); }
  const meet = h => { const grp = same.find(q => q.includes(h)), f = grp.map(snap).find(v => v !== null); return f !== undefined && f !== null ? f : grp.reduce((n, v) => n + v, 0) / grp.length; };
  for (const l of levels) { l.from = meet(l.from); l.to = meet(l.to); }
  levels.sort((x, y) => (x.from - y.from) || (y.a - x.a));

  // holes and pockets, followed from cut to cut
  const groups = [];
  const fits = (g, q) => Math.hypot(g.c[0] - q.c[0], g.c[1] - q.c[1]) < Math.max(0.4, 0.15 * Math.sqrt(g.a)) && Math.abs(g.a - q.a) < 0.25 * Math.max(g.a, q.a);
  S.forEach((c, i) => { for (const q of c.holes) { const g = groups.find(g => g.last >= i - 3 && fits(g, q)); if (g) { g.last = i; g.c = q.c; g.a = q.a; g.seen.push({ i, q }); } else groups.push({ first: i, last: i, c: q.c, a: q.a, seen: [{ i, q }] }); } });
  const bottom = Math.min(...levels.map(l => l.from)), top = Math.max(...levels.map(l => l.to)), marks = [...new Set(levels.flatMap(l => [l.from, l.to]))];
  const cuts = [];
  for (const g of groups) {
    if (g.seen.length < 2 || g.seen.length < 0.6 * (g.last - g.first + 1)) continue;
    const has = c => c.holes.some(q => fits(g, q));
    // Where a hole stops: at a level's face, at a floor of its own (a flat face there), or nowhere that the scan
    // shows (a scanner loses the walls deep inside a hole): then it is taken to go on to the end of the part.
    const floor = h => feat.faces.some(f => { if (Math.abs(f.normal[k]) <= 0.995 || Math.abs(f.off * Math.sign(f.normal[k]) - h) > Math.max(merge, step)) return false; const p = UNUV[k](g.c[0], g.c[1], h); return [0, 1, 2].every(q => q === k || (p[q] >= f.lo[q] - 0.5 && p[q] <= f.hi[q] + 0.5)); });
    let lost = false;
    const end = (i, dir) => {
      const out = i + dir; if (out < 0 || out >= N) return dir < 0 ? bottom : top;
      const h = bisect(S[i].h, S[out].h, has), m = marks.find(v => Math.abs(v - h) <= Math.max(merge, step));
      if (m !== undefined) return m;
      if (floor(h)) return h;
      // lost in the scan: it goes on to the end of the piece it is in
      lost = true;
      const inn = levels.filter(l => l.from <= h + merge && l.to >= h - merge && inside(l.outer[0], g.c)).map(l => (dir < 0 ? l.from : l.to));
      return inn.length ? (dir < 0 ? Math.min(...inn) : Math.max(...inn)) : h;
    };
    let from = Math.max(bottom, end(g.first, -1)), to = Math.min(top, end(g.last, 1));
    if (from - bottom < merge) from = bottom; if (top - to < merge) to = top;
    if (to - from < 0.2) continue;
    const mid = g.seen[Math.floor(g.seen.length / 2)].i, rep = g.seen.slice().sort((x, y) => (x.q.L.bridged - y.q.L.bridged) || (Math.abs(x.i - mid) - Math.abs(y.i - mid)))[0];
    cuts.push({ from, to, through: from === bottom && to === top, lost, loop: rep.q.L });
  }
  // 2.81: tapers. A cast part has draft: its bosses, rims and ribs narrow steadily, so their outline never stays the
  // same and they made no piece at all (the cover: 55 % within 0.5 mm). An outline that no piece stands for, followed
  // from cut to cut while it changes only a little each time, becomes a taper: a loft from its outline at one end to
  // its outline at the other (for Oakbloom's own build; not in the model's text).
  const tapers = [];
  if (!process.env.OAK_OFF || !String(process.env.OAK_OFF).split(',').includes('taper')) {
    const covered = (q, h) => levels.some(l => l.from - merge <= h && l.to + merge >= h && Math.hypot(l.c[0] - q.c[0], l.c[1] - q.c[1]) < Math.max(0.6, 0.15 * Math.sqrt(q.a)) && Math.abs(l.a - q.a) < 0.25 * Math.max(l.a, q.a));
    const near = (g, q) => Math.hypot(g.c[0] - q.c[0], g.c[1] - q.c[1]) < Math.max(0.6, 0.12 * Math.sqrt(q.a)) && Math.abs(g.a - q.a) < 0.08 * Math.max(g.a, q.a);
    const ch = [];
    S.forEach((c, i) => {
      for (const q of c.outerItems) {
        if (q.a < Math.max(1, 20 * small) || covered(q, c.h)) continue;
        const g = ch.find(g => g.last === i - 1 && near(g, q));
        if (g) { g.last = i; g.c = q.c; g.a = q.a; g.seen.push({ i, q }); } else ch.push({ first: i, last: i, c: q.c, a: q.a, seen: [{ i, q }] });
      }
    });
    for (const g of ch) {
      if (g.seen.length < 3) continue;
      const pick = [g.seen[0], ...(g.seen.length >= 7 ? [g.seen[Math.floor(g.seen.length / 2)]] : []), g.seen[g.seen.length - 1]];
      tapers.push({ from: S[g.first].h - step / 2, to: S[g.last].h + step / 2, sections: pick.map(x => ({ h: S[x.i].h, loop: x.q.L })), a: g.seen[0].q.a });
    }
    tapers.sort((x, y) => y.a - x.a); tapers.length = Math.min(tapers.length, 80);
  }
  // ends of cuts that meet are the same number too
  const ce = [...new Set(cuts.flatMap(c => [c.from, c.to]))].filter(v => !marks.includes(v)).sort((x, y) => x - y), grp = [];
  for (const e of ce) { const g = grp[grp.length - 1]; if (g && e - g[g.length - 1] <= merge) g.push(e); else grp.push([e]); }
  const even = h => { const g = grp.find(q => q.includes(h)); return g ? g.reduce((n, v) => n + v, 0) / g.length : h; };
  for (const c of cuts) { c.from = even(c.from); c.to = even(c.to); }
  return { levels, cuts, tapers };
}

const num = (v, digits) => { const f = 10 ** digits, r = Math.round(v * f) / f; return String(Object.is(r, -0) ? 0 : r); };
const pts = P => '[' + P.map(p => `[${p[0]},${p[1]}]`).join(',') + ']';

// The share of the surface (by area) that lies on a wall or an end face of a piece or a cut. null when the outlines
// include teeth (one gap is given, not the outline).
function covered(T, k, P, pieces, cuts, tol) {
  if (pieces.some(p => p.outlines.some(o => o.teeth))) return null;
  const shapes = [];
  for (const p of pieces) for (const o of p.outlines) shapes.push({ from: p.from, to: p.to, o });
  for (const c of cuts) shapes.push({ from: c.from, to: c.to, o: c });
  const inPoly = (Q, x, y) => { let inn = false; for (let i = 0, j = Q.length - 1; i < Q.length; j = i++) if ((Q[i][1] > y) !== (Q[j][1] > y) && x < (Q[j][0] - Q[i][0]) * (y - Q[i][1]) / (Q[j][1] - Q[i][1]) + Q[i][0]) inn = !inn; return inn; };
  const n = T.length / 9, step = Math.max(1, Math.floor(n / 6000));
  let all = 0, hit = 0;
  for (let t = 0; t < n; t += step) {
    const i = 9 * t, a = [T[i], T[i + 1], T[i + 2]], b = [T[i + 3], T[i + 4], T[i + 5]], c = [T[i + 6], T[i + 7], T[i + 8]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); if (!(w > 0)) continue;
    const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], h = m[k], [x, y] = P.uv(m);
    all += w;
    for (const s of shapes) {
      if (h < s.from - tol || h > s.to + tol) continue;
      const end = Math.abs(h - s.from) <= tol || Math.abs(h - s.to) <= tol;
      let d, inn;
      if (s.o.circle) { const r = Math.hypot(x - s.o.centre[0], y - s.o.centre[1]); d = Math.abs(r - s.o.d / 2); inn = r < s.o.d / 2; }
      else { d = away([[x, y]], s.o.points); inn = end && inPoly(s.o.points, x, y); }
      if (d <= tol || (end && inn)) { hit += w; break; }
    }
  }
  return all > 0 ? hit / all : null;
}
// 2.52: where a piece really ends. The cuts find an end where the outline stops, which is the outermost point: on
// a part with rounded edges, a fillet at a boss's foot or a face that is not quite level, that is 0.2 to 0.8 mm past
// the flat face itself (race bracket: a fifth of its surface was flat faces lying that far from the pieces' ends).
// Each end moves to the flat face the scan has there: the densest height of the surface that faces along the slicing
// direction, inside the piece's outline, within 1.5 mm. Pieces and cuts that shared an end still share it.
function trueEnds(T, k, P, levels, cuts) {
  const flat = [];
  for (let i = 0; i < T.length; i += 9) {
    const ux = T[i + 3] - T[i], uy = T[i + 4] - T[i + 1], uz = T[i + 5] - T[i + 2], vx = T[i + 6] - T[i], vy = T[i + 7] - T[i + 1], vz = T[i + 8] - T[i + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], w = Math.hypot(n[0], n[1], n[2]);
    if (!(w > 0) || Math.abs(n[k]) < 0.97 * w) continue;
    const m = [(T[i] + T[i + 3] + T[i + 6]) / 3, (T[i + 1] + T[i + 4] + T[i + 7]) / 3, (T[i + 2] + T[i + 5] + T[i + 8]) / 3], q = P.uv(m);
    flat.push([m[k], q[0], q[1], w / 2]);
  }
  flat.sort((a, b) => a[0] - b[0]);
  const inL = (loop, q) => inside(loop, q);
  const groups = new Map();   // an end height -> the loops that end there
  const note = (h, loop) => { let key = [...groups.keys()].find(v => Math.abs(v - h) < 0.05); if (key === undefined) { key = h; groups.set(key, []); } if (loop) groups.get(key).push(loop); };
  for (const lv of levels) for (const h of [lv.from, lv.to]) for (const loop of lv.outer) note(h, loop);
  const moved = new Map();
  for (const [h, loops] of groups) {
    const total = loops.reduce((a, l) => a + Math.abs(area(l)), 0); if (!(total > 0)) continue;
    const bins = new Float64Array(61); let seen = 0;   // 0.05 mm steps over h - 1.5 .. h + 1.5
    let lo = 0, hi = flat.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (flat[mid][0] < h - 1.5) lo = mid + 1; else hi = mid; }
    for (let i = lo; i < flat.length && flat[i][0] <= h + 1.5; i++) { const f = flat[i]; if (!loops.some(l => inL(l, [f[1], f[2]]))) continue; bins[Math.min(60, Math.round((f[0] - h + 1.5) / 0.05))] += f[3]; seen += f[3]; }
    if (seen < 0.05 * total) continue;
    // the densest 0.3 mm of heights, and the mean height in it
    let best = -1, at = 0; for (let b = 0; b + 6 <= 61; b++) { let a = 0; for (let j = 0; j < 6; j++) a += bins[b + j]; if (a > best) { best = a; at = b; } }
    if (best < 0.5 * seen && best < 0.1 * total) continue;   // no one face there (a slope, or two steps)
    // a pocket floor or a step close by can be the larger face: of two that both count, the one nearer the end is it
    for (let b = 0; b + 6 <= 61; b++) { let a = 0; for (let j = 0; j < 6; j++) a += bins[b + j]; if (a >= 0.8 * best && Math.abs(b + 2.5 - 30) < Math.abs(at + 2.5 - 30) - 3) at = b; }
    let sw = 0, sh = 0; for (let j = 0; j < 6; j++) { sw += bins[at + j]; sh += bins[at + j] * (h - 1.5 + 0.05 * (at + j)); }
    const to = sh / sw; if (Math.abs(to - h) > 0.04) moved.set(h, to);
  }
  if (!moved.size) return;
  const fix = v => { for (const [h, to] of moved) if (Math.abs(v - h) < 0.05) return to; return v; };
  for (const lv of levels) { const a = fix(lv.from), b = fix(lv.to); if (b - a > 0.2) { lv.from = a; lv.to = b; } }
  for (const c of cuts) { const a = fix(c.from), b = fix(c.to); if (b - a > 0.2) { c.from = a; c.to = b; } }
}
// The edge lines of the answer: [{ kind: 'round' | 'chamfer' | 'fillet', size, by: 'faces' | 'edges', at: [[x, y, z]] }].
// An end face whose edges are mostly rounded alike is named by one point on it (SolidCraft then takes all its edges);
// other edges by a point on each. Sizes go to half millimetres and never past what the piece's thickness allows
// (SolidCraft accepts a radius that is too large and eats the neighbouring face).
function edgeLines(T, k, P, pieces, cuts, box, noise, digits) {
  if (pieces.some(p => p.outlines.some(o => o.teeth))) return [];
  const tol = Math.max(1e-5, 2e-5 * Math.hypot(...box.size)), side = box.size.filter((_, i) => i !== k), gap = 0.15 * Math.hypot(...side);
  const memo = new Map();
  const loopsAt = h => { if (!memo.has(h)) memo.set(h, chain(slice(T, k, h, P.uv), tol, gap).filter(q => Math.abs(area(q)) > 0.3)); return memo.get(h); };
  const found = require('./rounding').measure(pieces, loopsAt, noise);
  const inO = (o, q) => (o.circle ? Math.hypot(q[0] - o.centre[0], q[1] - o.centre[1]) < o.d / 2 : inside(o.points, q));
  // a point on the free part of a piece's end face: inside its outline, in no cut, under no other piece
  const facePoint = (pi, oi, h) => {
    const o = pieces[pi].outlines[oi], c = o.circle ? o.centre : centroid(o.points), cand = [];
    const st = require('./rounding').stations(o);
    for (const g of st) for (const depth of [1.5, 3, 0.8]) { const s0 = g.st[Math.floor(g.st.length / 2)]; cand.push([s0.p[0] - s0.n[0] * depth, s0.p[1] - s0.n[1] * depth]); }
    cand.push(c);
    const free = q => inO(o, q) && !cuts.some(x => h >= x.from - 0.2 && h <= x.to + 0.2 && inO(x, q)) &&
      !pieces.some((pc, j) => j !== pi && (Math.abs(pc.from - h) < 0.3 || Math.abs(pc.to - h) < 0.3) && pc.outlines.some(x => !x.teeth && inO(x, q)));
    return cand.find(free) || null;
  };
  const half = v => Math.round(v * 2) / 2, down = v => Math.floor(v * 2 + 1e-9) / 2;
  const R = require('./rounding');
  const lines = new Map();
  const add = (kind, size, by, pts) => { const key = `${kind} ${size} ${by}`; if (!lines.has(key)) lines.set(key, { kind, size, by, at: [] }); lines.get(key).at.push(...pts); };
  const ends = new Map();
  for (const f of found) { const key = `${f.piece} ${f.outline} ${f.end}`; if (!ends.has(key)) ends.set(key, []); ends.get(key).push(f); }
  const loopOf = o => (o.circle ? Array.from({ length: 48 }, (_, i) => [o.centre[0] + o.d / 2 * Math.cos(i * Math.PI / 24), o.centre[1] + o.d / 2 * Math.sin(i * Math.PI / 24)]) : o.points);
  for (const list of ends.values()) {
    const f0 = list[0], pc = pieces[f0.piece], o = pc.outlines[f0.outline], thick = pc.to - pc.from, cap = down(0.45 * thick);
    const sized = f => Math.min(half(f.size), cap);
    // an end face with a hole or pocket in it, or with another piece on it, is not rounded as a face: SolidCraft
    // would round those edges too (seen: counterbores rounded, a pocketed face refused)
    const busy = cuts.some(x => f0.at >= x.from - 0.2 && f0.at <= x.to + 0.2 && inO(o, x.circle ? x.centre : x.points[0])) ||
      pieces.some((q, j) => j !== f0.piece && (Math.abs(q.from - f0.at) < 0.3 || Math.abs(q.to - f0.at) < 0.3) && q.outlines.some(x => !x.teeth && inO(o, x.circle ? x.centre : centroid(x.points))));
    const convex = list.filter(f => f.kind !== 'fillet').sort((a, b) => b.share - a.share);
    if (convex.length && sized(convex[0]) >= 1) {
      const f = convex[0], fp = f.share >= 0.5 && !busy ? facePoint(f.piece, f.outline, f.at) : null;
      if (fp) add(f.kind, sized(f), 'faces', [UNUV[k](fp[0], fp[1], f.at)]);
      else if (f.share >= 0.15 && f.edges.length <= 8) add(f.kind, sized(f), 'edges', f.edges.map(m => UNUV[k](m[0], m[1], f.at)));
    }
    // a fillet's edge lies on the end face of the piece this one stands on (the two may overlap a little); its size
    // is held to what the faces beside the edge allow: a third of the edge's own length, and the room on the foot face
    // out to that piece's outline (SolidCraft refuses a larger one: seen R6 where 3.2 and 5.9 fit)
    let foot = f0.at, under = null, best = 1.5;
    pieces.forEach((q, j) => { if (j !== f0.piece) for (const v of [q.from, q.to]) if (Math.abs(v - f0.at) < best) { best = Math.abs(v - f0.at); foot = v; under = q; } });
    for (const f of list.filter(x => x.kind === 'fillet')) {
      if (f.share < 0.1 || f.edges.length > 6) continue;
      for (const g of f.geo) {
        let room = g.round ? Infinity : 0.3 * g.len;
        if (under) { const c = R.crossing(under.outlines.filter(x => !x.teeth).map(loopOf), [g.mid[0] + 0.05 * g.n[0], g.mid[1] + 0.05 * g.n[1]], g.n, 40); if (c !== null && c > 0) room = Math.min(room, 0.9 * c); }
        const size = Math.min(sized(f), down(room));
        if (size >= 1) add('fillet', size, 'edges', [UNUV[k](g.mid[0], g.mid[1], foot)]);
      }
    }
  }
  // fillets between pieces first (they change which edges a face has least), then the rounds and chamfers
  return [...lines.values()].sort((a, b) => (a.kind === 'fillet' ? 0 : 1) - (b.kind === 'fillet' ? 0 : 1) || b.size - a.size);
}
function find(file, opts = {}) {
  let T = p3.readMesh(file);
  if (T.length / 9 < 4) throw new Error('the mesh has too few triangles');
  // the same axes as find_features and view_part use
  const own = T.length / 9 > 20 ? p3.partAxes(T) : null, turned = p3.turnOf(own, T);
  if (turned > 0) T = p3.toFrame(T, own);
  const feat = require('../host').lib('features').find(file).data, box = p3.boxOf(T), noise = typeof opts.noise === 'number' ? opts.noise : p3.scanNoise(T);   // opts.noise: tests with stacked made-up meshes
  const digits = noise > 0.03 ? 1 : 2;
  const want = String(opts.along || '').trim().toLowerCase();
  if (want && !['x', 'y', 'z'].includes(want)) throw new Error('"along" must be x, y or z');
  const across = k => feat.rounds.filter(r => Math.abs(r.axis[k]) < 0.9).length;
  let k, levels, cuts, tapers = [];
  const sliced = i => { const r = levelsOf(T, i, feat, box, noise); return r.levels.length ? r : null; };
  if (want) { k = 'xyz'.indexOf(want); const r = sliced(k); if (r) ({ levels, cuts, tapers = [] } = r); }
  else {
    // The direction that needs the fewest sketches and leaves the fewest holes out; a toothed outline decides it.
    let best = null;
    for (let i = 0; i < 3; i++) {
      const r = sliced(i); if (!r) continue;
      const score = r.levels.length + 2 * across(i) + r.levels.filter(l => l.open).length + r.levels.reduce((n, l) => n + l.outer.length, 0) / 20 - (feat.outlines.some(o => Math.abs(o.axis[i]) > 0.9) ? 100 : 0);
      if (!best || score < best.score) best = { score, i, r };
    }
    if (!best) throw new Error('no closed outline was found in this file (is the mesh open or empty?)');
    k = best.i; ({ levels, cuts, tapers = [] } = best.r);
  }
  if (!levels) throw new Error(`no closed outline was found along ${'xyz'[k]}; try another direction`);
  const P = PLANES[k], ax = P.axis, L = [];
  // (not on the stacked made-up meshes of the tests, which have a flat face inside the part at every layer)
  if (typeof opts.noise !== 'number') trueEnds(T, k, P, levels, cuts);
  const at = c => `[${num(c[0], digits)},${num(c[1], digits)}]`;
  L.push(`Sketches of ${path.basename(file)}, sliced along ${ax}: ${levels.length} piece${levels.length > 1 ? 's' : ''}. Sketch plane ${P.plane} (${P.says}); points are [sketch x, sketch y] in mm.`);
  if (turned > 0) L.push('The part lies turned in its file: these are the part\'s own axes, the same as find_features uses.');
  let n = 0; const data = [];
  for (const lv of levels) {
    n++;
    // 2.57: the sketch offset and the extrude written out per piece (gear on the test PC: 2 of 6 runs drew a piece on the
    // plane with no offset, so the whole part sat 7.7 mm too high)
    const th = num(+num(lv.to, digits) - +num(lv.from, digits), digits);
    L.push(`PIECE ${n}: ${ax} from ${num(lv.from, digits)} to ${num(lv.to, digits)} (${th} thick${lv.open ? ', about: the outline changes all the way' : ''}): sketch on ${P.plane} at offset ${num(lv.from, digits)}, extrude ${th}.`);
    const out = { from: lv.from, to: lv.to, outlines: [], ...(lv.island ? { island: true } : {}) };
    for (const loop of lv.outer) {
      const s = shape(loop, noise, digits); if (!s) continue;
      const tooth = feat.outlines.find(o => Math.abs(o.axis[k]) > 0.9 && o.teeth >= 5);
      if (tooth && !s.circle) {
        const c = P.uv(tooth.centre), g = gapOf(loop, c, tooth.teeth, tooth.tip, digits);
        if (g) {
          L.push(`- outline: ${tooth.teeth} teeth around ${at(c)}. Draw a circle Ø${num(2 * g.tip, digits)} (the tips) as the body, then cut this ONE gap between two teeth and repeat the cut ${tooth.teeth} times around that centre: ${pts(g.points)}`);
          out.outlines.push({ teeth: tooth.teeth, centre: c, tip: g.tip, root: g.root, gap: g.points });
          continue;
        }
      }
      if (s.circle) { L.push(`- outline: circle Ø${num(2 * s.r, digits)} at ${at(s.c)}`); out.outlines.push({ circle: true, centre: s.c, d: 2 * s.r }); }
      else { L.push(`- outline, ${s.points.length} points${s.loose ? ' (curved: simplified)' : s.sharp ? ' (rounded corners drawn sharp)' : ''}: ${pts(s.points)}`); out.outlines.push({ points: s.points }); }
    }
    data.push(out);
  }
  // the cuts: same place and size on one line
  const cutData = [], lines = new Map();
  const where = c => (c.through ? 'through the whole part' : `${ax} from ${num(c.from, digits)} to ${num(c.to, digits)} (${num(+num(c.to, digits) - +num(c.from, digits), digits)} deep)`);
  for (const c of cuts.sort((x, y) => (y.through - x.through) || (x.from - y.from))) {
    const s = shape(c.loop, noise, digits), nk = s && !s.circle ? notched(c.loop, noise, digits) : null;
    const round = s && s.circle ? { c: s.c, r: s.r } : nk && !nk.cuts.length ? nk : null;
    const d = { from: c.from, to: c.to, through: c.through };
    if (round) {
      let key = [...lines.keys()].find(q => lines.get(q).where === where(c) && Math.abs(lines.get(q).sum / lines.get(q).at.length - 2 * round.r) < 0.15);
      if (!key) { key = `r${cutData.length}`; lines.set(key, { where: where(c), sum: 0, at: [] }); }
      lines.get(key).sum += 2 * round.r;
      lines.get(key).at.push(at(round.c)); cutData.push({ ...d, circle: true, centre: round.c, d: 2 * round.r });
    } else if (nk) {
      lines.set(`k${cutData.length}`, { text: `- ${where(c)}: circle Ø${num(2 * nk.r, digits)} at ${at(nk.c)} with ${nk.cuts.length > 1 ? nk.cuts.length + ' cut-outs' : nk.cuts[0].slot ? 'a keyway' : 'a cut-out (keyway or slot)'}: in the same sketch ${nk.cuts.map(q => `the closed line ${pts(q.points)} (${num(q.width, 1)} wide, ${num(q.depth, 1)} deep)`).join(' and ')}` });
      cutData.push({ ...d, circle: true, centre: nk.c, d: 2 * nk.r, cuts: nk.cuts.map(q => q.points) });
    } else if (s) {
      lines.set(`p${cutData.length}`, { text: `- ${where(c)}: closed line, ${s.points.length} points: ${pts(s.points)}` });
      cutData.push({ ...d, points: s.points });
    }
  }
  if (lines.size) {
    L.push('CUTS (holes and pockets; make them after the pieces are joined):');
    for (const v of lines.values()) L.push(v.text || `- ${v.where}: ${v.at.length > 1 ? v.at.length + ' circles' : 'circle'} Ø${num(v.sum / v.at.length, 1)} at ${v.at.join(', ')}`);
  }
  const left = feat.rounds.filter(r => Math.abs(r.axis[k]) < 0.9);
  // 2.51: how much of the part's surface these pieces and cuts account for. Slopes, ribs and rounded edges are not
  // in a stack of straight pieces; saying so keeps the model from chasing them after the comparison.
  const share = covered(T, k, P, data, cutData, 0.3 + 2 * noise);
  // 2.52: rounded edges, chamfers and fillets between pieces, measured from the same cuts (lib/rounding.js).
  // Measured and checked by hand in SolidCraft (the edges build exactly), but NOT given to the model yet: on the race
  // bracket 35 edge picks raised the match by 2 points (53 to 55 % within 0.10 mm) and 8 of them were refused. They
  // are listed only when asked for (opts.edges, or OAK_EDGES=1 for tests) until they earn their tokens and steps.
  // 2.61: measured for Oakbloom's own build too (opts.measure): the app tries them itself, one point at a time, and keeps
  // them only when the part matches the scan at least as well; the model's text stays without them.
  const show = !!(opts.edges || process.env.OAK_EDGES === '1');
  let edges = [];
  if (show || opts.measure) { try { edges = edgeLines(T, k, P, data, cutData, box, noise, digits); } catch (e) { if (show) throw e; } }
  // 2.77: round sizes checked by a circle fit across the edge (Oakbloom's own build; the model's text keeps the first sizes)
  let edgesBuild = edges;
  if (opts.measure && edges.length && !String(process.env.OAK_OFF || '').split(',').includes('edgefit')) { try { edgesBuild = require('./fill').refineEdges(T, k, data, edges); } catch { edgesBuild = edges; } }
  // 2.62: what the pieces miss (slopes, ribs across the slicing direction) as thin slabs along another axis, for
  // Oakbloom's own build only (lib/fill.js); not in the model's text. As stepped slabs (round 265 on the test PC) the race
  // bracket's scan-to-model rose 81 -> 88 % within 0.3 mm, but the 2 mm stairs stuck out (model-to-scan 83 -> 81), the
  // build took 3 minutes longer and the STEP grew from 0.6 to 2.9 MB.
  let fill = [];
  // 2.63: smooth lofts through the slabs' cross-sections are the default (OAK_FILL=slabs for the stepped slabs, off for none).
  let lofts = [];
  const fillMode = process.env.OAK_FILL || 'loft';
  if (opts.measure && fillMode !== 'off') { try { const F = require('./fill'); fill = F.slabs(T, k, { levels: data, cuts: cutData }, box).slabs; if (fillMode !== 'slabs') { lofts = F.lofts(fill); fill = []; } } catch { fill = []; lofts = []; } }
  // 2.77: rounded plate faces measured per piece end; Oakbloom rounds the piece on its own before joining it (as the
  // guide rounds a plate before fusing it), and keeps that only if the part gets closer to the scan.
  if (opts.measure && !String(process.env.OAK_OFF || '').split(',').includes('plateround') && !data.some(p => p.outlines.some(o => o.teeth))) {
    try {
      require('./fill').endRounds(T, k, data, box).forEach((r, i) => {
        if (r.from || r.to) data[i].round = { from: r.from, to: r.to };
        // 2.78: a side rounded much more than its face: an edge round after joining
        for (const sd of r.sides) if (!edgesBuild.some(e => (e.at || []).some(q => Math.hypot(q[0] - sd.at[0], q[1] - sd.at[1], q[2] - sd.at[2]) < 3))) edgesBuild = [...edgesBuild, { kind: 'round', size: sd.r, by: 'edges', at: [sd.at] }];
      });
    } catch { /* no rounds */ }
  }
  // 2.69: curved outline edges as points through the scan, for Oakbloom's own build only (lib/curves.js); not in the model's text.
  let curves = 0;
  if (opts.measure && !String(process.env.OAK_OFF || '').split(',').includes('curves') && !data.some(p => p.outlines.some(o => o.teeth))) {
    try {
      const tol = Math.max(1e-5, 2e-5 * Math.hypot(...box.size)), side = box.size.filter((_, i) => i !== k), gap = 0.15 * Math.hypot(...side);
      curves = require('./curves').mark(data, cutData, h => chain(slice(T, k, h, P.uv), tol, gap).filter(q => Math.abs(area(q)) > 0.3), noise);
    } catch { curves = 0; }
  }
  if (show && edges.length) {
    L.push('EDGES (do these last, one call per line; if a call fails, try its points one at a time and leave out the ones that fail):');
    for (const e of edges) L.push(`- ${e.kind} ${num(e.size, 1)}: ${e.by} ${JSON.stringify(e.at.map(q => q.map(v => +num(v, 1))))}`);
  }
  if (left.length) L.push(`Not in these sketches: ${left.length} round hole${left.length > 1 ? 's or bosses' : ' or boss'} across the slicing direction (take ${left.length > 1 ? 'them' : 'it'} from find_features).`);
  if (share !== null && share < 0.85) L.push(`These pieces and cuts are about ${Math.round(share * 20) * 5} % of the part's surface. The rest (slopes, ribs, rounded edges) is not in them: compare_to_scan will show it as off, and that is expected. Build what is here, export the STEP and say what is left out.`);
  L.push(`To build: each piece as written, extruded toward + (not symmetric); the first as a new body, the others joined. Then one sketch per CUTS line: "through" is cut through everything in both directions, another is drawn at offset = its "from" and cut by its depth toward + as well. Keep hole sizes as written.`);
  // 2.81: tapers as smooth lofts (resampled ends, turned to lie on each other), Oakbloom's own build only
  let tapersOut = [];
  if (opts.measure && tapers.length) {
    try {
      const F = require('./fill');
      tapersOut = tapers.map(t => {
        const sec = t.sections.map(x => ({ offset: Math.round(x.h * 100) / 100, loop: F.resample(x.loop, 48) }));
        for (let i = 1; i < sec.length; i++) {
          const A = sec[i - 1].loop, B = sec[i].loop, n = B.length; let best = 0, bd = Infinity;
          for (let sh = 0; sh < n; sh++) { let dd = 0; for (let j = 0; j < n; j++) { const q = B[(j + sh) % n]; dd += (q[0] - A[j][0]) ** 2 + (q[1] - A[j][1]) ** 2; } if (dd < bd) { bd = dd; best = sh; } }
          sec[i].loop = [...B.slice(best), ...B.slice(0, best)];
        }
        sec[0].offset = Math.round(t.from * 100) / 100; sec[sec.length - 1].offset = Math.round(t.to * 100) / 100;
        return { plane: P.plane, sections: sec };
      });
    } catch { tapersOut = []; }
  }
  return { ok: true, text: L.join('\n'), summary: `${levels.length} piece${levels.length > 1 ? 's' : ''} along ${ax}`, sources: [], data: { along: ax, plane: P.plane, levels: data, cuts: cutData, edges: edgesBuild, fill, lofts, tapers: tapersOut, share, curves } };
}

module.exports = { find, slice, chain, clean, area, shape, PLANES, trueEnds };
