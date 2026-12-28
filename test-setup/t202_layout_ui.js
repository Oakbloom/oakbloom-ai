// 2.202 the new layout, with real clicks and keys, in the Linux and the Windows look: Setup's sections stand in the side list
// (each shows something, Back to chat returns, up and down move), the theme can be chosen there, a new chat has the message
// box in the middle and a chat with messages has it at the bottom, New chat / Search / Projects are rows, several chats are
// picked from a chat's menu, and a small window has it all in the drawer.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t202_layout_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't202ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'); for (const d of [OUT, HOME, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3202, EP = 9202, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  for (const [look, scheme, userAgent] of [['linux', 'light'], ['windows', 'dark', WIN]]) {
    const pg = await (await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme, ...(userAgent ? { userAgent } : {}) })).newPage(), errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    const box = q => pg.locator(q).last().boundingBox(), shot = n => pg.screenshot({ path: `${OUT}/${n}-${look}.png` }), seen = q => pg.locator(q).isVisible(), focus = () => pg.evaluate(() => document.activeElement.id || document.activeElement.dataset.tab);
    const ready = () => pg.waitForFunction(() => document.getElementById('stop').hidden), say = async t => { await pg.fill('#input', t); await pg.keyboard.press('Enter'); await pg.locator('.msg.ai').first().waitFor(); await ready(); };
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    // a new chat: the box in the middle, the examples under it; then at the bottom
    const mid = async () => { const m = await box('.box'), e = await box('.examples .ex'); return m.y > 200 && m.y + m.height < 560 && e.y > m.y + m.height; };
    assert(await mid(), 'the box is in the middle of a new chat'); assert(!await seen('#hint')); await shot('start');
    await pg.click('.examples .ex >> nth=1'); assert(/heat pump/.test(await pg.inputValue('#input')), 'an example goes into the box'); await pg.fill('#input', '');
    await pg.evaluate(() => flashHint('A note')); assert(await seen('#hint'), 'a note shows under the box'); await pg.evaluate(() => clearHint());
    await say('hello there'); let m = await box('.box'); assert(m.y + m.height > 700 && !await seen('.examples') && await seen('#hint'), 'the box is at the bottom of a chat'); await shot('chat');
    await pg.click('#new'); assert(await mid(), 'and in the middle again'); await say('what is the capital of France?');
    // 2.203: a page that is only in the answer runs there and can be saved as a file with the page's own title
    await pg.evaluate(() => { const d = document.createElement('div'); d.id = 'made'; d.innerHTML = '<div class="code"><div class="code-bar"><span>html</span><button class="copy">Copy</button></div><pre></pre></div>'; d.querySelector('pre').textContent = '<!DOCTYPE html>\n<html><head><title>Countdown: 2027 / Oak</title></head><body><script>document.write("Days left: " + 7)</script></body></html>'; document.querySelector('.msg.ai').append(d); showBlockPreviews(d); });
    await pg.frameLocator('#made iframe').getByText('Days left: 7').waitFor(); const [got] = await Promise.all([pg.waitForEvent('download'), pg.click('#made .pv-btn:text-is("Save")')]);
    assert.strictEqual(got.suggestedFilename(), 'Countdown 2027 Oak.html'); assert(fs.readFileSync(await got.path(), 'utf8').startsWith('<!DOCTYPE html>\n<html>')); await shot('page'); await pg.evaluate(() => document.getElementById('made').remove());
    // projects: + makes one, the row opens and folds them
    if (look === 'linux') { await pg.click('#projects'); assert(await seen('#proj-dialog'), 'without projects the row makes the first one'); await pg.fill('#pd-name', 'Shed'); await pg.click('#pd-save'); await pg.locator('.chat.project').waitFor(); }
    else { await pg.click('#projects'); await pg.locator('.chat.project').waitFor(); }
    assert.strictEqual(await pg.getAttribute('#projects', 'aria-expanded'), 'true'); assert.strictEqual(await pg.innerText('#projects-n'), '1'); await pg.click('#projects'); await pg.waitForFunction(() => !document.querySelector('.chat.project'));
    // search: Ctrl+K, a hit, Esc
    await pg.keyboard.press('Control+k'); assert.strictEqual(await focus(), 'search'); await pg.keyboard.type('France'); await pg.waitForFunction(() => document.querySelector('.snippet, .nohits')); assert(await pg.locator('#chats .chat').count()); assert(!await seen('.search-row kbd'));
    await shot('search'); await pg.keyboard.press('Escape'); assert.strictEqual(await focus(), 'input'); assert(await seen('.search-row kbd'));
    // several chats, from a chat's menu
    await pg.locator('.group').first().waitFor(); await pg.locator('#chats .chat').first().hover(); await pg.locator('#chats .chat .more').first().click(); await pg.getByText('Select several…').click(); assert.strictEqual(await pg.innerText('#sel-count'), '1 selected'); await shot('select'); await pg.click('#sel-cancel'); assert(!await seen('#select-bar'));
    // Setup: opens on General, each section shows something, the list says which one
    await pg.click('#open-setup'); assert.strictEqual(await pg.innerText('#setup-title'), 'General'); assert(!await seen('#chats') && !await seen('#open-setup')); await shot('general');
    for (const t of await pg.locator('#setup-tabs [data-tab]').all()) { const name = await t.innerText(); await t.click(); await pg.waitForTimeout(250); assert.strictEqual(await pg.innerText('#setup-title'), name); assert.strictEqual(await t.getAttribute('aria-selected'), 'true'); assert(await pg.locator('.set:visible').count() > 0, `${name} is empty`); }
    await pg.keyboard.press('ArrowDown'); assert.strictEqual(await focus(), 'general', 'down from the last goes to the first'); await pg.keyboard.press('End'); assert.strictEqual(await pg.innerText('#setup-title'), 'About & updates'); await pg.keyboard.press('ArrowUp'); assert.strictEqual(await focus(), 'connectors');
    // the theme and the switch
    await pg.click('#setup-tabs [data-tab=general]'); const other = scheme === 'light' ? 'dark' : 'light'; await pg.click(`#theme-pick [data-theme=${other}]`); assert.strictEqual(await pg.evaluate(() => document.documentElement.dataset.theme + localStorage.getItem('oak.theme')), other + other); assert.strictEqual(await pg.innerText('#theme-pick .on'), other === 'dark' ? 'Dark' : 'Light'); await shot(`general-${other}`); await pg.click('#theme-pick [data-theme=system]');
    await pg.click('label:has(#keep-running)'); await pg.waitForTimeout(300); assert.strictEqual(JSON.parse(fs.readFileSync(path.join(T, 'data', 'settings.json'))).keepRunning, true); await pg.click('label:has(#keep-running)');
    await pg.click('#close-setup'); assert(await seen('#chats') && !await seen('#setup')); assert.strictEqual(await focus(), 'input');
    await pg.keyboard.press('Control+/'); assert(await pg.locator('#keys-card').isVisible()); await pg.keyboard.press('Control+,'); assert(!await seen('#setup')); await pg.keyboard.press('Control+,'); assert(await seen('#setup')); await pg.keyboard.press('Control+k'); assert(!await seen('#setup')); assert.strictEqual(await focus(), 'search');
    // 2.203: what stands beside the chat (a 3D view, a page, the browser) does not lie over Setup, and is there again after it
    for (const [mode, width] of [['part', 1180], ['view', 1180], ['browser', 1180], ['part', 420], ['browser', 420]]) {
      await pg.setViewportSize({ width, height: 760 }); await pg.evaluate(m => { openPanel({ html: '<p>Beside</p>' }, 'Beside'); document.getElementById('panel').dataset.mode = m; openSetup('general'); }, mode); await pg.waitForTimeout(200);
      const under = await pg.evaluate(() => [...document.querySelectorAll('#setup .set:not(.tab-hidden) :is(button, select, .switch)')].filter(e => e.checkVisibility()).filter(e => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !at || !at.closest('#setup'); }).length);
      assert.strictEqual(under, 0, `${mode} at ${width}: ${under} of Setup's controls are covered`); if (mode === 'part') await shot('setup-beside-' + width);
      await pg.keyboard.press('Escape'); await pg.evaluate(() => closeSetup()); assert(await seen('#panel') && await pg.evaluate(() => document.elementFromPoint(innerWidth - 60, 300).closest('#panel') !== null), `${mode} at ${width} is there again after Setup`); await pg.evaluate(() => closePanel());
    }
    // a small window: all in the drawer
    await pg.setViewportSize({ width: 480, height: 700 }); await pg.click('#menu'); assert(await seen('#new')); await shot('small-drawer'); await pg.click('#new'); assert(!await seen('#side') && await mid()); await shot('small-start');
    await pg.keyboard.press('Control+k'); assert(await seen('#search'), 'Ctrl+K opens the drawer'); await pg.click('#open-setup'); assert(await seen('#setup-tabs')); await pg.click('#setup-tabs [data-tab=models]'); assert(!await seen('#side')); assert.strictEqual(await pg.innerText('#setup-title'), 'Model'); await pg.waitForTimeout(400); await shot('small-setup');
    await pg.click('#setup-menu'); await shot('small-setup-drawer'); await pg.click('#setup-tabs [data-tab=general]'); await shot('small-general'); assert.strictEqual((await box('#setup')).x, 0, 'Setup fills a small window'); assert.strictEqual(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.querySelector('.setup-body').scrollWidth > innerWidth), false);
    await pg.click('#setup-menu'); await pg.click('#close-setup'); assert(!await seen('#setup') && !await seen('#side'));
    assert.deepStrictEqual(errs, []); await pg.context().close();
  }
  await b.close(); console.log('the new layout: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
