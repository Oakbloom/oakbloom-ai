// 2.44 unit test: view_part draws meshes (and turns tilted ones to their own axes); compare_to_scan finds
// a matching model, a wrong size and an invented feature. Writes pictures to /tmp/t44 for a look.
const path = require('path'), fs = require('fs'), assert = require('assert');
const p3 = require(path.join(__dirname, '../app/core/lib/parts3d.js'));
const D = '/tmp/t44'; fs.mkdirSync(D, { recursive: true });
// A box as a subdivided mesh (so a scan has many points), optionally with noise.
function box([x0, y0, z0], [x1, y1, z1], n = 20, noise = 0) {
  const tris = [], j = () => (Math.random() - 0.5) * 2 * noise;
  const face = (o, u, v) => { for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
    const P = (a, b) => [0, 1, 2].map(c => o[c] + u[c] * a / n + v[c] * b / n + j());
    tris.push(...P(i, k), ...P(i + 1, k), ...P(i + 1, k + 1), ...P(i, k), ...P(i + 1, k + 1), ...P(i, k + 1)); } };
  const X = x1 - x0, Y = y1 - y0, Z = z1 - z0;
  face([x0, y0, z0], [X, 0, 0], [0, Y, 0]); face([x0, y0, z1], [X, 0, 0], [0, Y, 0]);
  face([x0, y0, z0], [X, 0, 0], [0, 0, Z]); face([x0, y1, z0], [X, 0, 0], [0, 0, Z]);
  face([x0, y0, z0], [0, Y, 0], [0, 0, Z]); face([x1, y0, z0], [0, Y, 0], [0, 0, Z]);
  return tris;
}
function stl(file, tris) {
  const n = tris.length / 9, b = Buffer.alloc(84 + n * 50); b.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) b.writeFloatLE(tris[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  fs.writeFileSync(file, b);
}
(async () => {
  stl(D + '/scan.stl', box([0, 0, 0], [50, 30, 4], 30, 0.03));
  stl(D + '/good.stl', box([0, 0, 0], [50, 30, 4], 2));
  stl(D + '/big.stl', box([0, 0, 0], [50.6, 30, 4], 2));
  stl(D + '/extra.stl', [...box([0, 0, 0], [50, 30, 4], 2), ...box([20, 10, 4], [26, 16, 7], 2)]);
  let r = p3.compare(D + '/good.stl', D + '/scan.stl');
  console.log('good:', r.summary); assert.ok(/matches/.test(r.summary), r.text);
  r = p3.compare(D + '/big.stl', D + '/scan.stl');
  console.log('big:', r.summary); assert.ok(!/matches/.test(r.summary) && /x 50/.test(r.text), r.text);
  r = p3.compare(D + '/extra.stl', D + '/scan.stl'); fs.writeFileSync(D + '/extra-compare.png', r.image);
  console.log('extra:', r.summary); assert.ok(/surfaces the scan does not have/.test(r.text) && /x 2\d(\.\d+)? to 2\d/.test(r.text), r.text);
  console.log(r.text.split('\n').slice(4).join('\n'));
  // A model built elsewhere (moved and turned) is lined up first.
  const c = Math.cos(0.4), sn = Math.sin(0.4);
  stl(D + '/away.stl', box([0, 0, 0], [50, 30, 4], 2).map((v, i, arr) => { const k = i % 3, b = i - k, x = arr[b], y = arr[b + 1];
    return k === 0 ? x * c - y * sn + 100 : k === 1 ? x * sn + y * c - 40 : v + 7; }));
  let t0 = Date.now(); r = p3.compare(D + '/away.stl', D + '/scan.stl');
  console.log('away:', r.summary, Date.now() - t0, 'ms |', r.text.split('\n')[1]); assert.ok(/matches/.test(r.summary) && /lined it up/.test(r.text), r.text);
  // 2.45: a rough scan (±0.4 mm) of the right part is not called a mismatch; a wrong part on it still is.
  stl(D + '/rough.stl', box([0, 0, 0], [50, 30, 4], 40, 0.4));
  r = p3.compare(D + '/good.stl', D + '/rough.stl'); fs.writeFileSync(D + '/rough-compare.png', r.image);
  console.log('rough:', r.summary, '|', r.text.split('\n').slice(0, 5).join(' / '));
  assert.ok(!/DOES NOT MATCH/.test(r.text) && /scan itself is rough/.test(r.text) && /matches|good enough/.test(r.text), r.text);
  stl(D + '/short.stl', box([0, 0, 0], [44, 30, 4], 2));
  r = p3.compare(D + '/short.stl', D + '/rough.stl'); console.log('rough vs short:', r.summary);
  assert.ok(!/matches/.test(r.summary) && /Places where/.test(r.text), r.text);
  r = p3.compare(D + '/good.stl', D + '/scan.stl'); assert.ok(!/rough/.test(r.text), 'fine scan keeps 0.1 mm');
  r = p3.view(D + '/scan.stl'); fs.writeFileSync(D + '/scan-view.png', r.image); assert.ok(r.ok && !/turned/.test(r.text));
  // A tilted copy is drawn along its own axes.
  const a = 0.6, tilted = box([0, 0, 0], [50, 30, 4], 4).map((v, i, arr) => { const k = i % 3, b = i - k; const x = arr[b], z = arr[b + 2];
    return k === 0 ? x * Math.cos(a) - z * Math.sin(a) : k === 2 ? x * Math.sin(a) + z * Math.cos(a) : v; });
  stl(D + '/tilted.stl', tilted); r = p3.view(D + '/tilted.stl'); fs.writeFileSync(D + '/tilted-view.png', r.image);
  assert.ok(/turned about 3\d°/.test(r.text), r.text);
  // Pictures pass through; other files are refused plainly.
  r = p3.view(D + '/scan-view.png'); assert.ok(r.ok && r.image);
  fs.writeFileSync(D + '/x.step', 'ISO-10303-21;'); r = await p3.tools(f => f).execute('view_part', { path: D + '/x.step' });
  assert.ok(!r.ok && /export the part as STL/.test(r.text), r.text);
  console.log('parts3d unit passed');
})().catch(e => { console.error(e); process.exit(1); });
