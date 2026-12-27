// 2.37 connectors: Setup → Connectors, and the "Allow …?" card in a chat (fake engine + fake_mcp.js).
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
(async () => {
  const b = await chromium.launch();
  for (const scheme of (process.argv[2] || 'light,dark').split(',')) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 780 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await pg.waitForTimeout(1500);
    // Setup → Connectors
    await pg.click('#open-setup'); await pg.waitForTimeout(500);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(700);
    await pg.screenshot({ path: `${OUT}/setup_${scheme}.png` });
    // Test button: progress replaces the button, then the tool list
    const test = pg.locator('#conn-list .conn-row').first().locator('button', { hasText: 'Test' });
    await test.click(); await pg.waitForTimeout(1500);
    console.log(scheme, 'test result:', await pg.locator('.conn-result').first().innerText());
    await pg.click('#conn-add-box > summary').catch(() => {}); await pg.waitForTimeout(200);
    await pg.click('#conn-browse'); await pg.waitForTimeout(500);
    console.log(scheme, 'browse:', await pg.inputValue('#conn-cmd'));
    await pg.screenshot({ path: `${OUT}/setup_tested_${scheme}.png` });
    await pg.click('#close-setup'); await pg.waitForTimeout(400);

    // Chat 1: Allow once, then Allow for this chat
    await pg.click('#new').catch(() => {}); await pg.waitForTimeout(300);
    await pg.selectOption('#model', 'Qwen4-35B-A3B-IQ4_XS');
    await pg.fill('#input', 'cad test: make a 40x20x5 box'); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 15000 });
    await pg.waitForTimeout(300);
    await pg.screenshot({ path: `${OUT}/approve_${scheme}.png` });
    // Reload while it waits: the card must come back (replay)
    await pg.reload(); await pg.waitForTimeout(1500);
    await pg.locator('.chat.running').first().click(); await pg.waitForTimeout(1200);
    const back = await pg.locator('.approve-card').count();
    console.log(scheme, 'card after reload:', back);
    await pg.locator('.approve-card button', { hasText: /^Allow$/ }).click();
    await pg.waitForTimeout(1200);
    console.log(scheme, 'second card (screenshot):', await pg.locator('.approve-card .approve-what').innerText().catch(() => 'none'));
    await pg.locator('.approve-card button', { hasText: 'for this chat' }).click();
    await pg.waitForFunction(() => /CAD-DONE/.test(document.querySelector('#log').innerText), null, { timeout: 15000 });
    await pg.waitForTimeout(800);
    console.log(scheme, 'cards left:', await pg.locator('.approve-card').count());
    await pg.screenshot({ path: `${OUT}/done_${scheme}.png` });
    // Same chat again: allowed for this chat, so no card
    await pg.fill('#input', 'cad test again'); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => (document.querySelector('#log').innerText.match(/CAD-DONE/g) || []).length >= 2, null, { timeout: 15000 });
    console.log(scheme, 'no card when allowed for chat:', (await pg.locator('.approve-card').count()) === 0);

    // Chat 2: Don't allow
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', 'cad test, deny it'); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 15000 });
    await pg.locator('.approve-card button', { hasText: "Don't allow" }).click();
    await pg.waitForFunction(() => /CAD-DENIED/.test(document.querySelector('#log').innerText), null, { timeout: 15000 });
    await pg.waitForTimeout(500);
    await pg.screenshot({ path: `${OUT}/denied_${scheme}.png` });

    // Chat 3: Stop while it waits
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', 'cad test, then stop'); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 15000 });
    await pg.click('#stop').catch(async () => { await pg.locator('button[title*="Stop"]').first().click(); });
    await pg.waitForTimeout(1200);
    console.log(scheme, 'after stop: cards', await pg.locator('.approve-card').count(), '| last:', (await pg.locator('#log').innerText()).split('\n').slice(-2).join(' / '));
    await pg.screenshot({ path: `${OUT}/stopped_${scheme}.png` });
    // 2.37: an STL in a message: saved in the Parts folder, the model gets its path and size
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.setInputFiles('#file', '/tmp/t36/plate.stl'); await pg.waitForTimeout(1200);
    console.log(scheme, 'attachment chip:', (await pg.locator('#attachments').innerText()).replace(/\n/g, ' '));
    await pg.screenshot({ path: `${OUT}/stl_attached_${scheme}.png` });
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
