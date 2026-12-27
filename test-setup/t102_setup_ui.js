// 2.102 in the real Core: Setup > Connectors. Test reads the program's own guidance and says when that fails
// (fake_cwd_mcp.js finds its files only from its own folder); Edit changes the connector in place; Test is then clean.
const { chromium } = require('playwright');
const path = require('node:path');
const OUT = process.env.SHOTS || '/tmp/t102/shots', HOME = process.env.KB_HOME || '/tmp/t102/prog home';
const PROG = path.join(__dirname, 'fake_cwd_mcp.js');
(async () => {
  const b = await chromium.launch(); let bad = 0;
  const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const pg = await ctx.newPage(); const errs = []; if (process.env.DBG) pg.on('response', async r => { if (/connectors/.test(r.url()) && r.request().method() === 'POST') console.log('   >', r.url().slice(21), r.status(), (await r.text().catch(() => '')).slice(0, 200)); }); pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await pg.waitForTimeout(1200);
    await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(600);
    const name = `Notes ${scheme}`, row = pg.locator('.conn-row', { hasText: name });
    const test = async () => { await row.locator('button', { hasText: /^Test/ }).click(); await pg.waitForTimeout(300); await row.locator('.conn-result:not([hidden])').waitFor({ timeout: 20000 }); return (await row.locator('.conn-result').innerText()).replace(/\s+/g, ' ').trim(); };
    if ((await pg.locator('#conn-add-box').getAttribute('open')) === null) await pg.click('#conn-add-box summary');
    await pg.fill('#conn-name', name); await pg.fill('#conn-cmd', 'node'); await pg.fill('#conn-args', `"${PROG}"`);
    await pg.click('#conn-save'); await pg.waitForTimeout(900);
    let t = await test();
    check(/Works/.test(t) && /guidance could not be read \(get_server_instructions: Unable to open notes file\.\)/.test(t), `${scheme}: Test says the guidance cannot be read: ${t}`);
    await row.scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${OUT}/guide_bad_${scheme}.png` });
    await row.locator('button', { hasText: /^Edit$/ }).click(); await pg.waitForTimeout(300);
    check((await pg.inputValue('#conn-name')) === name && (await pg.inputValue('#conn-args')).includes('fake_cwd_mcp.js'), `${scheme}: Edit fills the form`);
    check((await pg.locator('#conn-add-box summary').innerText()).trim() === `Change ${name}` && (await pg.locator('#conn-save').innerText()).trim() === 'Save', `${scheme}: the form says Change and Save`);
    await pg.fill('#conn-cwd', HOME);
    await pg.locator('#conn-save').scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${OUT}/edit_${scheme}.png` });
    await pg.click('#conn-save'); await pg.waitForTimeout(900);
    check((await pg.locator('.conn-row', { hasText: name }).count()) === 1, `${scheme}: still one connector with that name`);
    check((await pg.locator('#conn-add-box summary').innerText()).trim() === 'Add a connector' && (await pg.inputValue('#conn-name')) === '', `${scheme}: the form is back to adding`);
    t = await test();
    check(/Works \(notes found/.test(t) && !/could not be read/.test(t), `${scheme}: after the edit Test is clean: ${t}`);
    await row.scrollIntoViewIfNeeded(); await pg.screenshot({ path: `${OUT}/guide_ok_${scheme}.png` });
    await row.locator('button', { hasText: /^Edit$/ }).click(); await pg.click('#conn-cancel'); await pg.waitForTimeout(200);
    check((await pg.inputValue('#conn-name')) === '' && (await pg.locator('#conn-add-box').getAttribute('open')) === null, `${scheme}: Cancel empties and closes the form`);
    check(!errs.length, `${scheme}: page errors: ${errs.length ? errs : 'none'}`);
    await ctx.close();
  }
  await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
