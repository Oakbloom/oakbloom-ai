// 2.109, the page's side of Oakbloom's own window on Windows 11 (window.ps1), in the real Core with the fake engine.
// The window itself (WPF + WebView2) only runs on Windows; here a stand-in for chrome.webview plays its part.
//   node test-setup/t109_window_ui.js   (SHOTS=folder: pictures with a see-through background, light and dark)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms));
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak109-')), core = Number(process.env.PORT0) || 3295, llama = core + 100;
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu: { name: 'Test card', vendor: 'intel', vram: 11.3 * G }, gpus: [{ name: 'Test card', vendor: 'intel', vram: 11.3 * G }], freeDisk: 900 * G, diskName: 'C' }));
  const settingsFile = path.join(dir, 'data', 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({ welcomed: true }));
  const env = { ...process.env, HOME: dir, FRESH: '1', OAK_FAKE_MODELS: setup.MODEL.id, OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'),
    OAK_PORT: String(core), OAK_TOKEN: 'a'.repeat(64), OAK_ENGINE_URL: `http://127.0.0.1:${llama}` };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const url = `http://127.0.0.1:${core}/#k=${'a'.repeat(64)}`;
  const b = await chromium.launch();
  try {
    const open = async (scheme, inWindow) => {
      const ctx = await b.newContext({ viewport: { width: 1180, height: 800 }, colorScheme: scheme, deviceScaleFactor: 2, userAgent: WIN_UA });
      const pg = await ctx.newPage(); pg.setDefaultTimeout(12000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
      if (inWindow) await pg.addInitScript(() => { const ls = []; window.__sent = []; window.chrome = window.chrome || {};
        window.chrome.webview = { postMessage: m => window.__sent.push(m), addEventListener: (t, f) => ls.push(f) }; window.__fromWindow = d => ls.forEach(f => f({ data: d })); });
      await pg.goto(url); await pg.waitForTimeout(1200); return pg;
    };
    const css = (pg, sel, prop, pseudo) => pg.evaluate(([s, p, ps]) => getComputedStyle(document.querySelector(s), ps || undefined)[p], [sel, prop, pseudo]);
    let pg = await open('light', true);
    if (await pg.$('#new')) await pg.click('#new'); await pg.fill('#input', 'Explain in detail how a heat pump works'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(5000); await pg.context().close();
    for (const scheme of ['light', 'dark']) {
      pg = await open(scheme, true);
      const S = n => OUT ? pg.screenshot({ path: path.join(OUT, `${n}_${scheme}.png`), omitBackground: true }) : null;
      check(await pg.evaluate(() => document.documentElement.classList.contains('oak-window') && !document.documentElement.classList.contains('oak-mica')), `${scheme}: in the window, solid until the window says the backdrop works`);
      check(await pg.evaluate(s => window.__sent.includes('theme:' + s), scheme), `${scheme}: the page tells the window its theme`);
      check(await css(pg, 'aside', 'backgroundColor') !== 'rgba(0, 0, 0, 0)', `${scheme}: the sidebar has its own colour without a backdrop`);
      await pg.evaluate(() => window.__fromWindow({ mica: true, backdrop: 'mica', buttons: 138, max: false })); await pg.waitForTimeout(150);
      check(await css(pg, 'aside', 'backgroundColor') === 'rgba(0, 0, 0, 0)' && await css(pg, 'html', 'backgroundColor') === 'rgba(0, 0, 0, 0)' && await css(pg, '#main', 'backgroundColor') !== 'rgba(0, 0, 0, 0)', `${scheme}: with the backdrop, the sidebar and title strip are see-through and the chat is not`);
      const brand = await pg.locator('.brand').boundingBox(), main = await pg.locator('#main').boundingBox();
      check(brand.y === 0 && brand.height === 40 && main.y === 40 && Math.round(main.height) === 760, `${scheme}: a 40px title strip, the chat below it`);
      await pg.click('nav .chat .name'); await pg.waitForTimeout(1000); await S('window_chat');
      await pg.click('#theme'); await pg.waitForTimeout(150);
      check(await pg.evaluate(() => /^theme:(light|dark)$/.test(window.__sent[window.__sent.length - 1])), `${scheme}: changing the theme is told to the window`);
      await pg.evaluate(() => { localStorage.removeItem('oak.theme'); }); await pg.reload(); await pg.waitForTimeout(1200);
      await pg.evaluate(() => window.__fromWindow({ mica: true }));
      await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab="general"]'); await pg.waitForTimeout(500);
      check(await pg.locator('#win-card').isVisible() && await pg.locator('#win-backdrop button.on').innerText() === (scheme === 'light' ? 'Mica' : 'Acrylic'), `${scheme}: Setup → General offers the window background`);
      const sbox = await pg.locator('#setup').boundingBox(); check(sbox.y === 40, `${scheme}: Setup sits below the title strip`);
      if (scheme === 'light') {
        await pg.click('#win-backdrop [data-backdrop="acrylic"]'); await pg.waitForTimeout(400);
        check(await pg.evaluate(() => window.__sent.includes('backdrop:acrylic')) && JSON.parse(fs.readFileSync(settingsFile, 'utf8')).windowBackdrop === 'acrylic', 'choosing Acrylic tells the window and is saved');
      }
      await S('window_general');
      check(pg.errs.length === 0, `${scheme}: no page errors ${pg.errs.join(' | ')}`);
      await pg.context().close();
    }
    pg = await open('light', false);   // the browser's app window: no strip, no card
    await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab="general"]'); await pg.waitForTimeout(400);
    check(await pg.evaluate(() => !document.documentElement.classList.contains('oak-window')) && await pg.locator('#win-card').isHidden() && (await pg.locator('#main').boundingBox()).y === 0, 'in the browser window nothing changes');
    await pg.context().close();
  } finally { await b.close(); kids.forEach(k => k.kill()); }
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})();
