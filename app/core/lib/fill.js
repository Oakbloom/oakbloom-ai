// Oakbloom Core - what the pieces miss, built from thin slabs along another axis (2.62).
// part_sketches cuts the part along one axis into straight pieces. Slopes and ribs that run across that axis (the race
// bracket's two curved ribs: about 6 % of its volume) are not in any piece. Here the scan's solid is compared with the
// pieces on a grid of small cells; what is solid in the scan and in no piece, once skins thinner than about a millimetre
// are taken away, is split into lumps; each lump is cut into slabs STEP mm thick along whichever other axis leaves the
// least outside the scan, and each slab's outline (the cells that are solid in most of its layers) is traced.
// Oakbloom builds them itself (lib/bestpart.js fillCommands) and keeps them only when the part then matches the scan at
// least as well. Nothing of this goes to the model. No packages.
'use strict';
const S = require('./sketches');

const UV_AXES = [[1, 2, 1], [0, 2, -1], [0, 1, 1]];   // for slicing axis k: the xyz axis of sketch u, of sketch v, and v's sign

// Outline loops of a 2D cell mask (W x H, cells of size c starting at (u0, v0)): boundary edges joined into loops.
function trace(mask, W, H, u0, v0, c) {
  const on = (a, b) => a >= 0 && b >= 0 && a < W && b < H && mask[a + b * W];
  const next = new Map();   // directed boundary edges, solid on the left: start corner -> end corners
  const key = (a, b) => a * 100003 + b;
  const add = (a1, b1, a2, b2) => { const k = key(a1, b1); if (!next.has(k)) next.set(k, []); next.get(k).push([a2, b2]); };
  for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
    if (!mask[a + b * W]) continue;
    if (!on(a, b - 1)) add(a, b, a + 1, b);
    if (!on(a + 1, b)) add(a + 1, b, a + 1, b + 1);
    if (!on(a, b + 1)) add(a + 1, b + 1, a, b + 1);
    if (!on(a - 1, b)) add(a, b + 1, a, b);
  }
  const loops = [];
  for (const [k0, list] of next) {
    while (list.length) {
      const start = [Math.floor(k0 / 100003), k0 % 100003], L = [start];
      let cur = list.pop();
      for (let guard = 0; guard < 1e6; guard++) {
        if (cur[0] === start[0] && cur[1] === start[1]) break;
        L.push(cur);
        const nx = next.get(key(cur[0], cur[1]));
        if (!nx || !nx.length) break;
        cur = nx.pop();
      }
      if (L.length >= 4) loops.push(L.map(([a, b]) => [u0 + a * c, v0 + b * c]));
    }
  }
  return loops;
}
// Fewer points: Douglas-Peucker on a closed loop, within tol.
function simplify(L, tol) {
  if (L.length < 5) return L;
  const dp = (pts) => {
    if (pts.length < 3) return pts;
    const [a, b] = [pts[0], pts[pts.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1e-9;
    let worst = -1, at = 0;
    for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((pts[i][0] - a[0]) * dy - (pts[i][1] - a[1]) * dx) / len; if (d > worst) { worst = d; at = i; } }
    if (worst <= tol) return [a, b];
    const l = dp(pts.slice(0, at + 1)), r = dp(pts.slice(at));
    return [...l.slice(0, -1), ...r];
  };
  let far = 0, fd = -1;
  for (let i = 1; i < L.length; i++) { const d = Math.hypot(L[i][0] - L[0][0], L[i][1] - L[0][1]); if (d > fd) { fd = d; far = i; } }
  const a = dp(L.slice(0, far + 1)), b = dp([...L.slice(far), L[0]]);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
const area = L => { let s = 0; for (let i = 0, j = L.length - 1; i < L.length; j = i++) s += (L[j][0] - L[i][0]) * (L[j][1] + L[i][1]); return s / 2; };

// T: the mesh in the part's own axes (as part_sketches reads it); d: { levels, cuts } as part_sketches found them;
// k: the slicing axis. Returns { slabs: [{ plane, offset, distance, loops: [[[u, v], ...]] }], lumps, resid, scan, covered, outside } (mm³).
function slabs(T, k, d, box, opts = {}) {
  if (d.levels.some(l => l.outlines.some(o => o.teeth))) return { slabs: [], lumps: [], cell: 0, scan: 0, resid: 0, covered: 0, outside: 0 };   // a gear: its teeth are drawn another way
  const size = box.size, vol = size[0] * size[1] * size[2];
  let c = opts.cell || Math.max(0.5, Math.cbrt(vol / 12e6));
  const STEP = opts.step || 2;
  const D = [0, 1, 2].map(i => Math.max(1, Math.ceil(size[i] / c) + 2)), lo = [0, 1, 2].map(i => box.min[i] - c);
  const N = D[0] * D[1] * D[2], idx = (x, y, z) => x + D[0] * (y + D[1] * z);
  const IN = new Uint8Array(N), G = new Uint8Array(N), PC = opts.zones === false ? null : new Uint8Array(N);   // PC (2.77): inside a piece
  const [iu, iv, sv] = UV_AXES[k];
  const inside = (L, [x, y]) => { let s = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const [xi, yi] = L[i], [xj, yj] = L[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) s = !s; } return s; };
  const inOut = (o, q) => (o.circle ? Math.hypot(q[0] - o.centre[0], q[1] - o.centre[1]) < o.d / 2 : inside(o.points, q));
  const tol = Math.max(1e-5, 2e-5 * Math.hypot(...size));
  let scanV = 0, resV = 0;
  for (let a = 0; a < D[k]; a++) {
    const h = lo[k] + (a + 0.5) * c;
    const loops = S.chain(S.slice(T, k, h, S.PLANES[k].uv), tol, 0.15 * Math.hypot(size[iu], size[iv])).filter(L => Math.abs(S.area(L)) > 0.3);
    const lv = d.levels.filter(l => h >= l.from && h <= l.to), cu = (d.cuts || []).filter(q => q.through || (h >= q.from && h <= q.to));
    if (PC) for (let bv = 0; bv < D[iv]; bv++) {   // the pieces on this layer, row by row
      const v = sv * (lo[iv] + (bv + 0.5) * c);
      const on = spans(lv.flatMap(l => l.outlines.filter(o => !o.teeth)), v), off = spans(cu, v);
      if (!on.length) continue;
      for (let bu = 0; bu < D[iu]; bu++) {
        const u = lo[iu] + (bu + 0.5) * c;
        if (!on.some(([a0, a1]) => u >= a0 && u <= a1) || off.some(([a0, a1]) => u >= a0 && u <= a1)) continue;
        const p = [0, 0, 0]; p[k] = a; p[iu] = bu; p[iv] = bv; PC[idx(p[0], p[1], p[2])] = 1;
      }
    }
    if (!loops.length) continue;
    for (let bv = 0; bv < D[iv]; bv++) {
      const v = sv * (lo[iv] + (bv + 0.5) * c), xs = [];
      for (const L of loops) for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const p = L[j], q = L[i]; if ((p[1] > v) !== (q[1] > v)) xs.push(p[0] + (v - p[1]) * (q[0] - p[0]) / (q[1] - p[1])); }
      if (xs.length < 2) continue;
      xs.sort((x1, x2) => x1 - x2);
      let x = 0;
      for (let bu = 0; bu < D[iu]; bu++) {
        const u = lo[iu] + (bu + 0.5) * c;
        while (x < xs.length && xs[x] < u) x++;
        if (!(x % 2)) continue;
        const p = [0, 0, 0]; p[k] = a; p[iu] = bu; p[iv] = bv;
        const q = idx(p[0], p[1], p[2]);
        IN[q] = 1; scanV++;
        let solid = lv.some(l => l.outlines.some(o => !o.teeth && inOut(o, [u, v])));
        if (solid && cu.some(o => inOut(o, [u, v]))) solid = false;
        if (!solid) { G[q] = 1; resV++; }
      }
    }
  }
  // Skins thinner than about a millimetre (scan ripple, walls a little off) are not lumps: open the set (erode, dilate).
  const R = Math.max(1, Math.round(0.6 / c));
  const step6 = (src, keep) => { const o = new Uint8Array(N); for (let z = 1; z < D[2] - 1; z++) for (let y = 1; y < D[1] - 1; y++) for (let x = 1; x < D[0] - 1; x++) { const q = idx(x, y, z); const n = [src[q - 1], src[q + 1], src[q - D[0]], src[q + D[0]], src[q - D[0] * D[1]], src[q + D[0] * D[1]]]; if (keep ? src[q] && n.every(Boolean) : src[q] || n.some(Boolean)) o[q] = 1; } return o; };
  let E = G; for (let i = 0; i < R; i++) E = step6(E, true);
  for (let i = 0; i < R; i++) E = step6(E, false);
  for (let q = 0; q < N; q++) E[q] = E[q] && G[q] ? 1 : 0;
  // Lumps: at least 0.4 % of the part's volume (and 150 mm³).
  const MIN_LUMP = opts.minLump || Math.max(150, 0.004 * scanV * c ** 3);
  const seen = new Uint8Array(N), out = [], lumps = [];
  let covered = 0, outside = 0;
  for (let q0 = 0; q0 < N; q0++) {
    if (!E[q0] || seen[q0]) continue;
    const st = [q0], pts = []; seen[q0] = 1;
    while (st.length) { const q = st.pop(); pts.push(q); for (const nb of [q - 1, q + 1, q - D[0], q + D[0], q - D[0] * D[1], q + D[0] * D[1]]) if (nb >= 0 && nb < N && E[nb] && !seen[nb]) { seen[nb] = 1; st.push(nb); } }
    if (pts.length * c ** 3 < MIN_LUMP) continue;
    const P = pts.map(q => [q % D[0], Math.floor(q / D[0]) % D[1], Math.floor(q / (D[0] * D[1]))]);
    let best = null;
    for (const J of [0, 1, 2].filter(i => i !== k)) {
      const [o1, o2] = [0, 1, 2].filter(i => i !== J);
      let mn = Infinity, mx = -Infinity; for (const p of P) { mn = Math.min(mn, p[J]); mx = Math.max(mx, p[J]); }
      const per = Math.max(1, Math.round(STEP / c)), plan = [];
      let cov = 0, over = 0;
      for (let t0 = mn; t0 <= mx; t0 += per) {
        const cnt = new Map(), layers = Math.min(per, mx - t0 + 1);
        for (const p of P) if (p[J] >= t0 && p[J] < t0 + per) { const kk = p[o1] + p[o2] * 100003; cnt.set(kk, (cnt.get(kk) || 0) + 1); }
        const cells = [...cnt].filter(([, n]) => 2 * n >= layers).map(([kk]) => [kk % 100003, Math.floor(kk / 100003)]);
        if (!cells.length) continue;
        for (const [a1, a2] of cells) for (let t = t0; t < t0 + layers; t++) { const p = [0, 0, 0]; p[J] = t; p[o1] = a1; p[o2] = a2; const q = idx(p[0], p[1], p[2]); if (G[q]) cov++; else if (!IN[q]) over++; }
        plan.push({ t0, layers, cells });
      }
      const score = cov - 3 * over;
      if (!best || score > best.score) best = { J, o1, o2, plan, cov, over, score };
    }
    if (!best || best.cov < 0.6 * pts.length) continue;
    lumps.push({ cells: pts.length, along: 'xyz'[best.J] });
    covered += best.cov; outside += best.over;
    // Each slab: the outline of its cells in the sketch plane square to J.
    const plane = S.PLANES[best.J], left = [];
    for (const sl of best.plan) {
      let a1n = Infinity, a1x = -Infinity, a2n = Infinity, a2x = -Infinity;
      for (const [a1, a2] of sl.cells) { a1n = Math.min(a1n, a1); a1x = Math.max(a1x, a1); a2n = Math.min(a2n, a2); a2x = Math.max(a2x, a2); }
      const W = a1x - a1n + 1, H = a2x - a2n + 1, m = new Uint8Array(W * H);
      for (const [a1, a2] of sl.cells) m[(a1 - a1n) + (a2 - a2n) * W] = 1;
      // 2.77: a loft keeps only each section's largest outline; the cells of its other outlines (the far side of a
      // boss with a hole at the end of an arm, race bracket) are left over for ramps
      if (opts.ramp !== false) for (const comp of parts2d(m, W, H).slice(1)) for (const at of comp) for (let t = sl.t0; t < sl.t0 + sl.layers; t++) {
        const p = [0, 0, 0]; p[best.J] = t; p[best.o1] = a1n + at % W; p[best.o2] = a2n + Math.floor(at / W);
        const q = idx(p[0], p[1], p[2]); if (G[q]) left.push(p);
      }
      const loops3 = trace(m, W, H, lo[best.o1] + a1n * c, lo[best.o2] + a2n * c, c);
      const loops = [];
      for (const L of loops3) {
        if (area(L) <= 0) continue;   // outer loops only (holes in a slab are left full)
        const uv = L.map(([w1, w2]) => { const p = [0, 0, 0]; p[best.o1] = w1; p[best.o2] = w2; return plane.uv(p); });
        const s = simplify(uv, Math.max(0.25, 0.6 * c)).map(q => q.map(v => Math.round(v * 100) / 100));
        if (s.length >= 3 && Math.abs(area(s)) >= Math.max(2, 8 * c * c)) loops.push(s);
      }
      if (!loops.length) continue;
      out.push({ lump: lumps.length - 1, plane: plane.plane, offset: Math.round((lo[best.J] + sl.t0 * c) * 100) / 100, distance: Math.round(sl.layers * c * 100) / 100, loops });
    }
    // 2.77: each piece left over (3D neighbours), big enough, as a ramp: its plan along k, kept within its side view
    const lset = new Map(left.map(p => [idx(p[0], p[1], p[2]), p])), done = new Set();
    for (const q0 of lset.keys()) {
      if (done.has(q0)) continue;
      const st = [q0], comp = []; done.add(q0);
      while (st.length) { const q = st.pop(); comp.push(lset.get(q)); for (const nb of [q - 1, q + 1, q - D[0], q + D[0], q - D[0] * D[1], q + D[0] * D[1]]) if (lset.has(nb) && !done.has(nb)) { done.add(nb); st.push(nb); } }
      if (comp.length * c ** 3 < Math.max(30, MIN_LUMP / 5)) continue;
      const r = rampOf(comp, k, best.J, G, IN, idx, lo, c);
      if (!r || r.score <= 0.5 * comp.length) continue;
      covered += r.cov; outside += r.over;
      out.push({ lump: lumps.length - 1, kind: 'ramp', plan: r.plan, side: r.side });
    }
  }
  // 2.77: zones where the pieces step past the scan on both sides (a sloped web drawn as stairs): rebuilt from the scan
  // as a ramp (plan within side view) in place of what the pieces put there, where that is clearly closer.
  const ends = [...new Set(d.levels.flatMap(l => [l.from, l.to]))];
  if (PC) for (const z of zonesOf(IN, PC, D, idx, lo, c, k, MIN_LUMP, step6, R, ends)) out.push(z);
  const mm3 = v => Math.round(v * c ** 3);
  return { slabs: out, lumps, cell: c, scan: mm3(scanV), resid: mm3(resV), covered: mm3(covered), outside: mm3(outside) };
}

// 2.77: rounded plate faces. For each piece end, how far in the scan's outline has moved at depths t from the end
// (median over points along the piece's own outline, so other pieces through that plane count little), fitted to a
// round of radius r: inset(t) = r - sqrt(r^2 - (r - t)^2). Returns [{ from: r | 0, to: r | 0 }] per level.
function endRounds(T, k, levels, box) {
  const size = box.size, tol = Math.max(1e-5, 2e-5 * Math.hypot(...size)), uv = S.PLANES[k].uv;
  const [iu, iv] = UV_AXES[k], gap = 0.15 * Math.hypot(size[iu], size[iv]);
  const ring = o => {
    const P = o.circle ? Array.from({ length: 72 }, (_, i) => [o.centre[0] + o.d / 2 * Math.cos(i * Math.PI / 36), o.centre[1] + o.d / 2 * Math.sin(i * Math.PI / 36)]) : (o.points || []);
    const out = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len)), side = { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], len };
      for (let j = 0; j < n; j++) { const q = [a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]; q.side = side; out.push(q); }
    }
    return out;
  };
  const fitR = meas => { let best = null; for (let r = 0.5; r <= 9.001; r += 0.1) { const e = meas.reduce((a, [t, m]) => a + (m - f(r, t)) ** 2, 0); if (!best || e < best.e) best = { r, e }; } return best; };
  const [, , sv] = UV_AXES[k];
  const inside = (L, [x, y]) => { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const [xi, yi] = L[i], [xj, yj] = L[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1e-18, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const f = (r, t) => (t >= r ? 0 : r - Math.sqrt(r * r - (r - t) * (r - t)));
  const TS = [0.3, 0.6, 1.0, 1.5, 2.0];
  return levels.map(lv => {
    const pts = (lv.outlines || []).filter(o => !o.teeth).flatMap(ring), res = { from: 0, to: 0, sides: [] };
    if (!pts.length) return res;
    const thick = lv.to - lv.from;
    for (const [end, h0, sg] of [['from', lv.from, 1], ['to', lv.to, -1]]) {
      const meas = [], bySide = new Map();
      for (const t of TS) {
        if (t > thick / 2) break;
        const loops = S.chain(S.slice(T, k, h0 + sg * t, uv), tol, gap).filter(L => Math.abs(S.area(L)) > 0.3);
        if (!loops.length) break;
        const ins = [];
        for (const p of pts) {
          let best = Infinity;
          for (const L of loops) for (let i = 0, j = L.length - 1; i < L.length; j = i++) { if (Math.abs(L[i][0] - p[0]) > 3 && Math.abs(L[j][0] - p[0]) > 3) continue; const dd = segD(p, L[j], L[i]); if (dd < best) best = dd; }
          if (best > 3) continue;
          const inSolid = loops.reduce((c, L) => c ^ inside(L, p), false);
          ins.push(inSolid ? -best : best);
          if (p.side.len >= 6) { if (!bySide.has(p.side)) bySide.set(p.side, new Map()); const m = bySide.get(p.side); if (!m.has(t)) m.set(t, []); m.get(t).push(inSolid ? -best : best); }
        }
        if (ins.length < 0.3 * pts.length) break;
        ins.sort((a, b) => a - b);
        meas.push([t, ins[Math.floor(ins.length / 2)]]);
      }
      if (meas.length < 3 || meas[0][1] < 0.25) { if (meas.length < 3) continue; }
      else {
        const best = fitR(meas);
        if (best.r >= 0.8 && Math.sqrt(best.e / meas.length) < 0.25 && best.r < thick) res[end] = Math.round(best.r * 10) / 10;
      }
      // 2.78: sides rounded clearly more than the face as a whole (a frame's big outer corner): an edge round of their own,
      // made after joining (its wall may run on into the next piece)
      for (const [side, m] of bySide) {
        const sm = [...m].filter(([, v]) => v.length >= 4).map(([t, v]) => { v.sort((a, b) => a - b); return [t, v[Math.floor(v.length / 2)]]; });
        if (sm.length < 3 || sm[0][1] < 0.5) continue;
        const b = fitR(sm);
        if (Math.sqrt(b.e / sm.length) > 0.2 || b.r < (res[end] || 0) + 1.5) continue;
        const q = [0, 0, 0]; q[k] = h0; q[iu] = side.mid[0]; q[iv] = sv * side.mid[1];
        res.sides.push({ end, r: Math.round(b.r * 2) / 2, at: q.map(x => Math.round(x * 100) / 100) });
      }
    }
    return res;
  });
}

// 2.77: edge round sizes checked in a section across the edge (the guide's circle fit at a corner): the edge's wall is
// the piece outline side nearest the point, the other face the piece end; a circle tangent to both, on whichever side
// the scan's points are, is fitted by its radius alone. Rounds and fillets only, straight walls square to an axis.
// Returns the edges with sizes changed where the fit is clear (by points, so one group may split).
function refineEdges(T, k, levels, edges) {
  const [iu, iv, sv] = UV_AXES[k];
  const out = [];
  for (const e of edges || []) {
    if (e.by !== 'edges' || (e.kind !== 'round' && e.kind !== 'fillet')) { out.push(e); continue; }
    const by = new Map();
    for (const p of e.at) {
      const r = fitAt(p);
      const key = r ? Math.round(r * 2) / 2 : e.size;   // half millimetres, so close sizes stay one group
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(p);
    }
    for (const [sz, at] of by) out.push({ ...e, size: sz, at });
  }
  return out;
  function fitAt(p) {
    const h = p[k], u = p[iu], v = sv * p[iv];
    // the outline side through the point, on a piece ending at h
    let best = null;
    for (const lv of levels) {
      if (Math.abs(lv.from - h) > 0.05 && Math.abs(lv.to - h) > 0.05) continue;
      for (const o of lv.outlines || []) {
        if (o.circle || o.teeth || !o.points) continue;
        const P = o.points;
        for (let i = 0; i < P.length; i++) {
          const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
          if (l < 2) continue;
          const t = Math.max(0, Math.min(1, ((u - a[0]) * dx + (v - a[1]) * dy) / (l * l))), dd = Math.hypot(u - a[0] - t * dx, v - a[1] - t * dy);
          if (!best || dd < best.dd) best = { dd, dx: dx / l, dy: dy / l, a };
        }
      }
    }
    if (!best || best.dd > 0.6) return null;
    // the wall must run along a sketch axis: the section is square to it
    let along;
    if (Math.abs(best.dy) < 0.15) along = 0; else if (Math.abs(best.dx) < 0.15) along = 1; else return null;
    const cutAxis = along === 0 ? iu : iv, otherAxis = along === 0 ? iv : iu;   // section plane square to the wall's run
    const wall = along === 0 ? best.a[1] * sv : best.a[0];   // the wall's position on the other (part) axis
    const at = p[cutAxis];
    const sec = S.slice(T, cutAxis, at, q => [q[otherAxis], q[k]]);
    const pts = [];
    for (const [s0, s1] of sec) for (let j = 0; j <= 4; j++) pts.push([s0[0] + (s1[0] - s0[0]) * j / 4, s0[1] + (s1[1] - s0[1]) * j / 4]);
    let fit = null;
    for (const su of [-1, 1]) for (const sz of [-1, 1]) {
      for (let r = 0.8; r <= 9.001; r += 0.1) {
        const cx = wall + su * r, cy = h + sz * r;
        let n = 0, err = 0;
        for (const q of pts) {
          const ou = (q[0] - wall) * su, oz = (q[1] - h) * sz;
          if (ou < 0.1 || oz < 0.1 || ou > r || oz > r) continue;
          n++; err += Math.abs(Math.hypot(q[0] - cx, q[1] - cy) - r);
        }
        if (n < 8) continue;
        const m = err / n;
        if (!fit || m < fit.m) fit = { m, r, n };
      }
    }
    return fit && fit.m < 0.12 ? Math.round(fit.r * 10) / 10 : null;
  }
}

// 2.77: [u0, u1] spans of a row at v inside any of the outlines (polygons or circles), merged.
function spans(outlines, v) {
  const out = [];
  for (const o of outlines) {
    if (o.circle) { const dv = v - o.centre[1], r = o.d / 2; if (Math.abs(dv) < r) { const du = Math.sqrt(r * r - dv * dv); out.push([o.centre[0] - du, o.centre[0] + du]); } continue; }
    const P = o.points || [], xs = [];
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const p = P[j], q = P[i]; if ((p[1] > v) !== (q[1] > v)) xs.push(p[0] + (v - p[1]) * (q[0] - p[0]) / (q[1] - p[1])); }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  }
  out.sort((a, b) => a[0] - b[0]);
  const m = [];
  for (const sp of out) { if (m.length && sp[0] <= m[m.length - 1][1]) m[m.length - 1][1] = Math.max(m[m.length - 1][1], sp[1]); else m.push(sp.slice()); }
  return m;
}

// 2.77: zones. Cells where pieces and scan disagree (either way), thicker than a skin, in lumps; each lump's box (2 mm
// round it, not past the part) rebuilt as the scan's plan within its side view, kept when that leaves under 60 % of
// the disagreeing cells in the box. [{ kind: 'zone', box: [[x0, y0, z0], [x1, y1, z1]], plan, side }]
function zonesOf(IN, PC, D, idx, lo, c, k, minLump, step6, R, ends = []) {
  const N = IN.length, M = new Uint8Array(N);
  for (let q = 0; q < N; q++) M[q] = IN[q] !== PC[q] ? 1 : 0;
  let E = M; for (let i = 0; i < R; i++) E = step6(E, true);
  for (let i = 0; i < R; i++) E = step6(E, false);
  const seen = new Uint8Array(N), out = [], grow = Math.max(1, Math.round(2 / c));
  for (let q0 = 0; q0 < N; q0++) {
    if (!E[q0] || seen[q0] || !M[q0]) continue;
    const st = [q0]; let n = 0; seen[q0] = 1;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    while (st.length) {
      const q = st.pop(); n++;
      const p = [q % D[0], Math.floor(q / D[0]) % D[1], Math.floor(q / (D[0] * D[1]))];
      for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i]); mx[i] = Math.max(mx[i], p[i]); }
      for (const nb of [q - 1, q + 1, q - D[0], q + D[0], q - D[0] * D[1], q + D[0] * D[1]]) if (nb >= 0 && nb < N && E[nb] && M[nb] && !seen[nb]) { seen[nb] = 1; st.push(nb); }
    }
    if (n * c ** 3 < Math.max(40, minLump / 4)) continue;
    for (let i = 0; i < 3; i++) { mn[i] = Math.max(1, mn[i] - grow); mx[i] = Math.min(D[i] - 2, mx[i] + grow); }
    // along k, out to the piece ends just beyond (within 4 mm): a web is rebuilt from plate to plate, its feet included
    const z0 = lo[k] + mn[k] * c, z1 = lo[k] + (mx[k] + 1) * c;
    const below = ends.filter(h => h <= z0 && z0 - h <= 4).sort((a, b) => b - a)[0], above = ends.filter(h => h >= z1 && h - z1 <= 4).sort((a, b) => a - b)[0];
    if (below !== undefined) mn[k] = Math.max(1, Math.round((below - lo[k]) / c));
    if (above !== undefined) mx[k] = Math.min(D[k] - 2, Math.round((above - lo[k]) / c) - 1);
    // stairs miss on both sides of the scan in the box; one only missing is the lofts' job
    let xs = 0, ms = 0;
    for (let z = mn[2]; z <= mx[2]; z++) for (let y = mn[1]; y <= mx[1]; y++) for (let x = mn[0]; x <= mx[0]; x++) { const q = idx(x, y, z); if (E[q] && M[q]) { if (PC[q]) xs++; else ms++; } }
    if (xs < 0.15 * (xs + ms) || ms < 0.15 * (xs + ms)) continue;
    // the scan's cells in the box, seen along k (plan) and along each other axis (side)
    const cells = [];
    for (let z = mn[2]; z <= mx[2]; z++) for (let y = mn[1]; y <= mx[1]; y++) for (let x = mn[0]; x <= mx[0]; x++) if (IN[idx(x, y, z)]) cells.push([x, y, z]);
    if (!cells.length) continue;
    let best = null;
    for (const o of [0, 1, 2].filter(i => i !== k)) {
      const J = 3 - o - k, r = rampOf(cells, k, J, M, IN, idx, lo, c, mn, mx);
      if (!r) continue;
      let bad = 0, before = 0;
      for (let z = mn[2]; z <= mx[2]; z++) for (let y = mn[1]; y <= mx[1]; y++) for (let x = mn[0]; x <= mx[0]; x++) {
        const q = idx(x, y, z), h = r.has(x, y, z) ? 1 : 0;
        if (h !== IN[q]) bad++;
        if (PC[q] !== IN[q]) before++;
      }
      if (!best || bad < best.bad) best = { bad, before, r };
    }
    if (!best || best.bad >= 0.6 * best.before) continue;
    const at = (i, t) => Math.round((lo[i] + t * c) * 100) / 100;
    const bx = [[0, 1, 2].map(i => at(i, mn[i])), [0, 1, 2].map(i => at(i, mx[i] + 1))];
    if (below !== undefined) bx[0][k] = Math.round(below * 100) / 100;   // exactly on the piece ends
    if (above !== undefined) bx[1][k] = Math.round(above * 100) / 100;
    out.push({ kind: 'zone', box: bx, plan: best.r.plan, side: best.r.side, before: best.before, after: best.bad });
  }
  return out;
}

// 2.77: the pieces of a 2D cell mask, largest first: [[cell index, ...], ...]
function parts2d(m, W, H) {
  const seen = new Uint8Array(W * H), out = [];
  for (let i0 = 0; i0 < W * H; i0++) {
    if (!m[i0] || seen[i0]) continue;
    const st = [i0], comp = []; seen[i0] = 1;
    while (st.length) { const i = st.pop(); comp.push(i); const x = i % W, y = (i - x) / W; for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) { const j = nx + ny * W; if (nx >= 0 && ny >= 0 && nx < W && ny < H && m[j] && !seen[j]) { seen[j] = 1; st.push(j); } } }
    out.push(comp);
  }
  return out.sort((a, b) => b.length - a.length);
}

// 2.77: the ramp for a lump (cells P on the grid): its plan along k and its side view along the third axis, each traced
// with its holes; scored like the slabs (cells it fills that the pieces miss, less 3 for each outside the scan).
function rampOf(P, k, J, G, IN, idx, lo, c, mn0, mx0) {
  const o = 3 - J - k;
  const mn = mn0 || [0, 1, 2].map(i => P.reduce((a, p) => Math.min(a, p[i]), Infinity)), mx = mx0 || [0, 1, 2].map(i => P.reduce((a, p) => Math.max(a, p[i]), -Infinity));
  const view = along => { const set = new Set(); const [a1, a2] = [0, 1, 2].filter(i => i !== along); for (const p of P) set.add(p[a1] * 100003 + p[a2]); return { set, a1, a2 }; };
  const plan = view(k), side = view(o);
  let cov = 0, over = 0;
  for (let x = mn[0]; x <= mx[0]; x++) for (let y = mn[1]; y <= mx[1]; y++) for (let z = mn[2]; z <= mx[2]; z++) {
    const p = [x, y, z];
    if (!plan.set.has(p[plan.a1] * 100003 + p[plan.a2]) || !side.set.has(p[side.a1] * 100003 + p[side.a2])) continue;
    const q = idx(x, y, z);
    if (G[q]) cov++; else if (!IN[q]) over++;
  }
  const sketch = (v, along) => {
    const W = mx[v.a1] - mn[v.a1] + 1, H = mx[v.a2] - mn[v.a2] + 1, m = new Uint8Array(W * H);
    for (const kk of v.set) m[(Math.floor(kk / 100003) - mn[v.a1]) + (kk % 100003 - mn[v.a2]) * W] = 1;
    const plane = S.PLANES[along], loops = [];
    for (const L of trace(m, W, H, lo[v.a1] + mn[v.a1] * c, lo[v.a2] + mn[v.a2] * c, c)) {
      const uv = L.map(([w1, w2]) => { const p = [0, 0, 0]; p[v.a1] = w1; p[v.a2] = w2; return plane.uv(p); });
      const s = simplify(uv, Math.max(0.25, 0.6 * c)).map(q => q.map(t => Math.round(t * 100) / 100));
      if (s.length >= 3 && Math.abs(area(s)) >= Math.max(2, 8 * c * c)) loops.push(s);
    }
    return { plane: plane.plane, offset: Math.round((lo[along] + mn[along] * c) * 100) / 100, distance: Math.round((mx[along] - mn[along] + 1) * c * 100) / 100, loops };
  };
  const pl = sketch(plan, k), sd = sketch(side, o);
  if (!pl.loops.length || !sd.loops.length) return null;
  const has = (x, y, z) => { const p = [x, y, z]; return plan.set.has(p[plan.a1] * 100003 + p[plan.a2]) && side.set.has(p[side.a1] * 100003 + p[side.a2]); };
  return { cov, over, score: cov - 3 * over, plan: pl, side: sd, has };
}

// A closed loop as n points evenly along its length, counter-clockwise, starting at the point furthest along +u
// from its centre: sections drawn this way line up point for point, so a loft through them does not twist.
function resample(L, n = 32) {
  let P = area(L) < 0 ? L.slice().reverse() : L.slice();
  const cx = P.reduce((a, p) => a + p[0], 0) / P.length, cy = P.reduce((a, p) => a + p[1], 0) / P.length;
  let s0 = 0; P.forEach((p, i) => { if (Math.atan2(p[1] - cy, p[0] - cx) ** 2 < Math.atan2(P[s0][1] - cy, P[s0][0] - cx) ** 2) s0 = i; });
  P = [...P.slice(s0), ...P.slice(0, s0)];
  const seg = P.map((p, i) => Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1])), len = seg.reduce((a, b) => a + b, 0);
  const out = []; let i = 0, run = 0;
  for (let k = 0; k < n; k++) {
    const want = k * len / n;
    while (i < P.length - 1 && run + seg[i] < want) { run += seg[i]; i++; }
    const t = seg[i] ? (want - run) / seg[i] : 0, a = P[i], b = P[(i + 1) % P.length];
    out.push([Math.round((a[0] + t * (b[0] - a[0])) * 100) / 100, Math.round((a[1] + t * (b[1] - a[1])) * 100) / 100]);
  }
  return out;
}
// 2.63: one smooth loft per lump in place of its stepped slabs: a section at the middle of each slab (its largest loop,
// resampled), and the first and last sections again at the lump's two ends. [{ plane, sections: [{ offset, loop }] }]
function lofts(slabList, n = 32) {
  const by = new Map();
  const out = [];
  const zones = [];   // zones last: they rebuild their box whatever the lofts put there
  for (const s of slabList || []) { if (s.kind === 'zone') { zones.push(s); continue; } if (s.kind === 'ramp') { out.push(s); continue; } if (!by.has(s.lump)) by.set(s.lump, []); by.get(s.lump).push(s); }
  const boxOf = L => { const xs = L.map(q => q[0]), ys = L.map(q => q[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const meet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
  for (const list of by.values()) {
    list.sort((a, b) => a.offset - b.offset);
    // 2.80: a slab can hold more than one outline (the race bracket's arm ends: the side wall on each side of a hole).
    // Before, each section took the largest outline, so neighbouring sections could take outlines on opposite sides of
    // the hole and the loft between them cut across it in spikes. Now each outline (not the holes in them, and not
    // crumbs under a sixth of the largest) is followed on its own: it joins the chain whose last outline it overlaps,
    // when exactly one does and that one is not taken; else a new chain starts there.
    let open = [];
    const chains = [];
    for (const s of list) {
      const big = s.loops.reduce((a, b) => (Math.abs(area(b)) > Math.abs(area(a)) ? b : a)), sg = Math.sign(area(big)), A = Math.abs(area(big));
      const outs = s.loops.filter(L => Math.sign(area(L)) === sg && Math.abs(area(L)) >= A / 6);
      const now = [];
      for (const L of outs) {
        const b = boxOf(L), hit = open.filter(ch => meet(ch.box, b));
        const ch = hit.length === 1 && !now.includes(hit[0]) && outs.filter(M => meet(hit[0].box, boxOf(M))).length === 1 ? hit[0] : null;
        const c = ch || { slabs: [] };
        if (!ch) chains.push(c);
        c.slabs.push({ s, L }); c.box = b; now.push(c);
      }
      open = now;
    }
    // every chain is built, one slab long too (then a straight prism): a chain left out leaves a gap where the outline
    // count changes (the race bracket's other arm: a 2 mm slot right across it)
    if (list.length < 2) continue;
    for (const ch of chains) {
      const sec = ch.slabs.map(({ s, L }) => ({ offset: Math.round((s.offset + s.distance / 2) * 100) / 100, loop: resample(L, n) }));
      // each section turned (its start point moved round) to lie best on the one before it
      for (let i = 1; i < sec.length; i++) {
        const A = sec[i - 1].loop, B = sec[i].loop;
        let best = 0, bd = Infinity;
        for (let sh = 0; sh < n; sh++) { let dd = 0; for (let j = 0; j < n; j++) { const q = B[(j + sh) % n]; dd += (q[0] - A[j][0]) ** 2 + (q[1] - A[j][1]) ** 2; } if (dd < bd) { bd = dd; best = sh; } }
        sec[i].loop = [...B.slice(best), ...B.slice(0, best)];
      }
      const first = ch.slabs[0].s, last = ch.slabs[ch.slabs.length - 1].s;
      sec.unshift({ offset: first.offset, loop: sec[0].loop });
      sec.push({ offset: Math.round((last.offset + last.distance) * 100) / 100, loop: sec[sec.length - 1].loop });
      out.push({ plane: list[0].plane, sections: sec });
    }
  }
  return out.concat(zones);
}

module.exports = { slabs, lofts, resample, trace, simplify, endRounds, refineEdges };
