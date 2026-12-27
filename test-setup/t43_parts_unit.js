// 2.43 unit test: the light workspace can read (never write) the Oakbloom Parts folder: read_file by full path,
// run_python at /parts and with the Windows-style full path the models write. The Python part needs Pyodide:
//   LIGHT_ROOT=folder node test-setup/t43_parts_unit.js   (without it only the file part runs, and it says so)
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const ws = require(path.join(__dirname, '../app/core/lib/lightws.js'));
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'oak43-')), P = path.join(D, 'Oakbloom Parts');
fs.mkdirSync(path.join(P, 'scanruler-work'), { recursive: true });
fs.writeFileSync(path.join(P, 'outline.json'), JSON.stringify({ width: 77.8, holes: 2 }));
fs.writeFileSync(path.join(P, 'scanruler-work', 'bores.json'), JSON.stringify({ bores: [] }));
ws.configure({ root: process.env.LIGHT_ROOT || path.join(D, 'light'), folder: path.join(D, 'ws') });
ws.setParts(P);
(async () => {
  let r = ws.execute('read_file', { path: P + '/outline.json' }); r = await r;
  assert.ok(r.ok && /77.8/.test(r.text), 'read_file by full path: ' + r.text);
  r = await ws.execute('read_file', { path: '/parts/outline.json' }); assert.ok(r.ok, 'read_file /parts');
  r = await ws.execute('read_file', { path: P + '/../../etc/passwd' }); assert.ok(!r.ok, 'no way out of Parts');
  r = await ws.execute('read_file', { path: '/etc/passwd' }); assert.ok(!r.ok && /Parts folder/.test(r.text), 'other paths refused: ' + r.text);
  // 2.44: a short path a connector printed (relative to Parts) is found there; a bare name gets a pointer.
  r = await ws.execute('read_file', { path: 'scanruler-work/bores.json' }); assert.ok(r.ok && /bores/.test(r.text), 'relative Parts path: ' + r.text);
  r = await ws.execute('read_file', { path: 'bores.json' }); assert.ok(!r.ok && /\/parts\/scanruler-work\/bores.json/.test(r.text), 'pointer: ' + r.text);
  r = await ws.execute('read_file', { path: '../etc/passwd' }); assert.ok(!r.ok, 'relative escape refused: ' + r.text);
  if (!process.env.LIGHT_ROOT) { console.log('parts unit passed (files only: no LIGHT_ROOT, so Python was not tried)'); return; }
  r = await ws.runPython({ code: "import json\nprint(json.load(open('/parts/outline.json'))['width'])" });
  assert.ok(r.ok && /77.8/.test(r.text), '/parts in Python: ' + r.text);
  r = await ws.runPython({ code: `import json\nprint(json.load(open('${P}/outline.json'))['holes'])` });
  assert.ok(r.ok && /Output:\n2/.test(r.text), 'full path rewritten: ' + r.text);
  r = await ws.runPython({ code: "with open('/parts/new.txt','w') as f:\n    f.write('x')" });
  assert.ok(!fs.existsSync(P + '/new.txt'), 'Parts stays read-only');
  console.log('write attempt:', r.summary, '|', r.text.split('\n').slice(-1)[0].slice(0, 120));
  assert.ok(!/ExperimentalWarning/.test(r.text), 'Node warnings are hidden');
  console.log('parts unit passed');
})().catch(e => { console.error(e); process.exit(1); });
