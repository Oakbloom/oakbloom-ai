// 2.39: the Core must not quit while a window is open with frozen timers, and must quit after it closes.
// Run the Core with OAK_IDLE_MS=6000.
const { chromium } = require('playwright');
const alive = () => fetch('http://127.0.0.1:3090/').then(() => true).catch(() => false);
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext(); const pg = await ctx.newPage();
  await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await pg.waitForTimeout(2000);
  const cdp = await ctx.newCDPSession(pg);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  console.log('frozen; waiting 20 s (idle limit 6 s)');
  await new Promise(r => setTimeout(r, 20000));
  console.log('core alive while window frozen:', await alive());
  await pg.close(); await ctx.close(); await b.close();
  await new Promise(r => setTimeout(r, 14000));
  console.log('core alive 14 s after the window closed:', await alive());
})();
