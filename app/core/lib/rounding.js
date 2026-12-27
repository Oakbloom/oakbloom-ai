// Oakbloom 2.52: rounded edges and chamfers of a scanned part, measured by Oakbloom itself (no third-party code).
//
// part_sketches gives a part as straight pieces. A real part has its edges rounded or chamfered, and where two pieces
// meet there is often a fillet. This measures them from the same cuts the sketches come from:
// - near an end of a piece the outline moves: inward at a rounded or chamfered edge, outward at a fillet to the
//   piece it stands on. How far it has moved at each small distance from the end gives the kind and the size.
// - a corner of an outline that was drawn sharp was an arc in the scan: the circle through its points is the radius.
'use strict';

const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
// Distances from the end at which the outline is read (mm).
const STEPS = [0.2, 0.3, 0.45, 0.6, 0.8, 1, 1.3, 1.6, 2, 2.5, 3, 3.75, 4.5, 5.5, 6.5];

// Where the line through p along n (unit) first meets any of the loops, as the signed distance from p (nearest to 0,
// within reach), or null.
function crossing(loops, p, n, reach) {
  let best = null;
  for (const L of loops) {
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const a = L[j], b = L[i], ex = b[0] - a[0], ey = b[1] - a[1], den = ex * n[1] - ey * n[0];
      if (Math.abs(den) < 1e-12) continue;
      const wx = a[0] - p[0], wy = a[1] - p[1];
      const s = (ex * wy - ey * wx) / den, t = (n[0] * wy - n[1] * wx) / den;   // p + s n = a + t e
      if (t < 0 || t > 1 || Math.abs(s) > reach) continue;
      if (best === null || Math.abs(s) < Math.abs(best)) best = s;
    }
  }
  return best;
}

// The stations of an outline where its movement is read: for a line of points, a few places along the middle of each
// edge that is long enough; for a circle, places all round. Each has a point and the unit normal pointing OUT of the piece.
function stations(o) {
  const out = [];
  if (o.circle) {
    const r = o.d / 2, n = 16;
    const g = { len: 2 * Math.PI * r, mid: [o.centre[0] + r, o.centre[1]], n: [1, 0], round: true, st: [] };
    for (let i = 0; i < n; i++) { const a = 2 * Math.PI * (i + 0.5) / n, c = Math.cos(a), s = Math.sin(a); g.st.push({ p: [o.centre[0] + r * c, o.centre[1] + r * s], n: [c, s] }); }
    return [g];
  }
  const Q = o.points; let A = 0; for (let i = 0, j = Q.length - 1; i < Q.length; j = i++) A += Q[j][0] * Q[i][1] - Q[i][0] * Q[j][1];
  const ccw = A > 0;
  for (let i = 0; i < Q.length; i++) {
    const a = Q[i], b = Q[(i + 1) % Q.length], ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
    if (len < 3) continue;
    const n = ccw ? [ey / len, -ex / len] : [-ey / len, ex / len];
    const g = { len, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n, st: [] }, m = Math.max(3, Math.min(9, Math.round(len / 3)));
    // the middle of the edge only: near a corner the neighbouring edge's rounding shows
    for (let q = 0; q < m; q++) { const f = 0.25 + 0.5 * (q + 0.5) / m; g.st.push({ p: [a[0] + ex * f, a[1] + ey * f], n }); }
    out.push(g);
  }
  return out;
}

// What a profile of movements says. d[i] = how far the outline lies inside the drawn edge at STEPS[i] from the end
// (negative = outside). Returns { kind: 'round' | 'chamfer' | 'fillet', size } or null for a plain sharp edge.
function fit(t, d, noise) {
  if (t.length < 4) return null;
  const floor = Math.max(0.12, 2.5 * noise);
  // the level the outline settles at, away from the end (the drawn edge may sit a little off the scan)
  const base = median(d.slice(-Math.max(2, Math.floor(d.length / 3))));
  const v = d.map(x => x - base), sign = v[0] >= 0 ? 1 : -1, first = Math.abs(v[0]);
  if (first < floor) return null;
  const y = v.map(x => sign * x);
  const round = (R, x) => (x >= R ? 0 : R - Math.sqrt(Math.max(0, R * R - (R - x) * (R - x))));
  const cham = (c, x) => (x >= c ? 0 : c - x);
  let best = null;
  for (const [kind, fn] of [['round', round], ['chamfer', cham]]) {
    for (let s = 0.3; s <= 10.001; s += 0.05) {
      let e = 0; for (let i = 0; i < t.length; i++) { const r = fn(s, t[i]) - y[i]; e += r * r; }
      e = Math.sqrt(e / t.length);
      if (!best || e < best.err) best = { kind, size: s, err: e };
    }
  }
  // a fit that explains the movement: the leftover is small against the movement itself
  if (!best || best.err > Math.max(0.5 * floor, 0.2 * first) || best.size > t[t.length - 1] * 1.6) return null;
  if (sign < 0) { if (best.kind === 'chamfer') return null; best.kind = 'fillet'; }
  return { kind: best.kind, size: best.size, err: best.err };
}

// pieces: [{ from, to, outlines: [{ points } | { circle, centre, d }] }], cuts likewise ({ from, to, points | circle… }).
// loopsAt(h) gives every loop of the cut at height h, in the sketch plane.
// Returns [{ piece, outline, end: 'from' | 'to', at, kind, size, edges: [mid points], all: true when every edge }].
function measure(pieces, loopsAt, noise) {
  const found = [];
  pieces.forEach((pc, pi) => {
    const thick = pc.to - pc.from;
    pc.outlines.forEach((o, oi) => {
      if (o.teeth) return;
      const groups = stations(o); if (!groups.length) return;
      for (const [end, at, dir] of [['from', pc.from, 1], ['to', pc.to, -1]]) {
        const hs = STEPS.filter(s => s <= 0.45 * thick); if (hs.length < 4) continue;
        const cuts = hs.map(s => loopsAt(at + dir * s));
        const per = [];
        for (const g of groups) {
          const t = [], d = [];
          hs.forEach((s, i) => {
            const m = []; for (const st of g.st) { const c = crossing(cuts[i], st.p, st.n, 9); if (c !== null) m.push(-c); }
            if (m.length >= Math.ceil(g.st.length / 2)) { t.push(s); d.push(median(m)); }
          });
          const f = t.length >= 4 && t[0] <= 0.31 ? fit(t, d, noise) : null;
          per.push({ g, f });
        }
        // edges of one end with the same kind and nearly the same size are one feature
        const done = new Set();
        per.forEach((a, i) => {
          if (!a.f || done.has(i)) return;
          const same = per.map((b, j) => (b.f && !done.has(j) && b.f.kind === a.f.kind && Math.abs(b.f.size - a.f.size) <= Math.max(0.35, 0.2 * a.f.size) ? j : -1)).filter(j => j >= 0);
          same.forEach(j => done.add(j));
          const len = same.reduce((s, j) => s + per[j].g.len, 0), total = per.reduce((s, b) => s + b.g.len, 0);
          found.push({ piece: pi, outline: oi, end, at, kind: a.f.kind, size: median(same.map(j => per[j].f.size)), edges: same.map(j => per[j].g.mid), geo: same.map(j => ({ mid: per[j].g.mid, n: per[j].g.n, len: per[j].g.len, round: !!per[j].g.round })), share: len / total, all: same.length === per.length });
        });
      }
    });
  });
  return found;
}

module.exports = { measure, fit, stations, crossing, STEPS };
