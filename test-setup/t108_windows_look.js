// 2.108 in the real Core with the fake engine: on Windows the page loads windows.css and takes Windows' accent colour
// from the Core (/api/look); on Linux it does not. Also the registry text is read right.
//   node test-setup/t108_windows_look.js   (SHOTS=folder for screenshots in light and dark)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const platform = require('../app/core/lib/platform');
const setup = require('../app/core/lib/setup');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms));
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };

(async () => {
  // The registry's answer: 8 colours of 4 bytes; the 5th (Dark1) is for light, the 2nd (Light2) for dark.
  const reg = '\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent\r\n    AccentPalette    REG_BINARY    99EBFF004CC2FF000091F8000078D4000067C000003E9200001A6800F7630C00\r\n\r\n';
  const pal = platform.parseAccentPalette(reg);
  check(pal && pal.light === '#0067c0' && pal.dark === '#4cc2ff', 'Windows\' default blue is read from the registry text');
  check(platform.parseAccentPalette('ERROR: The system was unable to find the specified registry key or value.') === null, 'no palette: no colour');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak108-')), core = Number(process.env.PORT0) || 3290, llama = core + 100;
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu: { name: 'Test card', vendor: 'intel', vram: 11.3 * G }, gpus: [{ name: 'Test card', vendor: 'intel', vram: 11.3 * G }], freeDisk: 900 * G, diskName: 'C' }));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
  const env = { ...process.env, HOME: dir, FRESH: '1', OAK_FAKE_MODELS: setup.MODEL.id, OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'),
    OAK_PORT: String(core), OAK_TOKEN: 'a'.repeat(64), OAK_ENGINE_URL: `http://127.0.0.1:${llama}`, OAK_TEST_ACCENT: process.env.ACCENT || '#8e562e,#f7b189' };   // an orange-brown, to tell it from the default blue
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const url = `http://127.0.0.1:${core}/#k=${'a'.repeat(64)}`;
  const b = await chromium.launch();
  try {
    const open = async (scheme, ua) => {
      const ctx = await b.newContext({ viewport: { width: 1180, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2, ...(ua ? { userAgent: ua } : {}) });
      const pg = await ctx.newPage(); pg.setDefaultTimeout(12000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
      await pg.goto(url); await pg.waitForTimeout(1200); return pg;
    };
    const css = (pg, sel, prop, pseudo) => pg.evaluate(([s, p, ps]) => getComputedStyle(document.querySelector(s), ps || undefined)[p], [sel, prop, pseudo]);
    let pg = await open('light', WIN_UA);
    for (const q of ['Plan a weekend trip to Gotland', 'Explain in detail how a heat pump works']) { if (await pg.$('.new')) await pg.click('.new'); await pg.fill('#input', q); await pg.keyboard.press('Enter'); await pg.waitForTimeout(5000); }
    await pg.close();
    for (const scheme of ['light', 'dark']) {
      pg = await open(scheme, WIN_UA);
      const S = n => OUT ? pg.screenshot({ path: path.join(OUT, `${n}_${scheme}.png`) }) : null;
      const want = scheme === 'light' ? 'rgb(142, 86, 46)' : 'rgb(247, 177, 137)';
      check(await pg.evaluate(() => document.documentElement.classList.contains('os-windows') && [...document.styleSheets].some(s => /windows\.css$/.test(s.href || '')) && ![...document.styleSheets].some(s => /gnome\.css$/.test(s.href || ''))), `${scheme}: Windows gets windows.css and not gnome.css`);
      check(await css(pg, '#send', 'backgroundColor') === want, `${scheme}: the send button has Windows' accent colour`);
      check(await css(pg, '#send', 'color') === (scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)'), `${scheme}: the text on the accent is the one that reads (white on dark, black on light)`);
      check(await css(pg, '.new', 'borderRadius') === '4px' && await css(pg, '.box', 'borderRadius') === '8px', `${scheme}: 4px controls, 8px message box`);
      await pg.click('nav .chat .name'); await pg.waitForTimeout(1200);
      check(await css(pg, '.chat.active', 'backgroundColor') !== await css(pg, 'aside', 'backgroundColor') && await css(pg, '.chat.active', 'backgroundColor', '::before') === want, `${scheme}: the selected chat has a fill and an accent bar`);
      check(/^rgb\((47, 107, 79|124, 196, 160)\)$/.test(await css(pg, '.brand .leaf', 'color')), `${scheme}: the flower stays Oakbloom green`);
      await S('chat');
      await pg.click('.tools-btn'); await pg.waitForTimeout(300);
      check(await css(pg, '.tool-item input[type=checkbox]', 'width') === '40px' && await css(pg, '.tool-item input[type=checkbox]:checked', 'backgroundColor') === want, `${scheme}: Tools has switches in the accent colour`);
      await S('tools'); await pg.keyboard.press('Escape'); await pg.mouse.click(700, 200);
      await pg.click('#open-setup'); await pg.waitForTimeout(1000);
      check(await css(pg, '.setup-tabs button[aria-selected="true"]', 'backgroundColor', '::after') === want, `${scheme}: the chosen Setup tab has an accent line under it`);
      await S('setup');
      await pg.click('#setup-tabs [data-tab="models"]'); await pg.locator('.m-card').first().waitFor(); await pg.waitForTimeout(500); await S('model');
      check(pg.errs.length === 0, `${scheme}: no page errors ${pg.errs.join(' | ')}`);
      await pg.context().close();
    }
    // Linux keeps the GNOME look.
    pg = await open('light');
    check(await pg.evaluate(() => !document.documentElement.classList.contains('os-windows') && ![...document.styleSheets].some(s => /windows\.css$/.test(s.href || ''))), 'Linux: no windows.css');
    await pg.context().close();
  } finally { await b.close(); kids.forEach(k => k.kill()); }
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})();
