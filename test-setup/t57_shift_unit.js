// 2.57 unit test: a model built in the part's own axes but shifted as a whole is told so plainly (gear on the test PC:
// a piece drawn with no sketch offset put the whole part 7.7 mm too high, and the line-up hid half of it).
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const p3 = require('../app/core/lib/parts3d.js');
const { rect, circ, extrude, move, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't57-'));
const part = () => [...extrude(rect(-30, -20, 30, 20, 2), [], 8, 2), ...move(extrude(circ(0, 0, 10, 48), [], 12, 2), [0, 0, 8])];
const f = n => path.join(D, n);
// 1. a scan lying straight in its file
stl(f('scan.stl'), part()); stl(f('good.stl'), part()); stl(f('high.stl'), move(part(), [0, 0, 7.7]));
stl(f('bigger.stl'), [...extrude(rect(-34, -20, 34, 20, 2), [], 8, 2), ...move(extrude(circ(0, 0, 10, 48), [], 12, 2), [0, 0, 8])]);
let r = p3.compare(f('good.stl'), f('scan.stl'));
assert(!/THE WHOLE MODEL IS/.test(r.text), r.text);
r = p3.compare(f('high.stl'), f('scan.stl'));
assert(/^THE WHOLE MODEL IS 7.70 mm TOO HIGH along z: the model runs from 7.70 to 27\.7, the scan \(in the part's own axes\) from 0.00 to 20\.0/.test(r.text), r.text.slice(0, 400));
assert(!/the line-up is right/.test(r.text) && !/NEARLY THERE|AS CLOSE/.test(r.text), r.text);
r = p3.compare(f('bigger.stl'), f('scan.stl'));
assert(!/THE WHOLE MODEL IS/.test(r.text), 'a model of another size is not called shifted');
// 2. a scan lying turned in its file: the model is built in the part's own axes
const T = Float32Array.from(part()), a = 0.5, c = Math.cos(a), s = Math.sin(a);
const turned = Array.from(T).map((v, i, arr) => { const k = i % 3, b = i - k, x = arr[b], z = arr[b + 2]; return k === 0 ? x * c - z * s + 40 : k === 2 ? x * s + z * c - 5 : v + 12; });
stl(f('turned.stl'), turned);
const S = p3.readMesh(f('turned.stl')), own = p3.partAxes(S), O = p3.toFrame(S, own);
const ob = p3.boxOf(O); const up = ob.size.indexOf(Math.min(...ob.size));   // the 20 mm direction of the own frame
const sh = [0, 0, 0]; sh[up] = -5;
stl(f('own-good.stl'), Array.from(O)); stl(f('own-off.stl'), Array.from(O).map((v, i) => v + sh[i % 3]));
r = p3.compare(f('own-good.stl'), f('turned.stl'));
assert(!/THE WHOLE MODEL IS/.test(r.text), r.text.slice(0, 300));
r = p3.compare(f('own-off.stl'), f('turned.stl'));
assert(new RegExp(`^THE WHOLE MODEL IS 5.00 mm TOO (LOW|FAR TOWARD -${'xyz'[up]}) along ${'xyz'[up]}`).test(r.text), r.text.slice(0, 400));
console.log('T57 SHIFT TEST PASSED');
