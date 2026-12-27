// 2.30.1: no engine installed, chats kept: the welcome guide opens; after "I'll set it up myself" the footer says
// "Engine not installed" with Install, which opens Setup → Engine. Usage: node notinst_test.js light|dark <shot dir>
const { chromium } = require('playwright');
const mode = process.argv[2] || 'light', SH = process.argv[3] || '.';
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const pg = await (await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: mode })).newPage();
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await wait(3000);
  console.log('chats:', await pg.locator('#chats .chat, .chat-item, #chat-list li').count());
  console.log('welcome shown:', await pg.locator('#welcome:not([hidden])').count() === 1);
  await pg.screenshot({ path: `${SH}/notinst-welcome-${mode}.png` });
  await pg.click('#wl-self'); await wait(800);
  await pg.click('#close-setup, button:has-text("Back to chat")').catch(() => {}); await wait(800);
  console.log('foot:', (await pg.locator('#foot').innerText()).replace(/\n/g, ' '), '|', await pg.evaluate("document.getElementById('model').selectedOptions[0]?.textContent || ''"));
  await pg.screenshot({ path: `${SH}/notinst-foot-${mode}.png` });
  await pg.click('#foot .start-llama'); await wait(800);
  console.log('setup tab after Install:', await pg.evaluate("document.querySelector('#setup-tabs button[aria-selected=true], #setup-tabs button.active, #setup-tabs button.on')?.dataset.tab || '?'"));
  await pg.screenshot({ path: `${SH}/notinst-setup-${mode}.png` });
  console.log('errors', errs); await b.close();
})();
