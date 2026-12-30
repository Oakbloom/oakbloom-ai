// 2.126.0: a scan with a free-form hollow is built twice, the second time in a temporary folder. The kept design
// script must end up beside the part under its own name, tell the real scan's name, keep its UTF-8 text on a PC whose
// own text encoding is another one, and take its feature list along; the temporary folder may be on another drive
// (a rename across drives fails).
// Runs the real _with_hollows with a made-up build and a made-up cadquery; needs a python with numpy (PY, or CQ_PY).
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), { spawnSync } = require('child_process');
const PY = process.env.PY || process.env.CQ_PY || (process.platform === 'win32' ? 'python' : 'python3');
if (spawnSync(PY, ['-c', 'import numpy']).status !== 0) { console.log('t126_hollow_files_unit: skipped (no python with numpy)'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't126-')), CAD = path.join(__dirname, '..', 'addons', 'scan-to-cad', 'cad');
const code = `import sys, os, json, types, errno
sys.path.insert(0, ${JSON.stringify(CAD)})
class Body:
    def val(self): return self
    def Faces(self): return [1, 2]
    def Volume(self): return 5.0
cq = types.ModuleType('cadquery')
cq.importers = types.SimpleNamespace(importStep=lambda p: Body())
sys.modules['cadquery'] = cq
import oak_levels as L
def other_drive(a, b): raise OSError(errno.EXDEV, 'Invalid cross-device link')
os.replace = os.rename = other_drive
seen = []
def fake(scan, step, stl, frame, log, design):
    seen.append(scan)
    for f in (step, stl): open(f, 'w').close()
    n = os.path.basename(design)[:-3]
    with open(design, 'w', encoding='utf-8', newline='\\n') as fo:
        fo.write(f"# {n}: from the scan {os.path.basename(scan)} \\u2192 {n}.step\\nclass _SkinBits: pass\\nif __name__ == '__main__':\\n    _w = export(b, R, 1)\\n    print(1)\\n")
    lst = design[:-3] + '-features.json'
    with open(lst, 'w') as fo:
        json.dump({'commands': [len(seen)]}, fo)
    return {'valid': True, 'faces': 9, 'seconds': 1.0, 'design': design, 'features': {'file': lst, 'left_out': []}}
L._capped = lambda scan, path, log: None
L._filled = lambda scan, frame, hollows, path: path
L._find_hollows = lambda *a: [{'axes': [[1.0]], 'deep': 2.0}]
L.cut_hollows = lambda w, hs, log: ([h.update(built=True) for h in hs], w)[1]
L.rewrite = lambda *a: None
import oak_features
same, checked = sys.argv[2] == 'same', []
oak_features.check = lambda cmds, step: (checked.append([cmds, os.path.basename(step)]), {'same': same})[1]
d = sys.argv[1]
r = L._with_hollows(fake, os.path.join(d, 'f\\u00e4ste.stl'), os.path.join(d, 'del.step'), os.path.join(d, 'del.stl'), None, lambda s: None, os.path.join(d, 'del.py'))
print(json.dumps({'features': r.get('features'), 'list': os.path.exists(os.path.join(d, 'del-features.json')), 'checked': checked, 'design': r['design'], 'hollows': r['hollows'], 'text': open(os.path.join(d, 'del.py'), 'rb').read().decode('utf-8'), 'tmp_left': os.path.exists(os.path.dirname(seen[1])), 'builds': len(seen)}))`;
try {
  // LC_ALL=C without UTF-8 mode: the stand-in for a PC whose own encoding cannot hold every letter
  const run = how => spawnSync(PY, ['-c', code, dir, how], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', PYTHONUTF8: '0', PYTHONCOERCECLOCALE: '0', PYTHONIOENCODING: 'utf-8' } });
  const r = run('same');
  assert.strictEqual(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.strictEqual(o.builds, 2, 'built again with the hollow filled');
  assert.strictEqual(o.design, path.join(dir, 'del.py'), 'the script that is told about is the one beside the part');
  assert.strictEqual(o.hollows, 1);
  assert.ok(o.text.startsWith('# del: from the scan f\u00e4ste.stl \u2192 del.step\n'), 'its own name and the real scan\'s name');
  assert.ok(o.text.includes('HOLLOWS = [') && o.text.includes('rewrite(cut_hollows('), 'the hollow is in the script');
  assert.ok(!o.text.includes('\r'), 'plain line ends');
  assert.strictEqual(o.features.file, path.join(dir, 'del-features.json'), 'the feature list that is told about is the one beside the part');
  assert.ok(o.list, 'and it is there');
  assert.deepStrictEqual(o.checked, [[[2], 'del.step']], 'the kept build\'s list, checked again with the hollows cut');
  assert.deepStrictEqual(o.features.left_out, ['the hollows in its flat faces'], 'the list says that it lacks the hollows');
  assert.ok(!o.tmp_left, 'the temporary folder is gone');
  // a list that no longer makes the part is not handed out
  const r2 = run('other');
  assert.strictEqual(r2.status, 0, r2.stderr);
  const o2 = JSON.parse(r2.stdout);
  assert.strictEqual(o2.features, null, 'not told about');
  assert.ok(!o2.list, 'and not left on the disk');
  console.log('t126_hollow_files_unit: 13 passed');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
