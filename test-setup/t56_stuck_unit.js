// 2.56 unit test: a model that is nearly there, or no closer than the last comparison, is told to export and answer
// (gear on the test PC: 94 % within 0.3 mm with one tooth off, then ten minutes of inspecting until the time ran out).
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const p3 = require('../app/core/lib/parts3d.js');
const { rect, extrude, move, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't56s-'));
const block = () => extrude(rect(-30, -20, 30, 20, 1), [], 10, 1);
const f = n => path.join(D, n);
stl(f('small.stl'), [...block(), ...move(extrude(rect(-2, -2, 2, 2, 1), [], 2, 1), [0, 0, 10])]);     // one small boss off
stl(f('big.stl'), [...block(), ...move(extrude(rect(-28, -18, 28, 18, 1), [], 15, 1), [0, 0, 10])]);   // a big block off
stl(f('model.stl'), block());
// one small place off: nearly there, export now
let r = p3.compare(f('model.stl'), f('small.stl'));
assert(/^NEARLY THERE: 9\d% of the scan is within 0.30 mm/.test(r.text), r.text.slice(0, 300));
assert(/export STEP now/.test(r.text) && !/DOES NOT MATCH/.test(r.text) && !/Fix the listed places in the model/.test(r.text), r.text);
assert(r.score && r.score.n === 1, JSON.stringify(r.score));
// a big part missing: the old verdict, also on a second try with no gain (under 80 %)
r = p3.compare(f('model.stl'), f('big.stl'));
const w = r.score.w03; assert(w < 80, String(w));
r = p3.compare(f('model.stl'), f('big.stl'), { before: r.score });
assert(!/NO CLOSER/.test(r.text), r.text.slice(0, 200));
// 80-90 %: first time the places to fix, second time with no gain "no closer"
stl(f('mid.stl'), [...block(), ...move(extrude(rect(-14, -10, 14, 10, 1), [], 8, 1), [0, 0, 10])]);
r = p3.compare(f('model.stl'), f('mid.stl'));
assert(r.score.w03 >= 80 && r.score.w03 < 90, String(r.score.w03));
assert(!/NO CLOSER|NEARLY/.test(r.text) && /Fix the listed places/.test(r.text), r.text.slice(0, 300));
r = p3.compare(f('model.stl'), f('mid.stl'), { before: r.score });
assert(/^NO CLOSER THAN LAST TIME/.test(r.text) && r.score.n === 2, r.text.slice(0, 300));
// a part that matches: unchanged
r = p3.compare(f('model.stl'), f('model.stl'), { before: { w03: 100, n: 3 } });
assert(/the model matches the scan/.test(r.text) && !/NO CLOSER|NEARLY/.test(r.text), r.text);
// the tool keeps the last result per chat and scan
(async () => {
  const t = p3.tools(x => x);
  let a = await t.execute('compare_to_scan', { model: f('model.stl'), scan: f('mid.stl') }, 'c1');
  // 2.58: the score stays on the result for Oakbloom itself (agent.js), with the files; it is not in the text
  assert(!/NO CLOSER/.test(a.text) && a.score && a.score.scan === f('mid.stl') && !/w03/.test(a.text));
  a = await t.execute('compare_to_scan', { model: f('model.stl'), scan: f('mid.stl') }, 'c2');
  assert(!/NO CLOSER/.test(a.text), 'another chat starts fresh');
  a = await t.execute('compare_to_scan', { model: f('model.stl'), scan: f('mid.stl') }, 'c1');
  assert(/^NO CLOSER/.test(a.text), a.text.slice(0, 200));
  console.log('T56 STUCK TEST PASSED');
})();
