// 2.113.1 in the real Core: the bar for selected chats (Select in the sidebar) stays inside the sidebar, with every
// word on one line, in the Windows, GNOME and plain looks, at each sidebar width, with none and with 1000 chats selected.
//   node test-setup/t113_select_bar_ui.js   (SHOTS=folder for pictures of the sidebar; APP=folder of another app to test)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const APP = path.resolve(process.env.APP || path.join(__dirname, '../app')), OUT = process.env.SHOTS, wait = ms => new Promise(r => setTimeout(r, ms));
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak1131-')), core = Number(process.env.PORT0) || 3390, data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true }));
  const env = { ...process.env, HOME: dir, OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: 'a'.repeat(64), OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}` };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kid = spawn('node', [path.join(APP, 'core/core.js')], { env, stdio: ['ignore', log, log] });
  let b;
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); up = true; } catch { /* not yet */ } }
    if (!up) throw new Error('the Core did not start: ' + fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-800));
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(data, 'oakbloom.db'));
    const titles = ['Plan a weekend trip to Gotland', 'Explain how a heat pump works', 'Rename photos by date', 'Bracket from a scan', 'Dinner for six on Friday'];
    const add = db.prepare('INSERT INTO chats (id, title) VALUES (?, ?)');
    db.exec('BEGIN'); for (let i = 0; i < 1000; i++) add.run(require('node:crypto').randomUUID(), titles[i % titles.length]); db.exec('COMMIT'); db.close();

    b = await chromium.launch();
    const looks = [['windows', WIN_UA], ['gnome', null], ['plain', WIN_UA]];
    await Promise.all(looks.map(async ([look, ua]) => { for (const scheme of ['light', 'dark']) for (const width of [1180, 700, 320]) {
      const ctx = await b.newContext({ viewport: { width, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2, ...(ua ? { userAgent: ua } : {}) });
      if (look === 'plain') await ctx.route('**/windows.css', r => r.fulfill({ contentType: 'text/css', body: '' }));
      const pg = await ctx.newPage(); pg.setDefaultTimeout(15000); const errs = []; pg.on('pageerror', e => errs.push(e.message));
      await pg.goto(`http://127.0.0.1:${core}/#k=${'a'.repeat(64)}`); await pg.locator('nav .chat').first().waitFor({ state: 'attached' });
      if (width <= 760) await pg.click('#menu');
      const fits = async what => {
        const r = await pg.evaluate(() => {
          const side = document.getElementById('side').getBoundingClientRect(), out = [];
          for (const e of document.querySelectorAll('#select-bar span[id], #select-bar button')) {
            const q = e.getBoundingClientRect(), t = document.createRange(); t.selectNodeContents(e);
            const lines = new Set([...t.getClientRects()].map(x => Math.round(x.top))).size;
            if (q.left < side.left || q.right > side.right - 4 || lines > 1 || e.scrollWidth > e.clientWidth + 1) out.push(`${e.textContent} (${Math.round(q.right - side.right)} px past the edge, ${lines} lines)`);
          }
          return { out, w: Math.round(side.width) };
        });
        check(!r.out.length, `${look} ${scheme}, sidebar ${r.w} px, ${what}${r.out.length ? ': ' + r.out.join('; ') : ''}`);
        if (OUT) await pg.locator('#side').screenshot({ path: path.join(OUT, `${look}_${scheme}_${width}_${what.replace(/\W+/g, '-')}.png`) });
      };
      await pg.locator('.chat:not(.project)').first().hover(); await pg.locator('.chat:not(.project) .more').first().click(); await pg.getByText('Select several…').click(); await pg.locator('.pick').first().uncheck(); await fits('none selected');
      check(await pg.evaluate(() => ['sel-title', 'sel-del'].every(i => getComputedStyle(document.getElementById(i)).opacity === '0.5')), `${look} ${scheme} ${width}: with none selected, Short titles and Delete look switched off`);
      await pg.click('#sel-all'); await pg.waitForFunction(() => /^1000 /.test(document.getElementById('sel-count').textContent)); await fits('all selected');
      await pg.click('#sel-del'); await fits('delete asks');
      await pg.evaluate(() => { document.getElementById('sel-count').textContent = 'Titling 1000 of 1000…'; }); await fits('titling');
      await pg.click('#sel-cancel'); check(await pg.locator('#select-bar').isHidden() && !errs.length, `${look} ${scheme} ${width}: Done closes the bar ${errs.join(' | ')}`);
      await ctx.close();
    } }));
  } finally { if (b) await b.close(); kid.kill(); fs.closeSync(log); }
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
