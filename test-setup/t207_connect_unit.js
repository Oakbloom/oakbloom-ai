// 2.205: "Connect your programs": where Oakbloom finds Blender, SolidCraft and QuickSurface on Windows and Linux, which copy
// it takes, and what it starts. Made-up folders, nothing is run.  node test-setup/t207_connect_unit.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't207-')), own = require('../app/core/lib/ownprograms'), lib = require('../app/core/lib/toolbox');
const entry = id => lib.CATALOG.find(t => t.id === id), put = f => { const p = path.join(T, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); return p; };
const gone = f => fs.rmSync(path.join(T, f), { recursive: true });
(async () => {
  // Windows: Program Files, the newest of several (5.10 after 5.9), an unpacked copy in Downloads.
  const win = { platform: 'win32', home: path.join(T, 'w/user'), env: { ProgramFiles: path.join(T, 'w/pf'), 'ProgramFiles(x86)': path.join(T, 'w/pf86'), LocalAppData: path.join(T, 'w/user/AppData/Local'), Path: path.join(T, 'w/none') } };
  const w = id => own.locate(entry(id), win);
  for (const id of ['blender', 'solidcraft-own', 'quicksurface']) assert.deepStrictEqual(w(id), {}, id);
  const portable = put('w/user/Downloads/blender-5.3-windows-x64/blender-5.3-windows-x64/blender.exe'); assert.strictEqual(w('blender').found.command, portable);
  put('w/pf/Blender Foundation/Blender 5.9/blender.exe'); const b510 = put('w/pf/Blender Foundation/Blender 5.10/blender.exe'); assert.strictEqual(w('blender').found.command, b510);
  const sc = put('w/pf/SolidCraft/solidcraft-cli.exe'); assert.strictEqual(w('solidcraft-own').found.command, sc);
  // QuickSurface: the copy in Program Files cannot read its own guidance, so it is not taken; the user's own is.
  put('w/pf/KVS Ltd/QUICKSURFACE2027/qs_mcp.exe'); assert.deepStrictEqual(w('quicksurface'), { almost: true });
  const qs = put('w/user/AppData/Local/KVS/QUICKSURFACE/qs_mcp.exe'); assert.strictEqual(w('quicksurface').found.command, qs);
  // A variable that is not set is no place ("/KVS/…").
  assert.deepStrictEqual(own.locate(entry('quicksurface'), { ...win, env: {} }), {});

  // Linux: the command, a Flatpak (with its own command and the folder it may write in), an unpacked copy; no QuickSurface.
  const lin = { platform: 'linux', home: path.join(T, 'l'), env: { PATH: path.join(T, 'bin') } }, l = id => own.locate(entry(id), lin);
  assert.deepStrictEqual([l('blender'), l('solidcraft-own'), l('quicksurface')], [{}, {}, { system: false }]);
  put('l/.local/share/flatpak/app/org.blender.Blender/current/x'); assert.deepStrictEqual(l('blender'), {}, 'no flatpak command');
  const flat = put('bin/flatpak'); assert.deepStrictEqual(l('blender').found.args, ['run', 'org.blender.Blender']); assert.strictEqual(l('blender').found.command, flat);
  put('l/.local/share/flatpak/app/io.tangencylabs.solidcraft/current/x');
  const c = entry('solidcraft-own').connector('', { found: l('solidcraft-own').found, partsDir: '/home/x/Oakbloom/Parts' });
  assert.deepStrictEqual(c.args, ['run', '--filesystem=/home/x/Oakbloom/Parts', '--command=solidcraft-cli', 'io.tangencylabs.solidcraft', 'mcp', '--headless', '--allow-path', '/home/x/Oakbloom/Parts']);
  const cmd = put('bin/blender'); assert.strictEqual(l('blender').found.command, cmd); gone('bin/blender'); gone('bin/flatpak');
  const un = put('l/Downloads/blender-5.3.1-linux-x64/blender'); assert.strictEqual(l('blender').found.command, un);

  // The list: asked for by Setup only. What the model may suggest, and its text, stay as they were.
  const places = { blender: { found: { command: '/usr/bin/blender', args: [], where: '/usr/bin/blender' } }, quicksurface: { almost: true }, 'solidcraft-own': { found: { command: '/usr/bin/solidcraft-cli', args: [], where: '/usr/bin/solidcraft-cli' } } };
  const tb = lib.make({ root: path.join(T, 'root'), locate: t => places[t.id] || {} });
  assert.deepStrictEqual(tb.list({}).map(t => t.id), ['cadquery', 'scan-to-cad', 'uv']);
  const shown = Object.fromEntries(tb.list({}, { connect: true }).filter(t => t.offer === 'connect').map(t => [t.id, t]));
  assert.strictEqual(shown.blender.place, '/usr/bin/blender'); assert.match(shown.blender.thirdParty, /not made or checked by the Blender Foundation/); assert.match(shown.quicksurface.almost, /switch on QUICKSURFACE AI/);
  // SolidCraft: nothing is looked up or downloaded, its own session (never the user's open window), and no steps of Oakbloom's for one program.
  const s = await tb.install('solidcraft-own', { partsDir: '/p' }); assert.deepStrictEqual([s.command, s.args, s.ask, s.notes, s.tool], ['/usr/bin/solidcraft-cli', ['mcp', '--headless', '--allow-path', '/p'], 'changes', undefined, 'solidcraft-own']);
  await assert.rejects(tb.install('quicksurface', { partsDir: '/p' }), /QuickSurface can't be connected yet\. Open QuickSurface, switch on/);
  // CadQuery stays the one a 3D file switches on.
  assert.deepStrictEqual(lib.CATALOG.filter(t => t.offer === 'connect' && t.parts), []);
  // Connectors added by hand are known by their program.
  for (const [id, line] of [['quicksurface', 'C:\\Users\\x\\AppData\\Local\\KVS\\QUICKSURFACE\\qs_mcp.exe '], ['solidcraft-own', '/usr/bin/solidcraft-cli mcp'], ['blender', 'uvx blender-mcp']]) assert.deepStrictEqual(lib.CATALOG.filter(t => t.known && t.known.test(line)).map(t => t.id), [id]);
  fs.rmSync(T, { recursive: true }); console.log('own programs unit passed');
})().catch(e => { console.error(e); process.exit(1); });
