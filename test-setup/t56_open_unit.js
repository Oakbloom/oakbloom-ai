// 2.56 unit test: where the scan file has a hole (no surface), the model's surface there is not judged
// (gear: the keyway walls in the middle of the bore had nothing to lie on and were listed in every run).
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const p3 = require('../app/core/lib/parts3d.js');
const { rect, extrude, move, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't56-'));
const block = extrude(rect(-30, -20, 30, 20, 1), [], 10, 1);
// the scan: the same block with a 12 x 8 mm hole in its top face (those triangles left out)
const holed = [];
for (let t = 0; t < block.length; t += 9) {
  const c = [0, 1, 2].map(a => (block[t + a] + block[t + 3 + a] + block[t + 6 + a]) / 3);
  if (Math.abs(c[2] - 10) < 1e-6 && Math.abs(c[0]) < 6 && Math.abs(c[1]) < 4) continue;
  holed.push(...block.slice(t, t + 9));
}
const scan = path.join(D, 'scan.stl'), model = path.join(D, 'model.stl'), wrong = path.join(D, 'wrong.stl');
stl(scan, holed); stl(model, block);
// a model with a real extra: a 4 mm boss on the top face away from the hole
stl(wrong, [...block, ...move(extrude(rect(15, -5, 25, 5, 1), [], 4, 1), [0, 0, 10])]);
let r = p3.compare(model, scan);
assert(!/Places where the model has surfaces the scan does not have/.test(r.text), r.text);
assert(/Not judged \(the scan file has a hole there/.test(r.text), r.text);
assert(/Model to scan: 100%/.test(r.text), r.text);
// a real extra is still listed, and the hole is still not judged
r = p3.compare(wrong, scan);
assert(/Places where the model has surfaces the scan does not have/.test(r.text) && /x 1[45]/.test(r.text), r.text);
// a closed scan: no "not judged" line
const closed = path.join(D, 'closed.stl'); stl(closed, block);
r = p3.compare(model, closed);
assert(!/Not judged/.test(r.text), r.text);
console.log('T56 OPEN-SCAN TEST PASSED');
