// 2.139: between a tidy levels build that is already close and a build from the sides with half as many faces again,
// the tidy one stays unless the other is clearly closer (a joint plate: 208 faces at 94/94 % within 0.5 mm gave way
// to 356 faces of strips at 97/98 %). The earlier rules must hold as they were.
'use strict';
const assert = require('assert'), path = require('path');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js'));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const sc = (w01, w03, w05, b01, b03, b05) => ({ w01, w03, w05, w10: 100, b01, b03, b05, b10: 100, n: 1 });
// the joint plate
ok(!BP.sidesBetter(sc(63, 93, 97, 62, 94, 98), sc(71, 90, 94, 70, 89, 94), { sides: 356, levels: 208 }), 'tidy and close: the levels build stays');
// the same closeness with few more faces: the sides build still takes over
ok(BP.sidesBetter(sc(63, 93, 97, 62, 94, 98), sc(71, 90, 94, 70, 89, 94), { sides: 250, levels: 208 }), 'not half as many faces again: the sides build takes over');
// closer at 0.1 mm as well (a jig: 77 faces against 181): the sides build is the truer part
ok(BP.sidesBetter(sc(82, 94, 97, 81, 94, 98), sc(79, 90, 94, 76, 87, 92), { sides: 181, levels: 77 }), 'closer at 0.1 mm too: the sides build takes over');
// the levels build is not close (a machine part: 76/79 % within 0.5 mm)
ok(BP.sidesBetter(sc(67, 93, 95, 65, 90, 94), sc(57, 71, 76, 58, 74, 79), { sides: 126, levels: 45 }), 'the levels build is not close: the sides build takes over');
// far closer (more than 10 points over both ways)
ok(BP.sidesBetter(sc(60, 96, 100, 60, 96, 100), sc(71, 90, 94, 70, 89, 94), { sides: 356, levels: 208 }), 'more than 10 points ahead: the sides build takes over');
// earlier rules, unchanged
ok(BP.sidesBetter(sc(56, 85, 95, 53, 81, 91), sc(40, 66, 78, 32, 54, 64), { sides: 155, levels: 634 }), 'fewer faces and closer (race bracket): sides');
ok(!BP.sidesBetter(sc(34, 75, 84, 33, 72, 82), sc(78, 83, 85, 76, 81, 83), { sides: 116, levels: 53 }), 'no closer (steel plate): levels');
ok(!BP.sidesBetter(sc(36, 80, 90, 26, 60, 68), sc(36, 73, 88, 27, 57, 68), { sides: 4710, levels: 60 }), 'many times the faces (demo box): levels');
// 2.152: far closer and of at most 300 faces, the sides build wins over a levels build of few faces that lost features
{
  const sc = (w01, w03, w05, b01, b03, b05) => ({ w01, w03, w05, b01, b03, b05 });
  const BPx = require('../addons/scan-to-cad/lib/bestpart.js');
  ok(BPx.sidesBetter(sc(72, 87, 91, 60, 68, 88), sc(60, 70, 75, 60, 67, 83), { sides: 249, levels: 52 }), 'the X end idler: 249 faces far closer than 52 faces win');
  ok(!BPx.sidesBetter(sc(44, 83, 88, 30, 33, 68), sc(56, 84, 94, 40, 44, 75), { sides: 1373, levels: 123 }), 'a free-form part: 1373 faces of strips do not');
  ok(!BPx.sidesBetter(sc(67, 81, 83, 70, 80, 99), sc(49, 65, 67, 60, 71, 97), { sides: 451, levels: 84 }), 'nor 451 faces against 84, though closer');
  ok(!BPx.sidesBetter(sc(72, 80, 84, 60, 68, 80), sc(60, 70, 75, 60, 67, 83), { sides: 249, levels: 52 }), 'nor 249 faces that are only a little closer');
}
console.log(`t139_tidy_build_unit: ${n} passed`);
