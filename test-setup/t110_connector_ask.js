// 2.110: a connector's question in the chat still works now that it shares its waiting with the browser pane:
// Allow, allow for this chat, Don't allow, Stop.   node t110_connector_ask.js   (starts its own Core and made-up engine)
'use strict';
const { chromium } = require('playwright'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const model = require('../app/core/lib/setup').MODEL.id, port = Number(process.env.PORT0) || 3299, llama = port + 100, sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more || ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak110c-')), key = 'a'.repeat(64);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true, connectors: [{ id: 'c1', name: 'Fakecad', command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')], enabled: true, ask: 'always' }] }));
  const env = { ...process.env, HOME: dir, FRESH: '1', OAK_FAKE_MODELS: model, OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(port), OAK_TOKEN: key, OAK_ENGINE_URL: `http://127.0.0.1:${llama}` };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  const b = await chromium.launch();
  try {
    for (let i = 0; i < 80; i++) { await sleep(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${port}/`); break; } catch { /* not yet */ } }
    const pg = await b.newPage(); pg.setDefaultTimeout(12000);
    await pg.goto(`http://127.0.0.1:${port}/#k=${key}`); await sleep(1200);
    const ask = async t => { await pg.fill('#input', t); await pg.keyboard.press('Enter'); };
    const said = re => pg.waitForFunction(s => new RegExp(s).test(document.querySelector('#log').innerText), re, { timeout: 12000 }).then(() => true, () => false);
    const cards = () => pg.locator('.approve-card').count(), press = t => pg.locator('.approve-card button', { hasText: t }).click();
    await ask('Use Fakecad. cad test: make a 40x20x5 box');
    await pg.waitForSelector('.approve-card'); check(true, 'the question shows');
    await sleep(2500); check(await cards() === 1, 'and waits');
    await press(/^Allow$/); await sleep(1000); check(await cards() === 1, 'the next action asks again');
    await press('for this chat'); check(await said('CAD-DONE'), 'allowed: the work is done');
    await ask('Use Fakecad. cad test again');
    check(await pg.waitForFunction(() => (document.querySelector('#log').innerText.match(/CAD-DONE/g) || []).length >= 2, null, { timeout: 12000 }).then(() => true, () => false) && await cards() === 0, 'allowed for the chat: no question');
    await pg.click('#new'); await ask('Use Fakecad. cad test, deny it'); await pg.waitForSelector('.approve-card'); await press("Don't allow");
    check(await said('CAD-DENIED'), 'not allowed: the model is told');
    await pg.click('#new'); await ask('Use Fakecad. cad test, then stop'); await pg.waitForSelector('.approve-card'); await pg.click('#stop'); await sleep(1200);
    check(await cards() === 0, 'Stop takes the question away');
    await pg.click('#new'); await ask('Hello there'); await sleep(3000);
    check(/\w/.test(await pg.locator('.msg.ai').last().innerText()), 'and the next chat gets the engine');
  } catch (e) { check(false, e.message.split('\n')[0]); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); }
  finally { await b.close(); kids.forEach(k => k.kill()); }
  console.log(bad ? `${bad} FAILED` : 'T110 CONNECTOR QUESTION TEST PASSED'); process.exit(bad ? 1 : 0);
})();
