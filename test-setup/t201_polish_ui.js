// 2.201 the even details of the window, measured, in the Linux and the Windows look: no empty row under a question, the header
// keeps its height, the Tools menu stands above the message box, Esc goes back to it, a stopped answer is no error, code in
// colours that copies as it was, no emoji among the pictures, a note does not follow into another chat, small windows.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t201_polish_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't201ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'); for (const d of [OUT, HOME, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3200, EP = 9200, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000), fs.readFileSync(path.join(T, 'core.log'), 'utf8').slice(-1500)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
const DOC = 'Text\n\n```python\ndef f(x):\n    return "a" + x  # one\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |';
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  for (const [look, scheme, userAgent] of [['linux', 'light'], ['windows', 'dark', WIN]]) {
    const pg = await (await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme, ...(userAgent ? { userAgent } : {}) })).newPage(), errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    const box = q => pg.locator(q).last().boundingBox(), shot = n => pg.screenshot({ path: `${OUT}/${n}-${look}.png` });
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    // the Tools menu, above the box and not over it
    await pg.click('#tools'); const menu = await box('#tools-menu'), ask = await box('.box'); assert(menu.y + menu.height <= ask.y, 'the menu lies over the message box'); await shot('tools');
    await pg.keyboard.press('Escape'); assert.strictEqual(await pg.evaluate(() => document.activeElement.id), 'input', 'Esc goes back to the message box');
    // a message that waits, a stop, and what is said about it
    const high = (await box('#main > header')).height;
    await pg.fill('#input', 'slow answer please'); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => /word3/.test(document.getElementById('log').innerText));
    await pg.fill('#input', 'and one more'); await pg.keyboard.press('Enter'); await pg.locator('#queued:not([hidden])').waitFor(); await pg.click('#stop'); await pg.waitForFunction(() => document.getElementById('stop').hidden);
    const stopped = pg.locator('.msg.ai .error').last(); assert.strictEqual(await stopped.innerText(), 'Stopped.');
    assert.strictEqual(await stopped.evaluate(e => getComputedStyle(e).color), await pg.locator('#hint').evaluate(e => { const s = document.createElement('i'); s.className = 'quiet'; e.after(s); const c = getComputedStyle(s).color; s.remove(); return c; }), 'your own stop is not in red');
    assert(await pg.locator('.msg.ai .act-label', { hasText: 'Continue' }).count(), 'Continue is there'); assert(/not sent/.test(await pg.locator('#hint').innerText()));
    const q = await box('.msg.user .body'), a = await box('.msg.ai'); assert(a.y - (q.y + q.height) < 40, `an empty row under the question: ${a.y - q.y - q.height}`); await shot('stopped');
    await pg.click('#new'); assert(/Runs on this computer/.test(await pg.locator('#hint').textContent()), 'the note stays in its own chat');
    // code, steps and files
    await pg.fill('#input', 'make word report about heat pumps'); await pg.keyboard.press('Enter'); await pg.locator('.doc-card').waitFor(); await pg.waitForFunction(() => document.getElementById('stop').hidden); await pg.locator('#files-btn').waitFor();
    assert.strictEqual((await box('#main > header')).height, high, 'the header changes its height with a button in it');
    assert(!/\p{Extended_Pictographic}/u.test(await pg.locator('#log').innerText()), 'an emoji among the pictures'); assert(await pg.locator('.step .ico svg').count());
    const code = await pg.evaluate(src => { const d = document.createElement('div'); d.innerHTML = Markdown.render(src); document.querySelector('.msg.ai .md').replaceChildren(d); const c = d.querySelector('pre code'); return { text: c.textContent, colours: new Set([...c.querySelectorAll('span')].map(s => getComputedStyle(s).color)).size }; }, DOC);
    assert.strictEqual(code.text, 'def f(x):\n    return "a" + x  # one'); assert(code.colours >= 3, 'code has its colours'); await shot('code');
    // 2.216: a reminder is a card with Open, called what it is
    await pg.fill('#input', 'make reminder for the dentist'); await pg.keyboard.press('Enter'); const cal = pg.locator('.doc-card', { has: pg.locator('.calendar') }); await cal.waitFor(); await pg.waitForFunction(() => document.getElementById('stop').hidden);
    assert.match(await cal.innerText(), /call-the-dentist(-\d+)?\.ics\s+Calendar file, 1 event\s+Open\s+Show in folder/); assert.match(await cal.locator('.doc-open').getAttribute('title'), /in your calendar$/); await shot('reminder');
    // the flower is green in both looks
    const [r, g, bl] = (await pg.locator('.brand .leaf').evaluate(e => getComputedStyle(e).color)).match(/\d+/g).map(Number); assert(g > r && g > bl, 'the flower is green');
    // a small window: one line under the box, Setup's sections in the drawer, nothing wider than the window
    await pg.setViewportSize({ width: 480, height: 760 }); await pg.waitForTimeout(200); assert((await box('#hint')).height < 24, 'the line under the box breaks'); await shot('small');
    await pg.evaluate(() => openSetup('models')); await pg.waitForTimeout(300); assert(await pg.locator('#setup-tabs').isHidden(), 'Setup\'s sections are in the drawer'); await shot('small-setup');
    assert.strictEqual(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepStrictEqual(errs, []); await pg.context().close();
  }
  await b.close(); console.log('the even details: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
