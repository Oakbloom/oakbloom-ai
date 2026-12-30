// 2.161: closed shells sealed INSIDE a part's biggest shell (a file made for printing holds thin hollows so that the
// slicer prints more walls there; four Prusa parts: up to 31 % of all their surface) are left out when the scan is
// read, in the build (oak_skin.read_mesh) and in the comparison (parts3d.outerOnly), and the left-out list says so.
// A boss beside the part, a second part and a part of one shell stay as they are.
// The Python half needs CQ_PY=<python that has CadQuery> (numpy).
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const P3 = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'parts3d.js'));
// a box as 12 triangles, outward (or inward: a hollow)
const box = (lo, hi, inward) => {
  const [a, b, c] = lo, [d, e, f] = hi, v = [[a, b, c], [d, b, c], [d, e, c], [a, e, c], [a, b, f], [d, b, f], [d, e, f], [a, e, f]];
  const q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], t = [];
  for (const [i, j, k, l] of q) for (const tri of [[i, j, k], [i, k, l]]) t.push(...(inward ? tri.slice().reverse() : tri).flatMap(x => v[x]));
  return t;
};
const stl = (file, tris) => {
  const m = tris.length / 9, b = Buffer.alloc(84 + 50 * m); b.writeUInt32LE(m, 80);
  for (let t = 0; t < m; t++) for (let k = 0; k < 9; k++) b.writeFloatLE(tris[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  fs.writeFileSync(file, b);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't161-'));
const part = box([0, 0, 0], [40, 30, 20]);
const files = {
  hollow: [...part, ...box([5, 5, 9.9], [35, 25, 10.1], true), ...box([10, 10, 4], [12, 12, 6], true)],   // two hollows sealed inside
  solidIn: [...part, ...box([5, 5, 8], [10, 10, 12])],                 // a shell inside, the same way round
  beside: [...part, ...box([50, 0, 0], [60, 10, 10])],                 // a second part
  onTop: [...part, ...box([10, 10, 20], [20, 20, 25])],                // a boss as its own shell, standing on the part
  one: part,
  two: [...part, ...box([50, 0, 0], [90, 30, 20]), ...box([55, 5, 9.9], [85, 25, 10.1], true)],   // 2.164: a second part of the same size, with a hollow of its own
};
for (const k of Object.keys(files)) stl(path.join(dir, k + '.stl'), files[k]);
const tri = k => P3.outerOnly(P3.readMesh(path.join(dir, k + '.stl'))).length / 9;
ok(tri('hollow') === 12, 'the comparison reads the part without its two hollows');
ok(tri('solidIn') === 12, 'and without a shell inside that is the same way round');
ok(tri('beside') === 24, 'a second part beside it stays');
ok(tri('onTop') === 24, 'a boss standing on the part stays');
ok(tri('one') === 12, 'a part of one shell stays as it is');
ok(tri('two') === 12, 'a second part as big as the first is not this part\'s surface, nor what lies within it (2.164)');
process.env.OAK_OFF = 'otherparts'; ok(tri('two') === 36, 'switched off: both parts'); delete process.env.OAK_OFF;
const open = part.slice(0, 99);   // the part with a triangle missing: "inside" means nothing
ok(P3.outerOnly(Float32Array.from([...open, ...box([5, 5, 9.9], [35, 25, 10.1], true)])).length / 9 === 23, 'an open biggest shell: nothing is left out');
process.env.OAK_OFF = 'innershells'; ok(tri('hollow') === 36, 'switched off: the file as it is'); delete process.env.OAK_OFF;
// The choice between the builds: a close levels build with a free-form patch is tried from its sides too, and a
// sides build of real faces only takes its place when it is no further off (the belt holder, once its numbers were true).
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js'));
const lv = { w01: 90, w03: 96, w05: 98, w10: 100, b01: 92, b03: 98, b05: 99 }, sd = { w01: 93, w03: 97, w05: 98, w10: 100, b01: 94, b03: 98, b05: 99 };
ok(!BP.sidesWorthTrying(lv) && !BP.sidesWorthTrying(lv, { simple_area: 100 }) && BP.sidesWorthTrying(lv, { simple_area: 92.6 }), 'a close levels build is tried from its sides only when it holds a free-form patch');
ok(!BP.sidesBetter(sd, lv, { sides: 57, levels: 42 }) && BP.sidesBetter(sd, lv, { sides: 57, levels: 42, patch: true }), 'the clean sides build takes over from the patched levels build');
ok(!BP.sidesBetter(sd, lv, { sides: 157, levels: 42, patch: true }) && !BP.sidesBetter({ ...sd, w05: 96 }, lv, { sides: 57, levels: 42, patch: true }), 'not with many more faces, not when it is further off');
const PY = process.env.CQ_PY;
if (!PY) { console.log(`t161_inner_shells_unit: ${n} passed (Python half skipped: set CQ_PY to a python with CadQuery)`); process.exit(0); }
const CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const r = JSON.parse(execFileSync(PY, ['-c', `
import sys, json, os; sys.path.insert(0, ${JSON.stringify(CAD)})
import oak_skin as S
d = ${JSON.stringify(dir)}
out = {}
for k in ('hollow', 'solidIn', 'beside', 'onTop', 'one', 'two'):
    f = os.path.join(d, k + '.stl')
    out[k] = [len(S.read_mesh(f)), len(S.read_mesh(f, whole=True))] + list(S.inner_left_out(f))
out['apart'] = S.apart(os.path.join(d, 'hollow.stl'))
out['apart2'] = S.apart(os.path.join(d, 'two.stl'))
print(json.dumps(out))
`], { encoding: 'utf8' }));
ok(r.hollow[0] === 12 && r.hollow[1] === 36, 'the build reads the part without its hollows (and whole when asked)');
ok(r.hollow[3] === 2 && Math.abs(r.hollow[4] - (30 * 20 * 0.2 + 8)) < 0.01, 'two hollows, 128 mm3, for the left-out list');
ok(r.solidIn[0] === 12, 'a shell inside the same way round is left out too');
ok(r.beside[0] === 24 && r.onTop[0] === 24 && r.one[0] === 12 && r.one[3] === 0, 'a second part, a boss on the part and a one-shell part stay');
ok(r.apart === 1, 'and the part is not counted as several');
ok(r.two[0] === 12 && r.two[1] === 36 && r.two[3] === 0, 'the build reads one of two equal parts, and counts no hollow of its own');
ok(r.apart2 === 2, 'and the file is still said to hold two parts');
console.log(`t161_inner_shells_unit: ${n} passed`);
