// 2.101.1 in the real Core: Setup > Connectors > Add a connector with "Start in". A program that reads its files
// from the folder it is started in (fake_cwd_mcp.js) fails without it and works with it; a missing folder is refused.
const { chromium } = require('playwright');
const path = require('node:path');
const OUT = process.env.SHOTS || '/tmp/t1011/shots', HOME = process.env.KB_HOME || '/tmp/t1011/prog home';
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
    const add = async (name, cwd) => {
      if (!(await pg.locator('#conn-add-box').getAttribute('open') !== null)) await pg.click('#conn-add-box summary');
      await pg.fill('#conn-name', name); await pg.fill('#conn-cmd', 'node'); await pg.fill('#conn-args', `"${PROG}"`); await pg.fill('#conn-cwd', cwd);
      await pg.click('#conn-save'); await pg.waitForTimeout(900);
    };
    const test = async name => {
      const row = pg.locator('.conn-row', { hasText: name });
      await row.locator('button', { hasText: /^Test/ }).click();
      await row.locator('.conn-result:not([hidden])').waitFor({ timeout: 15000 });
      return (await row.locator('.conn-result').innerText()).trim();
    };
    await add(`Plain ${scheme}`, '');
    let t = await test(`Plain ${scheme}`); check(/notes missing/.test(t), `${scheme}: without Start in the program does not find its files: ${t}`);
    await add(`Gone ${scheme}`, '/tmp/t1011/not there');
    t = (await pg.locator('#conn-note').innerText()).trim(); check(/does not exist/.test(t), `${scheme}: a missing folder is refused: ${t}`);
    await pg.screenshot({ path: `${OUT}/cwd_form_${scheme}.png` });
    await add(`Homed ${scheme}`, HOME);
    t = await test(`Homed ${scheme}`); check(/notes found/.test(t), `${scheme}: with Start in it finds them: ${t}`);
    const line = await pg.locator('.conn-row', { hasText: `Homed ${scheme}` }).locator('.folder-path').innerText();
    check(line.includes('starts in ' + HOME), `${scheme}: the row shows the folder: ${line}`);
    await pg.locator('.conn-row', { hasText: `Homed ${scheme}` }).scrollIntoViewIfNeeded();
    await pg.screenshot({ path: `${OUT}/cwd_rows_${scheme}.png` });
    check(!errs.length, `${scheme}: page errors: ${errs.length ? errs : 'none'}`);
    await ctx.close();
  }
  await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
