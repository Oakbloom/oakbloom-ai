// The ⋯ button of a chat and of a project, and its menu, in the real Core: the button sits in the middle of its row with
// its dots in its own middle, it stays while its menu is open, the menu opens a little away from it (below, or above when
// there is no room below), and Delete has a line above it. In the Windows, GNOME and plain looks, light and dark.
//   node test-setup/t194_chat_menu_ui.js   (SHOTS=folder for pictures; APP=folder of another app to test)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const APP = path.resolve(process.env.APP || path.join(__dirname, '../app')), OUT = process.env.SHOTS, wait = ms => new Promise(r => setTimeout(r, ms));
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak194-')), core = Number(process.env.PORT0) || 3394, data = path.join(dir, 'data'), K = 'a'.repeat(64);
  fs.mkdirSync(data); if (OUT) fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true }));
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kid = spawn('node', [path.join(APP, 'core/core.js')], { env: { ...process.env, HOME: dir, OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}` }, stdio: ['ignore', log, log] });
  let b;
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); up = true; } catch { /* not yet */ } }
    if (!up) throw new Error('the Core did not start: ' + fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-800));
    require('../app/core/lib/store').open(data).createProject('Garden plans');
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(data, 'oakbloom.db'));
    const add = db.prepare('INSERT INTO chats (id, title) VALUES (?, ?)');
    for (let i = 0; i < 30; i++) add.run(require('node:crypto').randomUUID(), ['Plan a weekend trip to Gotland', 'Explain how a heat pump works', 'Dinner for six on Friday'][i % 3]);
    db.close();

    b = await chromium.launch();
    for (const [look, ua] of [['windows', WIN_UA], ['gnome', null], ['plain', WIN_UA]]) for (const scheme of ['light', 'dark']) {
      const ctx = await b.newContext({ viewport: { width: 1180, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2, ...(ua ? { userAgent: ua } : {}) });
      if (look === 'plain') await ctx.route('**/windows.css', r => r.fulfill({ contentType: 'text/css', body: '' }));
      const pg = await ctx.newPage(), errs = []; pg.setDefaultTimeout(15000); pg.on('pageerror', e => errs.push(e.message));
      await pg.goto(`http://127.0.0.1:${core}/#k=${K}`); await pg.locator('.chat:not(.project)').first().waitFor();
      const say = (ok, what) => check(ok, `${look} ${scheme}: ${what}`);
      const visible = row => row.locator('.more').evaluate(e => getComputedStyle(e).visibility === 'visible');
      const open = async (row, name) => {
        await row.scrollIntoViewIfNeeded(); await row.hover(); await row.locator('.more').click(); await pg.locator('.chat-menu').waitFor();
        const r = await row.evaluate(e => {
          const mid = x => { const q = x.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; }, m = e.querySelector('.more');
          const q = m.getBoundingClientRect(), u = document.querySelector('.chat-menu').getBoundingClientRect(), i = m.querySelector('svg');
          return { row: mid(m)[1] - mid(e)[1], dots: i ? Math.hypot(mid(i)[0] - mid(m)[0], mid(i)[1] - mid(m)[1]) : 99, below: u.top - q.bottom, above: q.top - u.bottom, fits: u.top >= 0 && u.bottom <= innerHeight };
        });
        say(Math.abs(r.row) <= 0.5, `${name}: the button is in the middle of the row (${r.row.toFixed(1)} px off)`);
        say(r.dots <= 0.5, `${name}: the dots are in the middle of the button`);
        if (OUT) await pg.screenshot({ path: path.join(OUT, `${look}_${scheme}_${name.replace(/\W+/g, '-')}.png`), clip: { x: 0, y: 0, width: 520, height: 760 } });
        return r;
      };
      const chats = pg.locator('.chat:not(.project)');
      let r = await open(chats.first(), 'chat');
      say(r.below >= 6 && r.below <= 10, `the menu opens a little below the button (${r.below} px)`);
      say(await pg.evaluate(() => { const k = [...document.querySelector('.chat-menu').children]; return k.at(-1).textContent === 'Delete' && k.at(-2).className === 'cm-line' && k.at(-2).offsetHeight === 1; }), 'Delete is last, with a line above it');
      await pg.locator('.cm-item').nth(3).hover();
      say(await visible(chats.first()), 'the button stays while the pointer is in its menu');
      await pg.keyboard.press('Escape');
      say(!await visible(chats.first()) && await pg.locator('.chat-menu').count() === 0, 'Escape closes the menu, and the button goes away');
      await pg.locator('#chats .group', { hasText: 'Projects' }).click();   // starts folded
      r = await open(pg.locator('.chat.project').first(), 'project');
      say(r.below >= 6 && r.below <= 10, `a project's menu opens a little below its button (${r.below} px)`);
      await pg.keyboard.press('Escape');
      await pg.evaluate(() => { const n = document.getElementById('chats'); n.scrollTop = n.scrollHeight; });
      r = await open(chats.last(), 'last chat');
      say(r.above >= 6 && r.above <= 10 && r.fits, `with no room below, the menu opens above the button (${r.above} px)`);
      say(!errs.length, 'no errors in the page' + (errs.length ? ': ' + errs[0] : ''));
      await ctx.close();
    }
  } finally { if (b) await b.close(); kid.kill(); }
  console.log(bad ? `${bad} FAILED` : 'All passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
