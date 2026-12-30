// 2.213 the form for a picture, a video or a song beside the chat, and "How to use it" in Setup, in both looks and three widths.
//   node test-setup/t228_guides_ui.js   (SHOTS=folder for the pictures)
'use strict';
const { chromium } = require('playwright'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oak228-'))), HOME = path.join(T, 'home'), DOCS = path.join(HOME, 'Documents'), OUT = process.env.SHOTS, CORE = 3228, EP = 9928, K = 'a'.repeat(64), G = 1024 ** 3;
for (const d of [path.join(DOCS, 'Oakbloom/Workspace'), path.join(T, 'data'), ...(OUT ? [OUT] : [])]) fs.mkdirSync(d, { recursive: true });
const gpu = { name: 'Test card', vendor: 'intel', vram: 11.3 * G }; fs.writeFileSync(path.join(T, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
fs.writeFileSync(path.join(T, 'data/settings.json'), JSON.stringify({ welcomed: true, workspaceKind: 'light' }));
const P = require('../app/core/lib/lightws').PYODIDE, pd = path.join(T, 'light/pyodide', P.version); fs.mkdirSync(pd, { recursive: true }); for (const f of P.files) fs.writeFileSync(path.join(pd, f), '{"packages":{}}');
const env = { ...process.env, HOME, XDG_DATA_HOME: path.join(HOME, 'share'), OAK_PODMAN: '/nonexistent', OAK_DOCS: DOCS, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: CORE, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: require('../app/core/lib/setup').MODEL.id, FRESH: '1', OAK_TEST_HARDWARE: path.join(T, 'hw.json'), OAK_REQS: path.join(T, 'reqs.jsonl') };
const log = fs.openSync(path.join(T, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] };
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], io), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(__dirname, '../app/core/core.js')], io)];
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
const UA = { windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0' };
(async () => {
  for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${CORE}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 200)); }
  const b = await chromium.launch(), errs = [];
  const run = async (look, scheme, size) => {
    const me = `${look}, ${scheme}, ${size.width}`, pg = await (await b.newContext({ viewport: size, colorScheme: scheme, ...(UA[look] ? { userAgent: UA[look] } : {}) })).newPage(); pg.setDefaultTimeout(12000); pg.on('pageerror', e => errs.push(e.message));
    let here = ['zimage', 'klein', 'ltx', 'ace'], used = ['ltx', 'ace'], n = 0;
    const fake = async r => { const j = await (await r.fetch()).json(); for (const m of j.models) { m.installed = here.includes(m.id); m.inUse = used.includes(m.id); } await r.fulfill({ json: j }); };
    await pg.route('**/api/pictures', fake); await pg.route('**/api/music', fake);
    await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value);
    const small = size.width < 1000, open = async () => { await pg.click('#tools'); await pg.click('#guide-item'); await pg.waitForSelector('.gd-foot'); }, shut = () => pg.keyboard.press('Escape'), note = () => pg.textContent('.gd-note'), go = '.gd-foot .btn-main', msg = () => pg.inputValue('#input');
    const snap = async name => { await pg.waitForTimeout(250); if (OUT) await pg.screenshot({ path: path.join(OUT, `${++n}-${name}_${look}_${scheme}_${size.width}.png`) });
      const wide = await pg.evaluate(() => { const p = document.getElementById('panel').hidden ? document.querySelector('.dialog-back:not([hidden]) .dialog') : document.getElementById('panel'); return p ? [...p.querySelectorAll('*')].filter(e => e.getClientRects().length && !e.closest('select') && e.getBoundingClientRect().right > p.getBoundingClientRect().right + 1).map(e => e.id || e.className).slice(0, 4) : []; }); check(!wide.length, `${me}: ${name} stays inside ${wide}`); };
    const tab = k => pg.click(`#gd-tab-${k}`);

    await pg.fill('#input', 'half a question'); await open(); await snap('picture'); check(/^Takes about/.test(await note()), `${me}: says how long it takes: ${await note()}`);
    await pg.click(go); check(/^Make a picture, landscape\./.test(await msg()) && (await pg.locator('#panel').isHidden()) === small, `${me}: the message is written, and the chat is in view`);
    await pg.focus('#input'); await pg.keyboard.press('Control+z'); check(await msg() === 'half a question', `${me}: Ctrl+Z brings back what stood there`); if (small) await open();
    await pg.click('.gd-row .link-btn >> nth=0'); check(await pg.locator(go).isDisabled() && /Say what is/.test(await note()), `${me}: an empty form says what is missing`);
    await pg.click('.gd-row .link-btn >> nth=0'); check(/fisherman/.test(await pg.inputValue('#gd-what')), `${me}: Undo`);
    await pg.click('.gd-more summary'); await pg.fill('#gd-words', 'OPEN'); await pg.press('#gd-words', 'Tab'); await pg.waitForSelector('#gd-spot'); await snap('picture-more');
    await pg.click('#gd-model-klein'); check(await pg.evaluate(() => document.activeElement.id === 'gd-model-klein'), `${me}: the choice keeps the keyboard`); await pg.locator('.gd-chips .lib-kind').first().click(); check(/Add your picture/.test(await note()), `${me}: a change needs a picture`); await pg.setInputFiles('#file', path.join(__dirname, '../app/core/ui/icon.png')); await pg.waitForFunction(() => /^Takes about/.test(document.querySelector('.gd-note').textContent)); check(true, `${me}: and says no more about it when it is there`); await pg.evaluate(() => { pending = []; drawAttachments(); }); await snap('change');
    await tab('video'); check(/LTX/.test(await pg.textContent('.gd-by')), `${me}: made for the model in use`); await pg.click('#gd-seconds-15'); check(/seconds 0 to 5/.test(await note()) && await pg.locator('.gd-body textarea').count() === 4, `${me}: 15 seconds have three scenes`); await snap('video');
    await tab('music'); const mood = pg.locator('.gd-f', { has: pg.locator('#gd-mood') }); await mood.locator('.lib-kind', { hasText: 'sad' }).click(); check(await pg.inputValue('#gd-mood') === 'warm, happy, sad', `${me}: a word is added`);
    await mood.locator('.lib-kind', { hasText: 'happy' }).click(); check(await pg.inputValue('#gd-mood') === 'warm, sad', `${me}: and taken away`); await snap('music');
    await pg.click(go); check(/Lyrics in Swedish \(sv\)\. Use them word for word:\n\[Verse\]\nSolen/.test(await msg()) && /warm, sad mood/.test(await msg()), `${me}: the song's message`); if (!small) await shut();
    here = ['klein']; used = []; await open(); await tab('photo'); await pg.click('#gd-model-zimage'); check(/klein/.test(await pg.textContent('.gd-by')) && await pg.textContent(go) === 'Put in the message box', `${me}: klein draws when it is alone`);
    await tab('video'); check(/not downloaded/.test(await note()), `${me}: says when the model is missing`); await pg.click(go); await pg.waitForSelector('.gd-how'); check(await pg.locator('#setup').isVisible() && await pg.locator('#video-card').isVisible(), `${me}: and leads to Setup`);
    check(await pg.locator('.gd-how').count() === 6, `${me}: every model has its guide`); await pg.evaluate(() => { if (!document.getElementById('panel').hidden) closePanel(); });
    const wan = pg.locator('.m-card', { hasText: 'Wan 2.2' }).locator('.gd-how'); await wan.click(); check(/empty boat/.test(await pg.textContent('.gd-tips')) && !/LTX/.test(await pg.textContent('.gd-tips')), `${me}: Wan's own tips`); await snap('how');
    await shut(); check(await pg.locator('.gd-tips').count() === 0 && await pg.locator('#setup').isVisible() && await wan.evaluate(e => e === document.activeElement), `${me}: Esc closes only the guide`);
    // On paper: only the guide, white, named after the model, and gone afterwards.
    await pg.evaluate(() => { window.print = () => { window.printed = document.title; }; }); await wan.click(); await pg.locator('.dialog .btn-quiet:visible', { hasText: 'Print' }).click(); await pg.waitForFunction(() => window.printed);
    await pg.emulateMedia({ media: 'print' }); const seen = await pg.evaluate(() => [window.printed, [...document.body.children].filter(e => e.getClientRects().length).map(e => e.id).join()]); check(seen[0] === 'How to use Wan 2.2 14B' && seen[1] === 'paper', `${me}: prints ${seen}`);
    if (OUT) await pg.pdf({ path: path.join(OUT, `guide_${look}_${scheme}_${size.width}.pdf`), format: 'A4', printBackground: true }); await pg.emulateMedia({ media: null }); await pg.evaluate(() => dispatchEvent(new Event('afterprint'))); check(await pg.locator('#paper').count() === 0 && await pg.title() === 'Oakbloom AI', `${me}: the window is itself again`);
    await pg.locator('.dialog .btn-main:visible').click(); await pg.waitForSelector('.gd-foot'); check(await pg.locator('#setup').isHidden() && await pg.getAttribute('#gd-tab-video', 'aria-pressed') === 'true', `${me}: from the guide to its form`); await shut(); check(await pg.locator('#panel').isHidden(), `${me}: Esc closes the form`);
    await pg.context().close();
  };
  await Promise.all([run('gnome', 'light', { width: 1280, height: 860 }), run('windows', 'dark', { width: 1100, height: 700 }), run('gnome', 'dark', { width: 700, height: 700 }), run('windows', 'light', { width: 400, height: 700 })]);
  check(!errs.length, `no errors in the window ${errs.join(' | ')}`); await b.close();
})().catch(e => { console.error(e); bad++; }).finally(() => { kids.forEach(k => k.kill('SIGKILL')); if (bad) console.log(fs.readFileSync(path.join(T, 'log'), 'utf8').slice(-1500)); fs.rmSync(T, { recursive: true, force: true }); console.log(bad ? `${bad} FAILED` : 't228 guides ui passed'); process.exit(bad ? 1 : 0); });
