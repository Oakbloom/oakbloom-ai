// 2.54 unit test: compare_to_scan says a model is finished when it is as close as part_sketches' pieces get
// (a part with slopes, ribs or rounded edges cannot match where the sketches left those out).
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const p3 = require('../app/core/lib/parts3d.js');
const { rect, extrude, move, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't54-'));
const plate = () => extrude(rect(-30, -20, 30, 20, 1), [], 5, 1);
const rib = (x, y) => move(extrude(rect(-3, -8, 3, 8, 1), [], 9, 1), [x, y, 5]);
const scan = path.join(D, 'scan.stl'), model = path.join(D, 'model.stl'), wrong = path.join(D, 'wrong.stl');
stl(scan, [...plate(), ...rib(-15, 0), ...rib(15, 0)]);       // the "scan": a plate with two ribs
stl(model, plate());                                           // the model: what the sketches gave, the plate
stl(wrong, [...extrude(rect(-30, -20, 30, 20, 1), [], 12, 1)]);  // a model that is far too thick

// without knowing the sketches: the old verdict (places to fix)
let r = p3.compare(model, scan);
assert(!/AS CLOSE AS THE SKETCHES GET/.test(r.text) && /Fix the listed places/.test(r.text), r.text);
// the sketches cover about 80 %: the plate alone is as close as they get, and the answer says the part is done
r = p3.compare(model, scan, { sketched: 0.8 });
assert(/^AS CLOSE AS THE SKETCHES GET: part_sketches covers about 80 %/.test(r.text), r.text.slice(0, 300));
assert(/The part is done: export STEP/.test(r.text) && !/Fix the listed places/.test(r.text) && !/DOES NOT MATCH/.test(r.text), r.text);
assert(/Places where the scan has shape the model does not match/.test(r.text), 'the places are still listed');
assert(/as close as the sketches get/.test(r.summary), r.summary);
// a model that is wrong in itself is not excused by the sketches
r = p3.compare(wrong, scan, { sketched: 0.8 });
assert(!/AS CLOSE AS THE SKETCHES GET/.test(r.text), r.text.slice(0, 300));
// sketches that cover the part (no note in their answer) change nothing
r = p3.compare(model, scan, { sketched: 0.95 });
assert(!/AS CLOSE AS THE SKETCHES GET/.test(r.text));
console.log('T54 AS-CLOSE TEST PASSED');
