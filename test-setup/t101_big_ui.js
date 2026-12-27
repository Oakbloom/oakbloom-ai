// 2.101 in the real Core with the fake engine and fake_big_mcp.js (a program with 120 tools, asks before changes):
// the user names the program, the model finds a tool, runs it (the card asks for the real tool), reads the guidance.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t101/shots';
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, colorScheme: scheme, deviceScaleFactor: 2 });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await pg.waitForTimeout(1200);
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', `Use BigCad for this big test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 20000 });
    console.log(scheme, 'card:', (await pg.locator('.approve-card').innerText()).replace(/\s+/g, ' ').slice(0, 200));
    await pg.screenshot({ path: `${OUT}/big_card_${scheme}.png` });
    await pg.locator('.approve-card button', { hasText: 'for this chat' }).click();
    await pg.waitForFunction(() => /BIG-OK/.test(document.body.innerText), null, { timeout: 40000 });
    await pg.waitForTimeout(800);
    console.log(scheme, '|', (await pg.locator('.msg.ai').last().innerText()).replace(/\s+/g, ' ').slice(0, 400));
    await pg.screenshot({ path: `${OUT}/big_${scheme}.png` });
    await pg.reload(); await pg.waitForTimeout(1500);
    await pg.locator('#chats .chat:not(.project)').first().click(); await pg.waitForTimeout(1200);
    console.log(scheme, 'reopened:', (await pg.locator('.msg.ai').last().innerText()).replace(/\s+/g, ' ').slice(0, 200));
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
