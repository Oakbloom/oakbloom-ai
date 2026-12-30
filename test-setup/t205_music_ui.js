// Making music in the real Core and page with fake engines: Setup's card, a song in a chat, a failure and Stop.
//   node test-setup/t205_music_ui.js   (SHOTS=folder)
const { chromium } = require('playwright'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup'), M = require('../app/core/lib/music');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), T = 'a'.repeat(64);
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak205-')), core = Number(process.env.PORT0) || 3425, llama = core + 100, root = path.join(dir, 'root'), models = path.join(root, 'music/models');
  for (const d of [path.join(dir, 'data'), models, path.join(dir, 'Dokument'), path.join(dir, '.config')]) fs.mkdirSync(d, { recursive: true });
  const gpu = { name: 'Test card', vendor: 'intel', vram: 11.9 * G }; fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
  fs.writeFileSync(path.join(dir, 'data/settings.json'), JSON.stringify({ welcomed: true })); fs.writeFileSync(path.join(dir, '.config/user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="$HOME/Dokument"\n');
  const ace = path.join(dir, 'ace.json'), steer = o => fs.writeFileSync(ace, JSON.stringify(o)); steer({ delay: 250 });
  const env = { ...process.env, HOME: dir, OAK_ROOT: root, FRESH: '1', OAK_FAKE_MODELS: setup.MODEL.id, OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${llama}`,
    FAKE_ACE: ace, OAK_MUSIC_ENGINE: JSON.stringify([process.execPath, path.join(__dirname, 'fake_ace.js')]) };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const b = await chromium.launch(), errs = [];
  try {
    const start = async (scheme = 'light', width = 1100) => { const pg = await (await b.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.setDefaultTimeout(20000); pg.on('pageerror', e => errs.push(e.message)); await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(700); return pg; };
    const shot = async (pg, name) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, `${name}.png`) }); } };
    const card = async pg => { await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=pictures]'); await wait(400); const c = pg.locator('#music-models').locator('xpath=..'); await c.scrollIntoViewIfNeeded(); return c; };
    const ask = async (pg, text) => { await pg.fill('#input', text); await pg.keyboard.press('Enter'); };
    for (const scheme of ['light', 'dark']) { const pg = await start(scheme), c = await card(pg); check(await c.getByRole('button', { name: 'Download' }).count() === 2 && /Community License/.test(await c.innerText()) && await c.getByRole('link', { name: 'Read the licence' }).isVisible(), `Setup offers both, with the terms (${scheme})`, await c.innerText()); await shot(pg, `offer-${scheme}`); await pg.context().close(); }
    { const pg = await start(), c = await card(pg), D = c.getByRole('button', { name: 'Download' }); await pg.route('**/api/music/install', r => r.abort()); await D.first().click(); await c.getByText(/^Not finished/).waitFor();
      await wait(4300); check(await D.count() === 2 && await D.first().isEnabled(), 'Download is there again after a stopped download', await c.innerText()); await pg.context().close(); }
    // 2.205: the page names music, its parts stand in order with a title each, a card is named after its model, the scrolled text fades,
    // and with the model's files here only its program is left: the button says so.
    for (const scheme of ['light', 'dark']) {
      const pg = await start(scheme); for (const u of ['music', 'pictures']) await pg.route(`**/api/${u}`, async r => { const a = await r.fetch(), j = await a.json(); for (const m of j.models) if (['ace', 'wan'].includes(m.id)) Object.assign(m, { installed: false, filesHere: true, toDownload: 17729662 }); await r.fulfill({ response: a, json: j }); });
      const c = await card(pg), heads = await pg.locator('.set[data-tab=pictures] > h3:visible').allInnerTexts(), names = await pg.locator('.set[data-tab=pictures] .m-name:visible').evaluateAll(l => l.map(e => e.firstChild.textContent));
      check(await pg.innerText('#setup-title') === 'Pictures, video & music' && await pg.locator('#setup-tabs [data-tab=pictures]').evaluate(e => e.scrollWidth <= e.clientWidth), 'the page names music'); check(heads.join() === 'Pictures,Video,Music', 'its parts in order', heads.join()); check(new Set(names).size === 6 && names.includes('ACE-Step 1.5'), 'each card has its own name', names.join());
      const ace = c.locator('.m-card', { hasText: 'ACE-Step' }); check(await ace.getByRole('button', { name: 'Finish setup' }).isVisible() && /Almost ready\s+17 MB left to download/.test(await ace.innerText()) && await c.getByRole('button', { name: 'Download' }).count() === 1, 'with its files here: Finish setup', await ace.innerText());
      check(await pg.locator('#setup .setup-body').evaluate(e => e.scrollTop > 4 && getComputedStyle(e).maskImage !== 'none'), 'scrolled text fades'); await shot(pg, `finish-${scheme}`);
      await pg.locator('#setup .setup-body').evaluate(e => { e.scrollTop = 0; }); await wait(100); check(await pg.locator('#setup .setup-body').evaluate(e => getComputedStyle(e).maskImage === 'none'), 'at the top nothing fades'); await shot(pg, `page-${scheme}`); await pg.context().close();
    }
    const pg = await start();
    await ask(pg, 'Please make me a song about summer'); await pg.getByText('NO make_music').waitFor(); check(true, 'not offered to the model before the download');
    const put = i => { for (const f of Object.values(M.MODELS[i].files)) { fs.writeFileSync(path.join(models, f.name), ''); fs.truncateSync(path.join(models, f.name), f.bytes); } }; put(0);
    await pg.click('#new'); await ask(pg, 'Please make me a song about summer'); await pg.getByText(/Planning the song|Making the sound/).first().waitFor(); await wait(600); await shot(pg, 'making-light');
    await pg.waitForSelector('.picture.sound audio'); await pg.getByText('MUSIC-OK').waitFor(); await wait(300); await shot(pg, 'song-light');
    const len = await pg.evaluate(async () => { const a = document.querySelector('.picture audio'); if (!a.duration) await new Promise(r => { a.onloadedmetadata = r; }); return a.duration; }); check(len > 44 && len < 46, 'the player has the whole song', len);
    const at = path.join(dir, 'Dokument/Oakbloom/Sound'); check(fs.readdirSync(at).join() === 'Summer by the lake.mp3', 'saved under its name', fs.readdirSync(at).join());
    put(1); const c = await card(pg); check(/Speed\s+\d+ (s|min)/.test(await c.locator('.m-card', { hasText: 'ACE-Step' }).innerText()) && await c.locator('.m-card', { hasText: 'ACE-Step' }).locator('.m-bar[title=\"Measured on this computer\"]').count() === 1, 'Setup says how long it takes', await c.innerText()); await shot(pg, 'installed-light');
    await c.getByRole('button', { name: 'Use', exact: true }).click(); await wait(500); check(/In use/.test(await c.locator('.m-card', { hasText: 'MiniMax Music 3' }).innerText()) && await c.getByRole('button', { name: 'Use', exact: true }).count() === 1, 'the other model can be chosen'); await shot(pg, 'chosen-light'); await pg.click('#close-setup');
    await pg.click('#new'); await ask(pg, 'Please make me a song about winter'); await pg.waitForSelector('.picture.sound audio'); await pg.getByText('MUSIC-OK').waitFor();
    check(fs.readdirSync(at).some(f => /\.wav$/.test(f)), 'a song with the second model', fs.readdirSync(at).join());
    const dark = await start('dark'); await dark.locator('nav .chat').first().click(); await dark.waitForSelector('.picture.sound audio'); await wait(300); await shot(dark, 'song-dark'); check(true, 'there again in a new window'); await card(dark); await shot(dark, 'installed-dark');
    await pg.click('#new'); steer({ fail: 9 }); await ask(pg, 'make a song again'); await pg.getByText('It did not work.').waitFor(); check(await pg.locator('.pic-wait').count() === 0, 'no empty card after a failure');
    steer({ delay: 1500 }); await ask(pg, 'make a song, I stop it'); await pg.waitForSelector('.pic-wait'); await wait(500); await pg.click('#stop'); await wait(900); check(await pg.locator('.pic-wait').count() === 0, 'nor after Stop');
    check(!errs.length, 'no errors in the page', errs.join(' | '));
  } catch (e) { check(false, 'ran to the end', e.message); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); if (OUT) for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: path.join(OUT, 'failed.png') }).catch(() => {}); }
  finally { await b.close(); for (const k of kids) k.kill(); await wait(300); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} FAILED` : '\nT205 MUSIC UI PASSED'); process.exit(bad ? 1 : 0);
})();
