// 2.46 ideas from Pi, in the real Core with the fake engine and fake_mcp.js: misspelt tool name, unknown tool, long result + read_result.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t46/shots';
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await pg.waitForTimeout(1200);
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.selectOption('#model', 'Qwen4-35B-A3B-IQ4_XS');
    await pg.fill('#input', `pi test ${scheme}`); await pg.keyboard.press('Enter');
    // connector set to ask every time: allow it for this chat on the first card
    await pg.waitForSelector('.approve-card', { timeout: 15000 }).then(() => pg.locator('.approve-card button', { hasText: 'for this chat' }).click()).catch(() => {});
    await pg.waitForFunction(() => /PI-OK/.test(document.body.innerText), null, { timeout: 40000 });
    await pg.waitForTimeout(800);
    const last = await pg.locator('.msg.ai').last().innerText().catch(() => '');
    console.log(scheme, '|', last.replace(/\s+/g, ' ').slice(0, 400));
    await pg.screenshot({ path: `${OUT}/pi_${scheme}.png` });
    // reload: the chat comes back from the Core (tool results trimmed in the response)
    await pg.reload(); await pg.waitForTimeout(1500);
    await pg.locator('#chats .chat:not(.project)').first().click(); await pg.waitForTimeout(1200);
    console.log(scheme, 'reopened:', (await pg.locator('.msg.ai').last().innerText()).replace(/\s+/g, ' ').slice(0, 300));
    await pg.screenshot({ path: `${OUT}/pi_reloaded_${scheme}.png` });
    // 2.46 lazy connector tools: listed by name, read with tool_help, then used
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', `lazy test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 15000 }).then(() => pg.locator('.approve-card button', { hasText: 'for this chat' }).click()).catch(() => {});
    await pg.waitForFunction(() => /LAZY-OK/.test(document.body.innerText), null, { timeout: 40000 });
    await pg.waitForTimeout(600);
    console.log(scheme, 'lazy |', (await pg.locator('.msg.ai').last().innerText()).replace(/\s+/g, ' ').slice(0, 300));
    await pg.screenshot({ path: `${OUT}/lazy_${scheme}.png` });
    // 2.46 notes during a long job
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', `notes test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 15000 }).then(() => pg.locator('.approve-card button', { hasText: 'for this chat' }).click()).catch(() => {});
    await pg.waitForFunction(() => /NOTES-OK/.test(document.body.innerText), null, { timeout: 90000 });
    await pg.waitForTimeout(600);
    console.log(scheme, 'notes |', (await pg.locator('.msg.ai').last().innerText()).replace(/\s+/g, ' ').slice(-200));
    await pg.screenshot({ path: `${OUT}/notes_${scheme}.png` });
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
