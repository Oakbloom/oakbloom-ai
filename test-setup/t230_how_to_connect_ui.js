// 2.217 "How to connect" (Setup → Tools & programs → Other programs), clicked through the real Core with a made-up engine: Turn on from the
// steps, address, key and room for the model as another program gets them, Copy, a model with too little room, one whose room is not known, Esc.
// Starts everything itself.  SHOTS=/tmp/shots node test-setup/t230_how_to_connect_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't230-')), OUT = process.env.SHOTS, DATA = path.join(T, 'data'), K = 'a'.repeat(64), PORT = 3230, EP = 9230, MODEL = require('../app/core/lib/setup').MODEL.id;
for (const d of [DATA, ...(OUT ? [OUT] : [])]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ welcomed: true }));
const ini = n => fs.writeFileSync(path.join(DATA, 'models.ini'), n ? `[${MODEL}]\nctx-size = ${n}\n` : '');
let told = 0;   // what the running engine says; 0: the model is not loaded
http.createServer((q, r) => { q.resume(); const p = q.url.startsWith('/props'); r.writeHead(p && !told ? 400 : 200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(p ? { n_ctx: told } : { data: [{ id: MODEL, status: { value: 'unloaded' } }] })); }).listen(EP, '127.0.0.1');
const log = fs.openSync(path.join(T, 'log'), 'w');
const core = spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(__dirname, '../app/core/core.js')], { stdio: ['ignore', log, log],
  env: { ...process.env, HOME: T, OAK_DATA: DATA, OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: MODEL } });
const end = code => { core.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'log'), 'utf8').slice(-1500)); fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), errs = [];
  const open = async (scheme, look, width = 1100) => {
    const c = await b.newContext({ viewport: { width, height: 960 }, deviceScaleFactor: 2, colorScheme: scheme, ...(look === 'windows' ? { userAgent: WIN } : {}) }); await c.grantPermissions(['clipboard-read', 'clipboard-write']);
    const pg = await c.newPage(); pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(10000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => window.openSetup || typeof openSetup === 'function'); await pg.waitForTimeout(600);
    await pg.evaluate(() => { openSetup('connectors'); showSetupTab('connectors'); }); await pg.locator('#share-how').scrollIntoViewIfNeeded(); await pg.waitForTimeout(300); return pg;
  };
  const shot = async (pg, n) => { if (OUT) await pg.screenshot({ path: path.join(OUT, `${n}.png`) }); };
  ini(0);
  const pg = await open('light', 'gnome'), d = pg.locator('.how-dialog'), text = () => d.innerText(), show = async () => { await pg.click('#share-how'); await d.waitFor(); };
  await shot(pg, '0-link-light'); await show(); assert.match(await text(), /knows the number once the model has answered/); await pg.keyboard.press('Escape');
  ini(65536); await show(); await shot(pg, '1-off-light');
  assert.match(await text(), /They show here when step 1 is on/); assert(!/oak-/.test(await text()), 'no key while it is off');
  await d.getByRole('button', { name: 'Turn on' }).click(); await d.locator('.how-on').waitFor();
  const code = n => d.locator('.share-row code').nth(n).textContent(), url = await code(1), key = await code(2);
  assert.match(key, /^oak-[0-9a-f]{48}$/); assert.strictEqual(await code(4), '65536'); assert(await pg.isChecked('#share-on'), 'the switch behind follows');
  const models = await (await fetch(`${url}/models`, { headers: { Authorization: `Bearer ${key}` } })).json();   // as the other program does with what was pasted
  assert.strictEqual(models.data[0].id, await code(3)); assert.strictEqual(models.data[0].context_length, 65536, 'the program is told the same number');
  await d.getByRole('button', { name: 'Copy Key' }).click(); assert.strictEqual(await pg.evaluate(() => navigator.clipboard.readText()), key);
  assert.strictEqual(await d.locator('.how-warn').count(), 0); await shot(pg, '2-on-light');
  await pg.keyboard.press('Escape'); assert.strictEqual(await d.count(), 0); assert.strictEqual(await pg.evaluate(() => document.activeElement.id), 'share-how'); assert(await pg.isVisible('#share-how'), 'Esc closes the steps, not Setup');
  told = 32768; await show(); assert.match(await d.locator('.how-warn').innerText(), /at least 64,000 tokens.*32,768/); assert.strictEqual(await code(4), '32768', 'the running engine is believed before its settings'); await shot(pg, '3-small-light'); await pg.keyboard.press('Escape');
  told = 0;
  for (const [scheme, look, width] of [['dark', 'gnome'], ['dark', 'windows'], ['light', 'windows'], ['dark', 'gnome', 420]]) {
    ini(65536); const p = await open(scheme, look, width); await shot(p, `4-link-${look}-${scheme}-${width || 'wide'}`); await p.click('#share-how'); await p.locator('.how-dialog').waitFor();
    assert(await p.evaluate(() => { const e = document.querySelector('.how-dialog'); return e.scrollWidth <= e.clientWidth; }), 'nothing stands outside'); await shot(p, `5-steps-${look}-${scheme}-${width || 'wide'}`); await p.context().close();
  }
  assert.deepStrictEqual(errs, []); await b.close(); console.log('t230 how to connect: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
