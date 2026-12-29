// 2.198 in the window, with the messages of the chat that showed the faults: "make a box in SolidCraft" gives the CadQuery card, its button adds
// the real CadQuery (from PyPI, about 1.3 GB in a temporary folder) and goes on by itself; "can you help me install solidcraft?" turns on "This computer";
// a registry name in suggest_tool's `id` gives its card instead of a red line.
// Starts everything itself. Linux, needs the internet.  SHOTS=/tmp/shots node test-setup/t198_offers_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't198ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..');
const HOME = path.join(T, 'home'), BIN = path.join(T, 'bin'); for (const d of [OUT, HOME, BIN, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
for (const n of ['dnf', 'rpm', 'flatpak', 'xdg-open']) fs.writeFileSync(path.join(BIN, n), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
const K = 'a'.repeat(64), PORT = 3198, EP = 9998, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, [path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000), fs.readFileSync(path.join(T, 'core.log'), 'utf8').slice(-2500)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const BOX = 'make a box in SolidCraft, 10x10x50mm with two holes that intesrsect in the middle from x and y, the holes should be 3mm in diameter.', HELP = 'can you help me install solidcraft?';
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), errs = [];
  const open = async scheme => { const pg = await (await b.newContext({ viewport: { width: 1000, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(20000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 }); return pg; };
  const idle = pg => pg.waitForFunction(() => document.getElementById('stop').hidden), send = async (pg, t) => { await pg.fill('#input', t); await pg.keyboard.press('Enter'); };
  const shot = async (pg, n) => { await pg.waitForTimeout(400); await pg.screenshot({ path: `${OUT}/${n}.png` }); };
  // dark first: the card, declined; the program named again gives no second card
  let pg = await open('dark'), card = pg.locator('.suggest-card');
  await send(pg, BOX); await card.first().waitFor(); await idle(pg); await shot(pg, 'cad-dark');
  await card.first().getByText('Go on without it').click(); await pg.waitForTimeout(500); await idle(pg); assert(/Going on without it/.test(await card.first().innerText())); assert.strictEqual(await pg.locator('.msg.user').count(), 2);
  await send(pg, 'Now make a lid in SolidCraft'); await pg.waitForTimeout(800); await idle(pg); assert.strictEqual(await card.count(), 1, 'offered once');
  // help me install it
  await send(pg, HELP); await card.nth(1).waitFor(); await idle(pg); let t = await card.nth(1).innerText(); assert(/Install SolidCraft on this computer\?/.test(t) && !/sudo/.test(t), t); await shot(pg, 'install-dark');
  await card.nth(1).getByText('Turn on This computer').click(); await pg.waitForTimeout(800); await idle(pg);
  assert(await pg.locator('#pc').isChecked()); assert(/Going on in "This computer"/.test(await card.nth(1).innerText())); assert(/Install SolidCraft on this computer\. First look up/.test(await pg.locator('.msg.user').last().innerText())); await shot(pg, 'install-after-dark');

  pg = await open('light'); card = pg.locator('.suggest-card'); await send(pg, HELP); await card.first().waitFor(); await idle(pg); await shot(pg, 'install-light');
  pg = await open('light'); card = pg.locator('.suggest-card'); await send(pg, 'pc test: go\n["suggest_tool", {"id": "io.github.artcraft-mcp/artcraft-solidcraft", "reason": "It works in SolidCraft."}]'); await card.first().waitFor(); await idle(pg); t = await card.first().innerText(); assert(/unchecked/i.test(t) && /artcraft/i.test(t), t); await shot(pg, 'registry-light');
  // 2.201: the model looks for CadQuery itself, or forgets the id: it hears how to offer it
  pg = await open('light'); await send(pg, 'pc test: go\n["find_tool", {"query": "cadquery"}]\n["suggest_tool", {"reason": "It makes STEP files."}]'); await pg.waitForTimeout(800); await idle(pg);
  const got = await pg.evaluate(async k => { const g = p => fetch(p, { headers: { 'X-Oak-Key': k } }).then(r => r.json()); return JSON.stringify(await g('/api/chats/' + (await g('/api/chats'))[0].id)); }, K);
  assert(/built into Oakbloom but not added yet/.test(got) && /The ids: ..cadquery/.test(got), got.slice(-1500));
  // the button adds CadQuery and goes on by itself
  pg = await open('light'); card = pg.locator('.suggest-card'); await send(pg, BOX); await card.first().waitFor(); await idle(pg); t = await pg.locator('#log').innerText(); assert(/I did not find SolidCraft on this computer/.test(t) && /1\.3 GB/.test(t), t); await shot(pg, 'cad-light');
  await pg.fill('#input', 'half a thought'); await card.first().getByText('Add CadQuery and go on').click(); await pg.waitForTimeout(1500); await shot(pg, 'cad-adding-light');
  await pg.waitForFunction(() => document.querySelectorAll('.msg.user').length === 2, null, { timeout: 280000 }); await idle(pg);
  assert(/CadQuery is added\. Use CadQuery for what I asked\./.test(await pg.locator('.msg.user').last().innerText())); assert(/Going on with it/.test(await card.first().innerText())); assert.strictEqual(await pg.inputValue('#input'), 'half a thought'); await shot(pg, 'cad-after-light');
  assert(/CadQuery: 4 tools/.test(fs.readFileSync(path.join(T, 'core.log'), 'utf8')), 'the model has CadQuery\'s tools');
  // 2.202: the question before a CAD step says in plain words what is made; beside an open 3D view the step's line can still be read
  await pg.click('#new'); await pg.fill('#input', 'pc test: use CadQuery\n' + JSON.stringify(['cadquery__batch', { commands: [{ command: 'file.new', params: {} }, { command: 'sketch.create', params: { name: 'base', plane: 'XY' } }, { command: 'sketch.rectangle.center', params: { sketch: 'base', center: [0, 0], corner: [20, 15] } }, { command: 'solid.extrude', params: { sketch: 'base', distance: 5, operation: 'new' } }, { command: 'solid.hole', params: { position: [0, 0, 0], diameter: 4 } }, { command: 'file.export_stl', params: { path: 'plate with a hole.stl' } }] }])); await pg.keyboard.press('Enter');
  const ask = pg.locator('.approve-card:not(.suggest-card)'); await ask.waitFor(); assert.deepStrictEqual(await ask.locator('li').allInnerTexts(), ['Start a new, empty part', 'Make a block of 40 × 30 × 5 mm', 'Drill a hole, 4 mm across, all the way through', 'Save the part as plate with a hole.stl']); await shot(pg, 'ask-light');
  await ask.getByText('Allow', { exact: true }).click(); await pg.locator('.step.done .open-part, .step.done .open-ws').first().waitFor(); await idle(pg); await shot(pg, 'step-light'); t = await pg.locator('.step .lbl').last().innerText(); assert.strictEqual(t, 'CadQuery: make a block of 40 × 30 × 5 mm, and 3 more');
  await pg.setViewportSize({ width: 1211, height: 760 }); await pg.getByText('View in 3D').first().click(); await pg.waitForTimeout(1500); await shot(pg, 'step-3d-light');
  const line = await pg.locator('.step summary').last().evaluate(e => ({ name: e.querySelector('.lbl').getBoundingClientRect().width, buttons: [...e.querySelectorAll('button')].map(b => b.getBoundingClientRect().height), over: e.scrollWidth > e.clientWidth + 1 }));
  assert(line.name > 100 && line.buttons.every(h => h < 40) && !line.over, JSON.stringify(line));
  assert.deepStrictEqual(errs, []);
  await b.close(); console.log('the offers in the window: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
