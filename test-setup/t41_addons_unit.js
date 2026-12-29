// 2.41 unit test: the add-on steps for FreeCAD and Blender (real catalog entries, fake PyPI on 127.0.0.1:19941,
// fake uvx/blender programs).  node t41_addons_unit.js
const fs = require('fs'), path = require('path'), assert = require('assert'), crypto = require('crypto'), { execFileSync } = require('child_process');
const T = '/tmp/t41'; fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T + '/bin', { recursive: true });
process.env.OAK_TEST_TOOL_SOURCES = 'http://127.0.0.1:19941';
process.env.OAK_TEST_APPDATA = T + '/appdata';
const SRV = T + '/srv'; fs.mkdirSync(SRV);
const server = require('http').createServer((q, r) => { const f = path.join(SRV, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isFile()) r.end(fs.readFileSync(f)); else { r.writeHead(404); r.end(); } }).listen(19941, '127.0.0.1');
const put = (p, j) => { fs.mkdirSync(path.dirname(path.join(SRV, p)), { recursive: true }); fs.writeFileSync(path.join(SRV, p), JSON.stringify(j)); };
// The FreeCAD source package with its add-on folder.
const src = T + '/src/freecad_mcp-0.1.34/addon/FreeCADMCP'; fs.mkdirSync(src, { recursive: true });
fs.writeFileSync(src + '/InitGui.py', '# add-on\n'); fs.writeFileSync(src + '/Init.py', '');
execFileSync('tar', ['-czf', SRV + '/fc.tgz', '-C', T + '/src', 'freecad_mcp-0.1.34']);
const sum = crypto.createHash('sha256').update(fs.readFileSync(SRV + '/fc.tgz')).digest('hex');
const pyfile = sha => ({ info: { version: '0.1.34' }, urls: [{ filename: 'freecad_mcp-0.1.34.tar.gz', url: 'http://127.0.0.1:19941/fc.tgz', size: fs.statSync(SRV + '/fc.tgz').size, digests: { sha256: sha } }] });
put('pypi/pypi/freecad-mcp/json', { info: { version: '0.1.34' }, urls: [] });
put('pypi/pypi/freecad-mcp/0.1.34/json', pyfile(sum));
put('pypi/pypi/mcp-for-blender/json', { info: { version: '2.7.1' }, urls: [] });
// Fake programs: uvx (install-addon) and blender (switches the add-on on).
fs.writeFileSync(T + '/bin/uvx', '#!/bin/sh\necho "$@" > ' + T + '/uvx-args\necho "$PYTHONIOENCODING" > ' + T + '/uvx-env\n[ "$FAIL" = 1 ] && { echo "Could not find a Blender user addons directory."; exit 1; }\necho "Installed the addon"\n'); fs.chmodSync(T + '/bin/uvx', 0o755);
fs.writeFileSync(T + '/bin/blender', `#!/bin/sh
echo "$@" >> ${T}/blender-args
echo 'OAKBLOOM_RESULT {"ok": true, "error": null, "dir": "/x/5.3/scripts/addons", "opened": '"\${OPENED:-true}}"
`); fs.chmodSync(T + '/bin/blender', 0o755);
fs.writeFileSync(T + '/bin/pgrep', '#!/bin/sh\nexit 1\n'); fs.chmodSync(T + '/bin/pgrep', 0o755);   // no Blender is open, whatever runs on this computer
process.env.PATH = T + '/bin:' + process.env.PATH;
const lib = require(path.join(__dirname, '../app/core/lib/toolbox.js'));
const real = id => lib.CATALOG.find(t => t.id === id);
const uv = { id: 'uv', name: 'uv', helper: true, kind: 'npx', source: { type: 'npm', pkg: 'x' }, fallback: '1' };   // already "present"
const progs = { 'FreeCAD.exe': '/opt/FreeCAD 1.1/bin/FreeCAD.exe', blender: T + '/bin/blender' };
const make = () => lib.make({ root: T + '/root', catalog: [uv, real('freecad'), real('blender')], platform: 'linux', findProgram: e => progs[e] || null, locate: t => (progs[t.id] ? { found: { command: progs[t.id], args: [], where: progs[t.id] } } : {}), log: () => {} });
(async () => {
  const ctx = { partsDir: T + '/parts' };
  // FreeCAD: add-on copied into %APPDATA%\FreeCAD\v1-1\Mod, auto-start switched on, the user's other settings kept.
  const data = T + '/appdata/FreeCAD/v1-1'; fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(data + '/freecad_mcp_settings.json', JSON.stringify({ allowed_ips: '127.0.0.1', auth_token: 'keep' }));
  let tb = make();
  const c = await tb.install('freecad', ctx);
  assert.ok(fs.existsSync(data + '/Mod/FreeCADMCP/InitGui.py'), 'add-on in Mod');
  assert.ok(fs.existsSync(data + '/Mod/FreeCADMCP/.oakbloom'), 'marked as ours');
  const st = JSON.parse(fs.readFileSync(data + '/freecad_mcp_settings.json', 'utf8'));
  assert.equal(st.auto_start_rpc, true); assert.equal(st.auth_token, 'keep');
  assert.match(c.setupNote, /Open FreeCAD/); assert.deepEqual(c.args, ['freecad-mcp==0.1.34']);
  assert.equal(fs.readdirSync(T + '/root/tools/freecad').length, 0, 'no download left behind');
  assert.equal(await tb.undo('freecad'), ''); assert.ok(!fs.existsSync(data + '/Mod/FreeCADMCP'), 'Remove deletes the add-on');
  // FreeCAD 1.0 keeps its settings without a version folder.
  progs['FreeCAD.exe'] = '/opt/FreeCAD 1.0/bin/FreeCAD.exe'; tb = make(); await tb.install('freecad', ctx);
  assert.ok(fs.existsSync(T + '/appdata/FreeCAD/Mod/FreeCADMCP/InitGui.py'), 'FreeCAD 1.0 folder');
  // A wrong checksum is refused.
  put('pypi/pypi/freecad-mcp/0.1.34/json', pyfile('0'.repeat(64))); tb = make();
  await assert.rejects(tb.install('freecad', ctx), /checksum/);
  put('pypi/pypi/freecad-mcp/0.1.34/json', pyfile(sum));
  // Blender: install-addon through uvx, then switched on in Blender run in the background, telemetry off, safe mode on.
  tb = make();
  const b = await tb.install('blender', ctx);
  assert.match(fs.readFileSync(T + '/uvx-args', 'utf8'), /mcp-for-blender==2.7.1 install-addon --addons-dir \/x\/5\.3\/scripts\/addons/);
  assert.match(fs.readFileSync(T + '/blender-args', 'utf8'), /--background --python-expr .* -- on/s);
  assert.match(b.setupNote, /Oakbloom opens it if it is closed/); assert.ok(b.readOnly.includes('get_scene_info'));
  assert.match(fs.readFileSync(T + '/uvx-env', 'utf8'), /utf-8/, 'Python prints UTF-8'); assert.equal(b.env.DISABLE_TELEMETRY, 'true'); assert.equal(b.env.BLENDER_MCP_SAFE_MODE, '1');
  assert.equal(await tb.undo('blender'), ''); assert.match(fs.readFileSync(T + '/blender-args', 'utf8'), /-- off/);
  // A version of Blender that was never opened: its settings are not saved for it, so its question about the old ones still comes.
  process.env.OPENED = 'false'; tb = make(); fs.rmSync(T + '/blender-args');
  assert.match((await tb.install('blender', ctx)).setupNote, /Open this version of Blender once/); assert.doesNotMatch(fs.readFileSync(T + '/blender-args', 'utf8'), /-- on/);
  delete process.env.OPENED;
  // The add-on can't be put in place: a plain sentence instead of a stack trace.
  process.env.FAIL = '1'; tb = make();
  await assert.rejects(tb.install('blender', ctx), /Blender can't be connected yet\. The Blender add-on could not be put in place/);
  delete process.env.FAIL;
  // Program missing: nothing is downloaded.
  delete progs.blender; tb = make(); fs.rmSync(T + '/uvx-args');
  await assert.rejects(tb.install('blender', ctx), /Blender was not found on this computer/); assert.ok(!fs.existsSync(T + '/uvx-args'));
  server.close(); server.closeAllConnections();
  console.log('add-on unit passed');
})().catch(e => { console.error(e); process.exit(1); });
