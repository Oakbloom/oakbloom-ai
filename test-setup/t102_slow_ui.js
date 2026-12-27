// 2.102.1 in the real Core: a guidance tool that does not answer (a program waiting for its window) gives a quiet
// line under "Works", not a red error.
const { chromium } = require('playwright');
const path = require('node:path');
const OUT = process.env.SHOTS || '/tmp/t102/shots';
const PROG = path.join(__dirname, 'fake_cwd_mcp.js');
(async () => {
  const b = await chromium.launch(); let bad = 0;
  const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await pg.waitForTimeout(1200);
    await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(600);
    const name = `Waits ${scheme}`, row = pg.locator('.conn-row', { hasText: name });
    if ((await pg.locator('#conn-add-box').getAttribute('open')) === null) await pg.click('#conn-add-box summary');
    await pg.fill('#conn-name', name); await pg.fill('#conn-cmd', 'node'); await pg.fill('#conn-args', `"${PROG}" silent`);
    await pg.click('#conn-save'); await pg.waitForTimeout(900);
    await row.locator('button', { hasText: /^Test/ }).click(); await pg.waitForTimeout(300);
    await row.locator('.conn-result:not([hidden])').waitFor({ timeout: 30000 });
    const t = (await row.locator('.conn-result').innerText()).replace(/\s+/g, ' ').trim();
    check(/Works/.test(t) && /did not answer yet/.test(t) && !/could not be read/.test(t), `${scheme}: a quiet line, no error: ${t}`);
    check((await row.locator('.conn-result .bad-text').count()) === 0, `${scheme}: nothing in red`);
    await row.scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${OUT}/guide_slow_${scheme}.png` });
    check(!errs.length, `${scheme}: page errors: ${errs.length ? errs : 'none'}`);
    await ctx.close();
  }
  await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
