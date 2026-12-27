// Made-up parts for the 3D tests: a flat outline with holes, made thick, written as a binary STL. No third-party code.
'use strict';
const fs = require('fs');
// ---- a small mesh maker: a flat outline with round holes, made thick ----
const circ = (cx, cy, r, n = 48, cw = false) => Array.from({ length: n }, (_, i) => { const a = (cw ? -1 : 1) * 2 * Math.PI * i / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
const rect = (x0, y0, x1, y1, step) => { const P = []; const nx = Math.ceil((x1 - x0) / step), ny = Math.ceil((y1 - y0) / step);
  for (let i = 0; i < nx; i++) P.push([x0 + (x1 - x0) * i / nx, y0]); for (let i = 0; i < ny; i++) P.push([x1, y0 + (y1 - y0) * i / ny]);
  for (let i = 0; i < nx; i++) P.push([x1 - (x1 - x0) * i / nx, y1]); for (let i = 0; i < ny; i++) P.push([x0, y1 - (y1 - y0) * i / ny]); return P; };
function inside(loop, [x, y]) { let c = false; for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const [xi, yi] = loop[i], [xj, yj] = loop[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
function segDist([px, py], [ax, ay], [bx, by]) { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(px - ax - t * dx, py - ay - t * dy); }
// Bowyer-Watson Delaunay (plain, fine for a few thousand points).
function delaunay(P) {
  const big = 1e5, pts = P.concat([[-big, -big], [big, -big], [0, big]]), n = P.length;
  let tris = [[n, n + 1, n + 2]];
  const cc = ([a, b, c]) => { const [ax, ay] = pts[a], [bx, by] = pts[b], [cx, cy] = pts[c]; const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d, uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    return [ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2]; };
  let circles = tris.map(cc);
  for (let i = 0; i < n; i++) {
    const [x, y] = pts[i], bad = [], keep = [], keepC = [];
    tris.forEach((t, k) => { const [ux, uy, r2] = circles[k]; ((x - ux) ** 2 + (y - uy) ** 2 < r2) ? bad.push(t) : (keep.push(t), keepC.push(circles[k])); });
    const edges = new Map(); for (const t of bad) for (let e = 0; e < 3; e++) { const a = t[e], b = t[(e + 1) % 3], k = a < b ? `${a},${b}` : `${b},${a}`; edges.set(k, edges.has(k) ? null : [a, b]); }
    for (const e of edges.values()) if (e) { const t = [e[0], e[1], i]; keep.push(t); keepC.push(cc(t)); }
    tris = keep; circles = keepC;
  }
  return { pts, tris: tris.filter(t => t.every(v => v < n)) };
}
// outer: CCW loop; holes: loops (any direction). Returns triangles (9 numbers each).
function extrude(outer, holes, h, step = 3) {
  const H = holes.map(l => { const a = l.reduce((s, p, i) => s + p[0] * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * p[1], 0); return a > 0 ? l.slice().reverse() : l; });
  const loops = [outer, ...H], all = loops.flat();
  const inRegion = p => inside(outer, p) && !H.some(l => inside(l, p));
  const near = p => loops.some(l => l.some((a, i) => segDist(p, a, l[(i + 1) % l.length]) < step * 0.6));
  const xs = outer.map(p => p[0]), ys = outer.map(p => p[1]), grid = [];
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) { const p = [x + 0.37, y + 0.21]; if (inRegion(p) && !near(p)) grid.push(p); }
  // A hair of jitter: many points on one circle confuse the plain Delaunay step.
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2e-4;
  const { pts, tris } = delaunay(all.concat(grid).map(([x, y]) => [x + rnd(), y + rnd()])), out = [];
  for (let [a, b, c] of tris) {
    const g = [(pts[a][0] + pts[b][0] + pts[c][0]) / 3, (pts[a][1] + pts[b][1] + pts[c][1]) / 3]; if (!inRegion(g)) continue;
    if ((pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[c][0] - pts[a][0]) * (pts[b][1] - pts[a][1]) < 0) [b, c] = [c, b];
    out.push(...pts[a], h, ...pts[b], h, ...pts[c], h); out.push(...pts[a], 0, ...pts[c], 0, ...pts[b], 0);
  }
  // The walls use the same (jittered) corner points as the faces, so the mesh is closed.
  let o = 0;
  for (const l of loops) { for (let i = 0; i < l.length; i++) { const p = pts[o + i], q = pts[o + (i + 1) % l.length]; out.push(...p, 0, ...q, 0, ...q, h, ...p, 0, ...q, h, ...p, h); } o += l.length; }
  return out;
}
const move = (tris, [dx, dy, dz]) => tris.map((v, i) => v + [dx, dy, dz][i % 3]);
function stl(file, tris) {
  const n = tris.length / 9, b = Buffer.alloc(84 + n * 50); b.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) b.writeFloatLE(tris[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  fs.writeFileSync(file, b);
}
module.exports = { circ, rect, inside, segDist, delaunay, extrude, move, stl };
