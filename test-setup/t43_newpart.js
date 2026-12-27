// 2.43: a second part in a chat that already worked on one offers "Move to a new chat" (keeps the file and the text).
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64);
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.setInputFiles('#file', '/tmp/bracket.stl'); await pg.waitForSelector('.att-file'); await pg.waitForTimeout(500);
    const first = await pg.locator('.att-note').count();
    await pg.fill('#input', `measure this ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForTimeout(4000);
    await pg.setInputFiles('#file', '/tmp/flange.stl'); await pg.waitForTimeout(800);
    await pg.fill('#input', 'now this one');
    const shown = await pg.locator('.att-note').innerText().catch(() => '');
    await pg.screenshot({ path: `${OUT}/newpart_${scheme}.png` });
    await pg.locator('.att-note button').click(); await pg.waitForTimeout(500);
    console.log(scheme, '| note on first part:', first, '| note on second:', JSON.stringify(shown),
      '| after click title:', await pg.textContent('#title'), '| file kept:', await pg.locator('.att-file').count(),
      '| text kept:', await pg.inputValue('#input'), '| note gone:', !(await pg.locator('.att-note').count()),
      '| log empty:', !(await pg.locator('#log .msg').count()), '| errors:', errs.length ? errs : 'none');
    await pg.screenshot({ path: `${OUT}/newpart_after_${scheme}.png` });
    await ctx.close();
  }
  await b.close();
})();
