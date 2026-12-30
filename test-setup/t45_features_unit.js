// 2.45 unit test: find_features on made-up parts (a plate with a bore and holes, a flange with a hole circle, a
// hexagon, a keyed bore) and, when it is there, a real gear scan. Writes pictures to /tmp/t45.
const path = require('path'), fs = require('fs'), assert = require('assert');
const F = require(path.join(__dirname, '../addons/scan-to-cad/lib/features.js'));
const D = '/tmp/t45'; fs.mkdirSync(D, { recursive: true });

const { circ, rect, inside, segDist, extrude, move, stl } = require('./meshmaker.js');
const show = (name, r) => { fs.writeFileSync(`${D}/${name}.png`, r.image); console.log(`--- ${name}: ${r.summary}\n${r.text}\n`); };

// 1. A plate 80 x 50 x 8 with a 20 mm bore in the middle and two 6.6 mm holes.
stl(D + '/plate.stl', extrude(rect(0, 0, 80, 50, 4), [circ(40, 25, 10), circ(12, 25, 3.3, 32), circ(68, 25, 3.3, 32)], 8));
let r = F.find(D + '/plate.stl'); show('plate', r);
assert.ok(/hole Ø20\.0, axis [+-]z through \(40\.0, 25\.0, 4\.00\), 8\.00 long/.test(r.text), 'bore');
assert.strictEqual((r.text.match(/hole Ø6\.6\d/g) || []).length, 2, 'two small holes');
assert.ok(/facing \+z, at z = 8\.00/.test(r.text) && /facing -z, at z = 0/.test(r.text) && /facing \+x, at x = 80\.0/.test(r.text), 'faces');
assert.ok(!/HOLE CIRCLE|TOOTHED|not closed/.test(r.text), 'no pattern, teeth or gaps on a plate');

// 2. A flange: disc Ø90 x 10 with a Ø20 bore, six Ø9 holes on a Ø64 circle, and a Ø40 x 12 hub on top.
const holes6 = Array.from({ length: 6 }, (_, i) => circ(32 * Math.cos(i * Math.PI / 3), 32 * Math.sin(i * Math.PI / 3), 4.5, 32));
stl(D + '/flange.stl', [...extrude(circ(0, 0, 45, 96), [circ(0, 0, 10), ...holes6], 10), ...move(extrude(circ(0, 0, 20, 64), [circ(0, 0, 10)], 12), [0, 0, 10])]);
r = F.find(D + '/flange.stl'); show('flange', r);
assert.ok(/HOLE CIRCLE: 6 holes, each hole Ø9\.0\d?, their centres on a circle of Ø64\.0/.test(r.text), 'hole circle');
assert.ok(!/OUTLINE/.test(r.text), 'no outline on a flange');
assert.ok(/boss \(round outside\) Ø90\.0/.test(r.text) && /boss \(round outside\) Ø40\.0/.test(r.text), 'outer and hub');
assert.ok(/hole Ø20\.0, axis [+-]z through \(0\.00, 0\.00, 11\.0\), 22\.0 long/.test(r.text), 'bore through disc and hub is one hole: ' + r.text);

// 2b. The same flange as a rough scan (every corner moved up to ±0.15 mm): still the same features.
{ const T = require(path.join(__dirname, '../app/core/lib/parts3d.js')).readMesh(D + '/flange.stl'), key = new Map(), out = [];
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.3;
  for (let i = 0; i < T.length; i += 3) { const k = `${T[i].toFixed(4)},${T[i + 1].toFixed(4)},${T[i + 2].toFixed(4)}`; if (!key.has(k)) key.set(k, [rnd(), rnd(), rnd()]); const j = key.get(k); out.push(T[i] + j[0], T[i + 1] + j[1], T[i + 2] + j[2]); }
  stl(D + '/flange-rough.stl', out); }
r = F.find(D + '/flange-rough.stl'); show('flange-rough', r);
assert.ok(/scan is rough/.test(r.text) && /HOLE CIRCLE: 6 holes, each hole Ø9\.\d+, their centres on a circle of Ø64\.0/.test(r.text) && /hole Ø20\.0/.test(r.text) && /facing \+z, at z = 22\.0/.test(r.text) && !/TOOTHED/.test(r.text), 'rough flange');

// 3. A keyed bore: Ø25 x 30 shaft collar with a Ø12 bore and a 4 x 2 keyway.
const key = []; for (let i = 0; i <= 40; i++) { const a = Math.PI * 2 * i / 48 + Math.asin(2 / 6); if (a < 2 * Math.PI - Math.asin(2 / 6)) key.push([6 * Math.cos(a), 6 * Math.sin(a)]); }
const keyed = [[7.5, -2], ...[...key].reverse().filter(p => p[0] < 7.5 || Math.abs(p[1]) > 2), [7.5, 2]];
const bore = [[Math.sqrt(36 - 4), 2], ...key, [Math.sqrt(36 - 4), -2], [8, -2], [8, 2]];
stl(D + '/collar.stl', extrude(circ(0, 0, 12.5, 64), [bore], 30, 2));
r = F.find(D + '/collar.stl'); show('collar', r);
assert.ok(/hole Ø12\.0, .*cut-out \(a keyway, slot or flat\) about (3\.9\d|4\.0\d?) wide and 2\.0\d? deep, toward \+x/.test(r.text), 'keyway');

// 4. A hexagon, 24 across the flats, 10 thick: corners, not teeth.
const hex = Array.from({ length: 6 }, (_, i) => [12 / Math.cos(Math.PI / 6) * Math.cos(i * Math.PI / 3), 12 / Math.cos(Math.PI / 6) * Math.sin(i * Math.PI / 3)]);
const hexFine = hex.flatMap((p, i) => { const q = hex[(i + 1) % 6]; return Array.from({ length: 6 }, (_, k) => [p[0] + (q[0] - p[0]) * k / 6, p[1] + (q[1] - p[1]) * k / 6]); });
stl(D + '/hex.stl', extrude(hexFine, [circ(0, 0, 5, 40)], 10, 2));
r = F.find(D + '/hex.stl'); show('hex', r);
assert.ok(!/TOOTHED/.test(r.text) && /hole Ø10\.0/.test(r.text), 'hexagon');

// 5. An L-bracket: base 50 x 30 x 4 with two Ø5.5 holes, wall 50 x 30 x 4 standing up with one Ø8.5 hole.
const turnUp = tris => tris.map((v, i, a) => { const k = i % 3, b = i - k; return k === 1 ? -a[b + 2] + 4 : k === 2 ? a[b + 1] : v; });
stl(D + '/bracket.stl', [...extrude(rect(0, 0, 50, 30, 3), [circ(12, 15, 2.75, 32), circ(38, 15, 2.75, 32)], 4, 2.5), ...turnUp(extrude(rect(0, 0, 50, 30, 3), [circ(25, 18, 4.25, 32)], 4, 2.5))]);
r = F.find(D + '/bracket.stl'); show('bracket', r);
assert.strictEqual((r.text.match(/hole Ø5\.50, axis \+z/g) || []).length, 2, 'base holes');
assert.ok(/hole Ø8\.50, axis \+y through \(25\.0, 2\.00, 18\.0\)/.test(r.text) && !/OUTLINE|TOOTHED|HOLE CIRCLE/.test(r.text), 'wall hole');

// 6. a real gear scan, when it is there (16 teeth, 5 holes, hub, keyed bore; lies turned in its file).
const gear = process.env.OAK_GEAR_SCAN || '/tmp/gear-scan.stl';
if (fs.existsSync(gear)) {
  const t0 = Date.now(); r = F.find(gear); show('gear', r); console.log('gear took', Date.now() - t0, 'ms');
  assert.ok(/TOOTHED OUTLINE: 16 teeth/.test(r.text) && /HOLE CIRCLE: 5 holes, each hole Ø9\.\d+, their centres on a circle of Ø46/.test(r.text) && /turned about 3\d°/.test(r.text), 'gear');
  assert.ok(/size as it lies in the file [\d.]+ x [\d.]+ x [\d.]+ mm; along the part's own axes /.test(r.text), 'a turned part: the file\'s size first');
  assert.ok(/hole Ø13\.\d, axis \+z.*cut-out/.test(r.text) && /not closed/.test(r.text) && /boss \(round outside\) Ø30/.test(r.text), 'gear bore and hub');
}
console.log('features unit passed');
