// 2.52 test helper: the SolidCraft commands that part_sketches' answer describes, written out by Oakbloom itself, so
// the recipe can be replayed by hand (no model): node test-setup/replay_cmds.js <scan.stl> [out.json]
// Output: { base: [{ command, params }], edges: [{ command, params, line }] } in the shapes checked for SolidCraft 0.65.
'use strict';
const fs = require('fs');
const S = require('../addons/scan-to-cad/lib/sketches.js');
const file = process.argv[2]; if (!file) { console.error('usage: node replay_cmds.js <scan.stl> [out.json]'); process.exit(2); }
const r = S.find(file, { edges: true }), d = r.data, base = [], r2 = v => Math.round(v * 100) / 100;
let n = 0, first = true;
const draw = (name, o) => {
  if (o.circle) base.push({ command: 'sketch.circle.center', params: { center: o.centre.map(r2), diameter: r2(o.d), sketch: name } });
  else base.push({ command: 'sketch.line', params: { points: o.points, closed: true, sketch: name } });
  for (const c of o.cuts || []) base.push({ command: 'sketch.line', params: { points: c, closed: true, sketch: name } });
};
for (const lv of d.levels) for (const o of lv.outlines) {
  if (o.teeth) { console.error('toothed outlines are not replayed'); continue; }
  const name = `p${++n}`;
  base.push({ command: 'sketch.create', params: { name, plane: d.plane, offset: r2(lv.from) } });
  draw(name, o);
  base.push({ command: 'solid.extrude', params: { sketch: name, distance: r2(lv.to - lv.from), operation: first ? 'new' : 'join' } }); first = false;
}
for (const c of d.cuts) {
  const name = `c${++n}`;
  base.push({ command: 'sketch.create', params: { name, plane: d.plane, ...(c.through ? {} : { offset: r2(c.from) }) } });
  draw(name, c);
  base.push({ command: 'solid.extrude', params: c.through ? { sketch: name, through_all: true, direction: 'symmetric', operation: 'cut' } : { sketch: name, distance: r2(c.to - c.from), operation: 'cut' } });
}
const edges = (d.edges || []).map(e => ({ command: e.kind === 'chamfer' ? 'solid.chamfer' : 'solid.fillet',
  params: { [e.by]: e.at.map(p => p.map(v => Math.round(v * 10) / 10)), ...(e.kind === 'chamfer' ? { distance: e.size } : { radius: e.size }) }, line: `${e.kind} ${e.size}: ${e.by}` }));
const out = JSON.stringify({ file, along: d.along, plane: d.plane, base, edges }, null, 1);
if (process.argv[3]) { fs.writeFileSync(process.argv[3], out); console.log(`${base.length} base commands, ${edges.length} edge calls -> ${process.argv[3]}`); console.log(r.text); } else console.log(out);
