// 2.218: what somebody new sees when the Nvidia card's driver is missing: the reason and the steps in the welcome guide (light, dark, small window),
// "Check again" before and after the driver is there, the steps folded in Setup, and a guide that goes on after the window was closed.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t248_first_install_ui.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't248ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'), DATA = path.join(T, 'data'); for (const d of [OUT, HOME, DATA]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3248, EP = 9248, G = 1024 ** 3, hw = path.join(T, 'hw.json'), nvidia = require('../app/core/lib/nvidia');
const NAME = 'GB203M / GN22-X11 [GeForce RTX 5090 Max-Q / Mobile]';
const machine = (vram, seen) => { const gpu = { name: vram ? 'NVIDIA GeForce RTX 5090 Laptop GPU' : NAME, vendor: 'nvidia', vram }; fs.writeFileSync(hw, JSON.stringify({ ram: 62 * G, cpu: 'Test', gpu, gpus: [gpu], freeDisk: 400 * G, ...(seen ? { waits: nvidia.advice({ name: NAME, fedora: true, ...seen }) } : {}) })); };
machine(0, { secure: true });
const env = { ...process.env, HOME, XDG_DATA_HOME: '', OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: DATA, OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: 'none', FRESH: '1', OAK_TEST_HARDWARE: hw };
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, [path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), errs = [];
  async function open(width, scheme, change) {
    const pg = await (await b.newContext({ viewport: { width, height: 800 }, colorScheme: scheme })).newPage(); pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    if (change) await pg.route(/\/api\/setup(\?again)?$/, async r => { const a = await r.fetch(), j = await a.json(); change(j); await r.fulfill({ response: a, json: j }); });
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.locator('#welcome').waitFor({ state: 'visible' }); return pg;
  }
  for (const [width, scheme] of [[1100, 'light'], [1100, 'dark'], [420, 'dark']]) {
    const pg = await open(width, scheme), card = pg.locator('#wl-card');
    assert.match(await card.innerText(), /Oakbloom can’t use the GeForce RTX 5090[^]*basic driver[^]*Enroll MOK/); assert.equal(await card.locator('.cmd').count(), 3);
    assert.equal(await pg.innerText('#wl-go'), 'Go on without the card'); assert.doesNotMatch(await pg.innerText('#wl-plan'), /\?\)|0000:/);
    const wide = await pg.evaluate(() => [...document.querySelectorAll('#welcome *')].filter(e => e.checkVisibility() && !e.closest('svg, code') && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.id || e.className)); assert.deepEqual(wide, [], `stands outside at ${width}`);
    assert.equal(await pg.evaluate(() => document.getElementById('welcome').scrollTop), 0);
    await pg.screenshot({ path: `${OUT}/guide-${width}-${scheme}.png` }); await pg.context().close();
  }
  // The same in the terminal, in its words.
  fs.writeFileSync(path.join(T, 'core.key'), K);
  const term = await new Promise(ok => { const p = spawn(process.execPath, [path.join(REPO, 'app/core/terminal.js'), 'setup', '--yes'], { env: { ...env, HTTP_PROXY: '', HTTPS_PROXY: '' } }); let t = ''; for (const o of [p.stdout, p.stderr]) o.on('data', d => { t += d; if (/5\. Type oakbloom setup again/.test(t)) p.kill(); }); p.on('close', () => ok(t)); setTimeout(() => p.kill(), 15000).unref(); });
  assert.match(term, /This computer: GeForce RTX 5090[^]*can’t use the GeForce RTX 5090[^]*akmod-nvidia[^]*mokutil --import[^]*5\. Type oakbloom setup again/); assert.doesNotMatch(term, /Open Terminal|Check again|come back here/);
  let pg = await open(1100, 'light');
  const check = pg.locator('#wl-card button', { hasText: /Check again|No change/ });
  await pg.waitForTimeout(2100); await check.click(); await pg.locator('#wl-card button', { hasText: 'No change yet' }).waitFor();
  machine(0, { built: true, secure: true }); await pg.locator('#wl-card button', { hasText: 'Check again' }).waitFor(); await check.click(); await pg.locator('#wl-card', { hasText: 'Secure Boot does not accept it yet' }).waitFor();
  await pg.screenshot({ path: `${OUT}/guide-key.png` });
  // Setup: the same steps, folded.
  await pg.evaluate(() => { document.getElementById('welcome').hidden = true; openSetup('models'); }); await pg.locator('#gpu-help').waitFor({ state: 'visible' });
  assert.equal(await pg.locator('#gpu-help .cmd').first().isVisible(), false); await pg.locator('#gpu-help summary').click(); assert.equal(await pg.locator('#gpu-help .cmd').first().isVisible(), true);
  await pg.screenshot({ path: `${OUT}/setup.png` });
  machine(24463 * 1048576); await pg.waitForTimeout(2100); await pg.locator('#gpu-help button', { hasText: 'Check again' }).click(); await pg.locator('#gpu-help').waitFor({ state: 'hidden' }); await pg.context().close();
  // The driver is there: the big model, the plain button. Then a download that waits half way.
  pg = await open(1100, 'light'); assert.equal(await pg.locator('#wl-card').isVisible(), false); assert.equal(await pg.innerText('#wl-go'), 'Get started'); assert.match(await pg.innerText('#wl-plan'), /Qwen 4, sees images/); await pg.context().close();
  pg = await open(1100, 'light', j => { for (const m of [j.model, ...(j.alts || [])]) if (m) m.kept = 12 * G; });
  assert.equal(await pg.innerText('#wl-go'), 'Continue'); assert.match(await pg.innerText('#wl-foot'), /Goes on where it stopped: 12 GB is already here/); await pg.context().close();
  pg = await open(1100, 'light', j => { j.hardware.freeDisk = 5 * G; });
  assert.equal(await pg.locator('#wl-go').isDisabled(), true); assert.match(await pg.innerText('#wl-foot'), /Not enough room on the disk: Oakbloom needs about \d+ GB, and 5\.0 GB is free/);
  await pg.screenshot({ path: `${OUT}/guide-full.png` });
  await b.close(); assert.deepEqual(errs, []); console.log('first install in the window: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
