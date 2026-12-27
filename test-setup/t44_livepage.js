// 2.44: a tool that works through a web page (like ScanRuler) gets its page in Oakbloom's hidden browser, never the
// default browser. The first time the page needs the user's OK: the model says so, the user opens the page from the
// button at the top of the chat, clicks Accept in the live picture, and the next try measures. Light and dark.
// Needs: Core with OAK_TEST_TOOLS=test-setup/tools_catalog.js and OAK_BROWSER set; profile wiped for a first-time run.
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64);
const H = { 'X-Oak-Key': K, 'Content-Type': 'application/json' };
(async () => {
  const list = await (await fetch('http://127.0.0.1:3090/api/connectors', { headers: H })).json();
  if (!list.connectors.some(c => c.name === 'Page tool')) {
    const r = await fetch('http://127.0.0.1:3090/api/connectors', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Page tool', command: process.execPath, args: [path.join(__dirname, 'fake_page_mcp.js')] }) });
    console.log('added connector:', r.status);
  }
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1500, height: 900 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', `page test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => /PAGE-(WAIT|OK|BAD)/.test(document.body.innerText), null, { timeout: 60000 });
    const first = (await pg.locator('#log').innerText()).match(/PAGE-\w+/)[0];
    await pg.waitForSelector('#live-btn:not([hidden])', { timeout: 8000 });
    const btn = await pg.locator('#live-btn').innerText();
    await pg.click('#live-btn');
    await pg.waitForFunction(() => { const i = document.querySelector('.live-img'); return i && i.naturalWidth > 0; }, null, { timeout: 15000 });
    await pg.waitForTimeout(600);
    await pg.screenshot({ path: `${OUT}/live_before_${scheme}.png` });
    // Click "Accept" in the live picture (the page's own button, at about 40 + its size in page pixels).
    const box = await pg.locator('.live-img').boundingBox();
    const acceptVisible = first === 'PAGE-WAIT';
    if (acceptVisible) { await pg.mouse.click(box.x + 110 * box.width / 1300, box.y + 208 * box.height / 950); await pg.waitForTimeout(1500); }
    // Typing goes to the page too.
    await pg.mouse.click(box.x + 242 * box.width / 1300, box.y + 272 * box.height / 950); await pg.keyboard.type('Hi'); await pg.waitForTimeout(800);
    await pg.fill('#input', `page test again ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForFunction(n => (document.body.innerText.match(/PAGE-(OK|WAIT|BAD)/g) || []).length >= n, 2, { timeout: 60000 });
    const second = (await pg.locator('#log').innerText()).match(/PAGE-\w+/g).pop();
    await pg.waitForTimeout(1200);
    await pg.screenshot({ path: `${OUT}/live_after_${scheme}.png` });
    console.log(scheme, '| first try:', first, '| button:', btn.trim(), '| after Accept:', second, '| errors:', errs.length ? errs : 'none');
    await pg.click('#panel-close');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
