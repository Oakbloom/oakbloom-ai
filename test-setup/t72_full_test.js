// 2.72: "clone this repo and run it" in the standard workspace: the model is told it needs the Full workspace and
// the chat shows a card that sets it up (or, when it is already set up, switches to it). Light and dark.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t72/shots';
const K = 'a'.repeat(64);
const H = { 'X-Oak-Key': K, 'Content-Type': 'application/json' };
const api = (p, o = {}) => fetch('http://127.0.0.1:3090' + p, { ...o, headers: { ...H, ...(o.headers || {}) } }).then(r => r.json());
const mode = process.env.OAK_FULL_READY === '1' ? 'ready' : 'none';
(async () => {
  require('fs').mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    if (mode === 'ready') await api('/api/settings', { method: 'PUT', body: JSON.stringify({ workspaceKind: 'light' }) });
    const ctx = await b.newContext({ viewport: { width: 1100, height: 820 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1500);
    await pg.click('#new-chat').catch(() => {});
    await pg.fill('#input', `clone test ${mode} ${scheme}: clone github.com/pallets/itsdangerous and run its tests`); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.full-card', { timeout: 60000 });
    await pg.waitForFunction(() => /CLONE-(OK|NO-HINT)/.test(document.body.innerText), null, { timeout: 60000 });
    await pg.waitForTimeout(800);
    const answer = await pg.evaluate(() => (document.body.innerText.match(/CLONE-[A-Z-]+/) || [''])[0]);
    console.log(scheme, mode, '| answer:', answer, '| cards:', await pg.locator('.full-card').count(), '| card text:', (await pg.locator('.full-card').first().innerText()).replace(/\s+/g, ' '));
    await pg.screenshot({ path: `${OUT}/full_card_${mode}_${scheme}.png` });
    // Opened again: the card is still there.
    await pg.reload(); await pg.waitForTimeout(1500);
    await pg.locator('.chat .name').first().click(); await pg.waitForTimeout(1200);
    console.log(scheme, mode, '| card after reload:', await pg.locator('.full-card').count());
    if (mode === 'none') {
      await pg.locator('.full-card button', { hasText: 'Set up the Full workspace' }).click(); await pg.waitForTimeout(1500);
      console.log(scheme, '| setup open:', await pg.locator('#setup').isVisible(), '| full details open:', await pg.evaluate(() => document.getElementById('full-ws').open),
        '| full box:', (await pg.locator('#wsinfo').innerText()).replace(/\s+/g, ' '));
      await pg.screenshot({ path: `${OUT}/full_setup_${scheme}.png` });
    } else {
      await pg.locator('.full-card button', { hasText: 'Use the Full workspace' }).click(); await pg.waitForTimeout(800);
      console.log(scheme, '| after switch:', (await pg.locator('.full-card').first().innerText()).replace(/\s+/g, ' '), '| kind now:', (await api('/api/workspace')).kind);
      await pg.screenshot({ path: `${OUT}/full_switch_${scheme}.png` });
      await pg.click('#open-setup'); await pg.waitForTimeout(400); await pg.click('#setup-tabs [data-tab="workspace"]'); await pg.waitForTimeout(1200);
      console.log(scheme, '| full box tools:', (await pg.locator('#wsinfo').innerText()).replace(/\s+/g, ' '));
      await pg.screenshot({ path: `${OUT}/full_tools_${scheme}.png`, fullPage: true });
    }
    console.log(scheme, '| page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
