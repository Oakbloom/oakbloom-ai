'use strict';
// 2.69: curved outline edges, for Oakbloom's own build only (the model's text does not change).
//
// part_sketches draws every outline as straight lines between points. Where the scan's outline bends between two
// points (a curved side, the arc of a lug), the straight line can lie a few tenths of a millimetre off it. Here each
// outline is laid over a cut through the middle of its piece: an edge whose cut points stand off the straight line
// (away from its corners) is curved, and its cut points are kept so that Oakbloom can draw that edge as a smooth curve
// through them (SolidCraft sketch.spline.fit_tolerance, checked on the test PC: an outline of lines and a spline extrudes
// and rounds like any other). Straight edges and the corners stay as part_sketches drew them.

const segT = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1e-18; return Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)); };
const segD = (p, a, b) => { const t = segT(p, a, b); return Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1])); };

// The loop (of many) that lies along the outline Q best: the smallest mean distance of its points to Q.
function matchLoop(loops, Q) {
  let best = null, bd = Infinity;
  for (const L of loops) {
    const step = Math.max(1, Math.floor(L.length / 200));
    let s = 0, n = 0;
    for (let j = 0; j < L.length; j += step) { let m = Infinity; for (let q = 0; q < Q.length; q++) m = Math.min(m, segD(L[j], Q[q], Q[(q + 1) % Q.length])); s += m; n++; }
    if (n && s / n < bd) { bd = s / n; best = L; }
  }
  return bd < 1.5 ? best : null;
}

// The curved edges of outline Q along loop L: { [edge index]: points from Q[i] to Q[i+1] through the loop }.
// thr: how far off the straight line a run must stand to count as curved (mm); corner: the stretch at each end of an
// edge that is left to the corner (mm).
function curvedEdges(Q, L, { thr = 0.2, corner = 3, min = 6 } = {}) {
  const n = Q.length, per = Array.from({ length: n }, () => []);
  for (const p of L) {
    let e = -1, d = Infinity;
    for (let q = 0; q < n; q++) { const v = segD(p, Q[q], Q[(q + 1) % n]); if (v < d) { d = v; e = q; } }
    if (e >= 0 && d < 3) per[e].push({ p, d, t: segT(p, Q[e], Q[(e + 1) % n]) });
  }
  const out = {};
  for (let e = 0; e < n; e++) {
    const a = Q[e], b = Q[(e + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < min) continue;
    const c = Math.min(corner, 0.25 * len) / len;
    const mid = per[e].filter(x => x.t > c && x.t < 1 - c).sort((x, y) => x.t - y.t);
    if (mid.length < 6) continue;
    const ds = mid.map(x => x.d).sort((x, y) => x - y), p80 = ds[Math.floor(0.8 * (ds.length - 1))];
    if (p80 < thr) continue;
    // thin to about every 0.3 mm along the edge (the spline is fitted within a tolerance anyway)
    const pts = [a]; let last = 0;
    for (const x of mid) if ((x.t - last) * len >= 0.3) { pts.push([Math.round(x.p[0] * 1000) / 1000, Math.round(x.p[1] * 1000) / 1000]); last = x.t; }
    pts.push(b);
    // no sharp turns: a point where the line turns by more than 60° (near a corner the cut bends toward the next edge,
    // or a drawn corner lies off the scan) is dropped, so that the curve never doubles back
    for (let again = true; again && pts.length > 3;) {
      again = false;
      for (let i = 1; i < pts.length - 1; i++) {
        const u = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]], v = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
        const cos = (u[0] * v[0] + u[1] * v[1]) / ((Math.hypot(...u) * Math.hypot(...v)) || 1);
        if (cos < 0.5) { pts.splice(i, 1); again = true; break; }
      }
    }
    if (pts.length >= 4) out[e] = pts;
  }
  return out;
}

// For part_sketches' data: adds `curves` to each outline of pieces (levels) and to each cut drawn as a closed line that
// has curved edges. loopsAt(h) gives the cut's loops at height h in the sketch plane.
function mark(levels, cuts, loopsAt, noise) {
  const thr = Math.max(0.2, 4 * noise);
  let n = 0;
  const one = (o, h) => {
    if (!o || o.circle || o.teeth || !Array.isArray(o.points) || o.points.length < 3) return;
    const L = matchLoop(loopsAt(h), o.points); if (!L) return;
    const c = curvedEdges(o.points, L, { thr });
    if (Object.keys(c).length) { o.curves = c; n += Object.keys(c).length; }
  };
  for (const lv of levels || []) for (const o of lv.outlines || []) one(o, (lv.from + lv.to) / 2);
  for (const c of cuts || []) if (!c.through && !c.circle) one(c, (c.from + c.to) / 2);
  return n;
}

module.exports = { mark, curvedEdges, matchLoop };
