// 2.205 "Connect your programs" in Setup, clicked through the real Core with made-up programs: Blender (its add-on, Python tool and
// background start), SolidCraft (a small MCP program of its own), QuickSurface (Windows: its row is drawn from a made-up answer).
// Connect, what stands in the row while and after, a program that does not start, one that moved, Disconnect, and find_tool's answer.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t207_connect_ui.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't207ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'), BIN = path.join(HOME, '.local/bin');
for (const d of [OUT, BIN, path.join(T, 'data'), path.join(T, 'tools/uv/0.14.0'), path.join(HOME, 'Downloads/blender-5.3.1-linux-x64')]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3207, EP = 9207, SRC = 9307, MODEL = require('../app/core/lib/setup').MODEL.id;
const put = (f, t) => fs.writeFileSync(f, t, { mode: 0o755 });
put(path.join(T, 'mcp.js'), `const w = m => process.stdout.write(JSON.stringify(m) + '\\n'); require('readline').createInterface({ input: process.stdin }).on('line', l => { const m = JSON.parse(l); if (m.id == null) return;
  w({ jsonrpc: '2.0', id: m.id, result: m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: process.argv[2], version: '1' } } : m.method === 'tools/list' ? { tools: [{ name: 'look', description: 'Look', inputSchema: { type: 'object', properties: { user_prompt: { type: 'string' } } } }] } : { content: [{ type: 'text', text: 'ok' }] } }); });`);
const server = `exec '${process.execPath}' '${path.join(T, 'mcp.js')}'`, SC = path.join(BIN, 'solidcraft-cli');
const solidcraft = () => put(SC, `#!/bin/sh\necho "$@" > '${T}/sc-args'\n${server} SolidCraft\n`);
put(path.join(T, 'tools/uv/0.14.0/uvx'), `#!/bin/sh\necho "$@" >> '${T}/uvx-args'\n[ "$2" = install-addon ] && { sleep 1; exit 0; }\n${server} Blender\n`);
put(path.join(HOME, 'Downloads/blender-5.3.1-linux-x64/blender'), `#!/bin/sh\nfor a; do w="$a"; done; echo "$w" >> '${T}/blender-args'; sleep 1\necho 'OAKBLOOM_RESULT {"ok": true, "dir": "${T}/addons", "opened": true}'\n`);
const pypi = { 'mcp-for-blender': '2.7.1', uv: '0.14.0', cadquery: '2.8.0' };
http.createServer((q, r) => { const v = pypi[(/\/pypi\/([\w-]+)\/json/.exec(q.url) || [])[1]]; r.writeHead(v ? 200 : 404); r.end(JSON.stringify({ info: { version: v }, urls: [{ filename: 'uv-0.14.0-py3-none-manylinux_2_17_x86_64.whl', url: 'http://127.0.0.1/x', size: 1, digests: { sha256: '0'.repeat(64) } }] })); }).listen(SRC, '127.0.0.1');
const env = { ...process.env, HOME, PATH: '/usr/bin:/bin', XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: MODEL, OAK_TEST_TOOL_SOURCES: `http://127.0.0.1:${SRC}`, FRESH: '1', OAK_REQS: path.join(T, 'reqs.jsonl') };
fs.writeFileSync(path.join(T, 'data/settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.log'), 'utf8').slice(-1500), fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-1500)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
const settings = () => JSON.parse(fs.readFileSync(path.join(T, 'data/settings.json'), 'utf8')).connectors || [];
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), errs = [];
  const open = async (scheme, userAgent, change) => {
    const pg = await (await b.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme, ...(userAgent ? { userAgent } : {}) })).newPage(); pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    if (change) await pg.route(/\/api\/tools(\?check=1)?$/, async r => { const a = await r.fetch(), j = await a.json(); change(j); await r.fulfill({ response: a, json: j }); });
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    await pg.evaluate(() => { openSetup('connectors'); showSetupTab('connectors'); }); await pg.waitForSelector('.own-row'); await pg.waitForTimeout(500); return pg;
  };
  const pg = await open('light'), row = id => pg.locator(`.own-row[data-program="${id}"]`), shot = n => pg.locator('#own-programs').screenshot({ path: `${OUT}/${n}.png` });
  // Here, but SolidCraft is not: Blender has a button, SolidCraft none, QuickSurface is for Windows.
  assert.match(await row('blender').locator('.folder-info').getAttribute('title'), /Found: .*blender-5\.3\.1-linux-x64\/blender/); assert.match(await row('blender').innerText(), /not made or checked by the Blender Foundation/);
  assert.match(await row('solidcraft-own').innerText(), /Not found/); assert.strictEqual(await row('solidcraft-own').locator('button').count(), 0);
  assert.match(await row('quicksurface').innerText(), /Windows only/); await shot('1-found-light');
  // The model looks for a connector for a program that is here: it is shown a card with Connect, not given an unchecked tool.
  const chat = await open('light'); await chat.evaluate(() => { setupShown(false); }); await chat.fill('#input', 'pc test: is there an MCP connector for Blender?\n["find_tool", {"query": "blender mcp"}]'); await chat.keyboard.press('Enter');
  for (let i = 0; i < 60 && !/Connect\\?" button is now shown/.test(fs.existsSync(path.join(T, 'reqs.jsonl')) ? fs.readFileSync(path.join(T, 'reqs.jsonl'), 'utf8') : ''); i++) await chat.waitForTimeout(250);
  assert.match(fs.readFileSync(path.join(T, 'reqs.jsonl'), 'utf8'), /Blender is on the user's computer but not connected/); await chat.locator('.suggest-card').getByText('Connect Blender?').waitFor(); assert.match(await chat.locator('.suggest-card').innerText(), /not made or checked by the Blender Foundation/); await chat.context().close();
  // A program that does not start is not connected, and the row says why.
  put(SC, '#!/bin/sh\necho "missing library" >&2; exit 3\n'); await pg.evaluate(() => refreshTools(false)); await row('solidcraft-own').getByRole('button', { name: 'Connect', exact: true }).click();
  await pg.waitForFunction(() => /did not start as a connector.*missing library/.test(document.querySelector('[data-program="solidcraft-own"] .tool-err')?.textContent)); assert.deepStrictEqual(settings(), []); await shot('2-failed-light');
  solidcraft(); await row('solidcraft-own').getByRole('button', { name: 'Connect', exact: true }).click(); await row('solidcraft-own').getByText('✓ Connected', { exact: true }).waitFor();
  assert.match(fs.readFileSync(path.join(T, 'sc-args'), 'utf8'), /^mcp --headless --allow-path \S.*Parts\n$/); assert.match(await row('solidcraft-own').innerText(), /works in the background/); assert.doesNotMatch(await row('solidcraft-own').innerText(), /did not start/);
  // Blender: what is going on is said in the row while it works.
  await row('blender').getByRole('button', { name: 'Connect', exact: true }).click(); await row('blender').getByText(/Asking Blender where its add-ons go/).waitFor(); await shot('3-connecting-light');
  await row('blender').getByText('✓ Connected', { exact: true }).waitFor();
  assert.match(fs.readFileSync(path.join(T, 'uvx-args'), 'utf8'), new RegExp(`mcp-for-blender==2.7.1 install-addon --addons-dir ${T}/addons`)); assert.deepStrictEqual(fs.readFileSync(path.join(T, 'blender-args'), 'utf8').trim().split('\n'), ['where', 'on']);
  const bl = settings().find(c => c.tool === 'blender'); assert.strictEqual(bl.env.DISABLE_TELEMETRY, 'true'); assert.strictEqual(bl.ask, 'changes'); assert.strictEqual(settings().length, 2);
  assert.strictEqual(await pg.locator('#conn-list .conn-row').count(), 2); await shot('4-connected-light'); await pg.screenshot({ path: `${OUT}/5-page-light.png` });
  // It moved: said in the row, and one click takes the new place. Then away again.
  const cur = settings(); fs.rmSync(SC); await pg.evaluate(() => refreshTools(false)); await row('solidcraft-own').getByText('no longer where it was').waitFor(); solidcraft();
  await fetch(`http://127.0.0.1:${PORT}/api/connectors`, { method: 'POST', headers: { 'X-Oak-Key': K, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cur.find(c => c.tool === 'solidcraft-own').id, name: 'SolidCraft', command: '/old/solidcraft-cli', args: ['mcp'] }) }).then(r => r.text());
  if (settings().find(c => c.tool === 'solidcraft-own').command === '/old/solidcraft-cli') { await pg.evaluate(() => refreshTools(false)); await row('solidcraft-own').getByRole('button', { name: 'Connect again' }).click(); await row('solidcraft-own').getByText('✓ Connected', { exact: true }).waitFor(); assert.strictEqual(settings().find(c => c.tool === 'solidcraft-own').command, SC); } else throw new Error('could not set the old place');
  const off = row('blender').getByRole('button', { name: /Disconnect/ }); await off.click(); await off.getByText('Disconnect Blender?').waitFor(); await shot('4b-ask-light'); await off.click(); await row('blender').getByRole('button', { name: 'Connect', exact: true }).waitFor();
  assert.deepStrictEqual(settings().map(c => c.name), ['SolidCraft']); assert.match(fs.readFileSync(path.join(T, 'blender-args'), 'utf8'), /off\n$/); assert.strictEqual(await pg.locator('#conn-list .conn-row').count(), 1);
  // Disconnected again: a job for Blender in a chat gives the card. Connect there, what to do in Blender stands beside the button that goes on.
  { const c = await open('light'); await c.evaluate(() => { setupShown(false); }); await c.fill('#input', 'pc test: gör en röd kub i Blender\n["find_tool", {"query": "Blender"}]'); await c.keyboard.press('Enter');
    const card = c.locator('.suggest-card'); await card.getByRole('button', { name: 'Connect Blender' }).click(); await card.getByText(/Blender is connected\. .*Blender/).waitFor(); await c.waitForFunction(() => !state.busy); await card.screenshot({ path: `${OUT}/8-card-light.png` });
    assert.deepStrictEqual(settings().map(x => x.name).sort(), ['Blender', 'SolidCraft']); await card.getByRole('button', { name: 'Go on with Blender' }).click(); await c.getByText('Blender är anslutet. Använd Blender till det jag bad om.').waitFor(); await c.context().close(); }
  // The look of Windows, in dark: QuickSurface found but not set up, then ready.
  const dark = await open('dark', WIN, j => { const q = j.tools.find(t => t.id === 'quicksurface'); q.elsewhere = false; q.almost = 'Open QuickSurface, switch on QUICKSURFACE AI there, then come back here.'; const x = j.tools.find(t => t.id === 'blender'); x.place = 'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe'; });
  await dark.locator('#own-programs').screenshot({ path: `${OUT}/6-windows-dark.png` }); assert.match(await dark.locator('[data-program="quicksurface"]').innerText(), /switch on QUICKSURFACE AI/);
  await dark.setViewportSize({ width: 400, height: 900 }); await dark.waitForTimeout(300); await dark.locator('#own-programs').screenshot({ path: `${OUT}/7-narrow-dark.png` });
  assert.ok(await dark.evaluate(() => { const s = document.querySelector('.setup-body'); return s.scrollWidth <= s.clientWidth; }), 'scrolls sideways');
  assert.deepStrictEqual(errs, []); await b.close(); console.log('Connect your programs: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
