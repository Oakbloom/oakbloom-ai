// "Connect your programs" with the real Blender and SolidCraft, on a throwaway computer that has them (.github/workflows/connect-check.yml).
// Starts the Core, presses Connect as Setup does, opens Blender and uses both through their connectors, and disconnects.
//   node test-setup/connect_real_test.js        It changes Blender's settings: only where nobody minds.
if (!process.env.CI) { console.error('Only on a throwaway computer (CI=1).'); process.exit(1); }
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-')), PORT = 3197, KEY = 'e'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms));
const core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { env: { ...process.env, OAK_TOKEN: KEY, OAK_PORT: String(PORT), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_IDLE_MS: '99999999' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; for (const s of [core.stdout, core.stderr]) s.on('data', d => { log += d; });
const api = async (method, p, body) => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'X-Oak-Key': KEY, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const t = await r.text(); if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${t.slice(0, 300)}`); return t; };
const rows = async () => Object.fromEntries(JSON.parse(await api('GET', '/api/tools')).tools.filter(t => t.offer === 'connect').map(t => [t.id, t]));
const connector = async tool => JSON.parse(await api('GET', '/api/connectors')).connectors.find(c => c.tool === tool);
async function connect(id) {
  const out = await api('POST', '/api/tools/install', { id }), bad = /"type":"error","message":"((?:[^"\\]|\\.)*)"/.exec(out); assert(!bad, `${id}: ${bad && bad[1]}`);
  const r = (await rows())[id]; assert(r.added && !r.gone, JSON.stringify(r)); console.log(`${id}: ${r.place} -> connected. ${r.setupNote}`); return r;
}
(async () => {
  for (let i = 0; ; i++) { try { await rows(); break; } catch (e) { if (i > 60) throw e; await wait(500); } }
  const found = await rows(); console.log(Object.entries(found).map(([k, t]) => `${k}: ${t.place || t.almost || 'not found'}`).join('\n'));
  assert(found.blender.place, 'Blender was not found'); assert(found['solidcraft-own'].place, 'SolidCraft was not found');
  await connect('solidcraft-own');
  const note = (await connect('blender')).setupNote;
  assert.match(note, /^Ask for something in Blender/, 'the add-on is on');            // a new Blender with no older settings: nothing for the user to do

  // Used through the same code as a chat.
  const { client } = require('../app/core/lib/mcp'), use = async (id, steps) => { const c = client({ ...(await connector(id)), defaultCwd: T }, () => {}); await c.start(); try { return await steps(c); } finally { c.stop(true); } };
  await use('solidcraft-own', async c => console.log('SolidCraft tools:', c.tools().map(t => t.name).join(', ')));
  // 2.206: a closed Blender is opened by itself. Without a graphics card its window cannot come up: then it is said, and nothing is left hanging.
  const box = require('../app/core/lib/toolbox').make({ root: T, log: t => console.log(t) }), t0 = Date.now(), opened = await box.ready('blender');
  console.log(`Opened by Oakbloom after ${Date.now() - t0} ms:`, JSON.stringify(opened)); assert(opened.note || /could not be opened|did not come on/.test(opened.error), 'closed Blender');
  require('child_process').spawnSync(process.platform === 'win32' ? 'taskkill' : 'pkill', process.platform === 'win32' ? ['/IM', 'blender.exe', '/F'] : ['-x', 'blender']); await wait(3000);
  const b = spawn(found.blender.place, [], { stdio: ['ignore', 'pipe', 'pipe'] }); let own = '', ended = false, said = '';
  for (const s of [b.stdout, b.stderr]) s.on('data', d => { own += d; }); b.on('exit', c => { ended = true; own += ` (ended: ${c})`; });
  try {
    await use('blender', async c => { for (let i = 0; i < 25 && !ended && !/Cube/.test(said); i++) { await wait(3000); said = JSON.stringify(await c.call('get_scene_info', {}).catch(e => e.message)); } });
    console.log('Blender:', said.slice(0, 300), '\nBlender itself:', own.slice(0, 600));
    // GitHub's Windows has no graphics card: Blender's window cannot open there (its messages name WGL, Windows' way to OpenGL).
    // Then Blender is asked in the background if the add-on is there, switched on, and starts.
    if (!/Cube/.test(said) && /WGL_|OpenGL/.test(own)) {
      const ask = 'import addon_utils\nfor m in addon_utils.modules():\n    if addon_utils.module_bl_info(m).get("name") in ("MCP for Blender", "Blender MCP"): print("ADDON", addon_utils.check(m.__name__))';
      const r = require('child_process').spawnSync(found.blender.place, ['--background', '--python-expr', ask], { encoding: 'utf8' });
      console.log('NOT TESTED HERE: Blender\'s own window, for want of a graphics card. In the background:', (r.stdout + r.stderr).slice(-800)); assert.match(r.stdout, /ADDON \(True, True\)/);
    } else assert.match(said, /Cube/);
    console.log('Disconnect with Blender open:', await api('DELETE', '/api/tools/blender'));
  } finally { b.kill(); }
  assert(!(await rows()).blender.added);
  console.log('connect real test passed');
})().catch(e => { console.error(e); console.error(log.slice(-3000)); process.exitCode = 1; }).finally(() => { core.kill(); setTimeout(() => process.exit(), 500); });
