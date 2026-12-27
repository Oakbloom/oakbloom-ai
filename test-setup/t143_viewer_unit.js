// 2.143: what the 3D viewer gets from the Core (lib/partview.js): lighter meshes, normals, edge lines, distances, the
// pairing of a part with its scan, STEP files, and stopping. No CadQuery needed.
//   node test-setup/t143_viewer_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const v = require('../app/core/lib/partview');
let bad = 0;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak143-')), at = f => path.join(dir, f);

// A box of n x n squares to a side.
function box(size, n = 1, move = [0, 0, 0]) {
  const out = [];
  for (let k = 0; k < 3; k++) for (const end of [0, 1]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const p = (a, b) => { const q = [0, 0, 0]; q[k] = end * size[k]; q[(k + 1) % 3] = a / n * size[(k + 1) % 3]; q[(k + 2) % 3] = b / n * size[(k + 2) % 3]; return q.map((x, m) => x + move[m]); };
    const [a, b, c, d] = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
    out.push(...(end ? [a, b, c, a, c, d] : [a, c, b, a, d, c]).flat());
  }
  return Float32Array.from(out);
}
function stl(file, T) {
  const n = T.length / 9, b = Buffer.alloc(84 + n * 50); b.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) b.writeFloatLE(T[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  fs.writeFileSync(at(file), b);
}
function parse(blocks) {
  const b = Buffer.concat(blocks.map(x => Buffer.from(x))), len = b.readUInt32LE(0), head = JSON.parse(b.subarray(4, 4 + len).toString());
  return { head, rest: b.length - 4 - len, need: head.meshes.reduce((n, m) => n + m.corners * (m.dist ? 20 : 16) + m.lines * 12, 0), whole: (4 + len) % 4 === 0 };
}

(async () => {
  const cube = box([40, 30, 10]), s = v.shade(cube, 25, true);
  check(s.lines.length / 6 === 12, `a box is drawn with its 12 edges (${s.lines.length / 6})`);
  check([...Array(36).keys()].every(c => Math.max(...[0, 1, 2].map(k => Math.abs(s.normals[c * 4 + k]))) === 127), 'a box keeps sharp corners');

  const fine = box([40, 30, 10], 60), light = v.lighter(fine, 8000);
  check(v.lighter(fine, 1e6) === fine, 'a small scan is left as it is');
  check(light.length / 9 <= 9000 && light.length / 9 > 2500, `43,200 triangles made ${(light.length / 9)} for a limit of 8,000`);
  let off = 0; for (let i = 0; i < light.length; i += 3) off = Math.max(off, Math.min(...[[0, 40], [1, 30], [2, 10]].flatMap(([k, m]) => [Math.abs(light[i + k]), Math.abs(light[i + k] - m)])));
  check(off < 0.8, `the lighter scan stays on the surface (${off.toFixed(2)} mm at the edges)`);

  const up = box([40, 30, 10], 8, [0, 0, 0.5]), d = v.distances(up, v.weld(up), cube, 1.5);
  const top = [], side = []; for (let c = 0; c < d.length; c++) (up[c * 3 + 2] > 10.4 ? top : up[c * 3 + 2] > 1 && up[c * 3 + 2] < 9.9 ? side : []).push(d[c]);
  check(top.length > 100 && top.every(x => Math.abs(x - 0.5) < 1e-3), 'a top 0.5 mm too high is 0.5 mm off');
  check(side.length > 100 && side.every(x => x < 1e-3), 'walls in the right place are 0 off');
  const away = box([5, 5, 5], 1, [100, 0, 0]); check(v.distances(away, v.weld(away), cube, 1.5).every(x => x === 1.5), 'far away counts as the limit');

  stl('part.stl', box([40, 30, 10], 20)); stl('part-levels.stl', box([40, 30, 10], 1, [200, 0, 0])); stl('other.stl', box([5, 5, 5], 4));
  fs.writeFileSync(at('part-levels.step'), 'x'); fs.writeFileSync(at('own.step'), 'x'); fs.writeFileSync(at('note.txt'), 'x');
  const both = parse(await v.run({ scan: at('part.stl'), cad: at('part-levels.stl') }));
  check(both.head.meshes.map(m => m.kind).join() === 'scan,cad' && both.rest === both.need && both.whole, 'scan and part come in one answer of the right length');
  check(both.head.fits < 0.05 && both.head.meshes[1].max[0] < 41, 'a part built somewhere else is laid on the scan');
  const err = await v.run({ scan: at('note.txt') }).catch(e => e.message); check(/STL/.test(err), 'a file that is no mesh says so');
  const ctl = new AbortController(), stopped = v.run({ scan: at('part.stl') }, { signal: ctl.signal }).catch(e => e.message); ctl.abort(); check(await stopped === 'stopped', 'closing the panel stops the reading');

  const find = p => { const f = path.join(dir, path.basename(p)); if (!fs.existsSync(f)) throw new Error(`${p} was not found`); return f; };
  const user = (name, saved) => ({ role: 'user', data: { files: [{ name, text: saved ? `[3D/CAD file from the user, saved by Oakbloom at: ${at(saved)}]` : '' }] } });
  const names = r => [r.file, r.scan].map(x => x && path.basename(x)).join();
  check(names(v.pick([user('part.stl'), user('other.stl')], 'part-levels.step', find)) === 'part-levels.step,part.stl', 'a built part finds its own scan by name');
  check(names(v.pick([user('part.stl')], 'part.stl', find)) === 'part.stl,', 'a scan is shown alone');
  check(names(v.pick([user('part.stl', 'other.stl')], 'part.stl', find)) === 'other.stl,', 'a file saved under another name is found there');
  check(names(v.pick([{ role: 'tool', data: { name: 'compare_to_scan', args: { scan: 'part.stl' } } }], 'own.step', find)) === 'own.step,part.stl', 'a scan that was compared with counts');
  const no = f => { try { v.pick([], f, find); return ''; } catch (e) { return e.message; } };
  check(/STL, OBJ and STEP/.test(no('note.txt')) && /not found/.test(no('gone.stl')), 'other files and missing files are refused');

  check((await v.meshOf(at('part-levels.step'), null)).mesh === at('part-levels.stl'), 'a built STEP uses the mesh beside it');
  check(/CadQuery/.test(await v.meshOf(at('own.step'), null).catch(e => e.message)), 'another STEP file without CadQuery says what is needed');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})();
