// 2.30.1: the chosen model's files are gone. The picker says "(not downloaded)", the footer offers Download,
// sending gives a clear error with a button to Setup, Setup's list marks it "Not downloaded" with Download, and
// the footer's Download fetches it again. Usage: node missing_test.js light|dark <shot dir>
const { chromium } = require('playwright');
const mode = process.argv[2] || 'light', SH = process.argv[3] || '.';
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const pg = await (await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: mode })).newPage();
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await wait(2500);
  const picked = () => pg.evaluate("document.getElementById('model').selectedOptions[0]?.textContent || ''");
  const foot = async () => (await pg.locator('#foot').innerText()).replace(/\n/g, ' ');
  console.log('welcome shown:', await pg.locator('#welcome:not([hidden])').count() === 1);
  console.log('picker:', await picked(), '| foot:', await foot());
  console.log('options:', await pg.evaluate("[...document.getElementById('model').options].map(o => o.textContent).join(' / ')"));
  await pg.screenshot({ path: `${SH}/missing-foot-${mode}.png` });
  console.log('footer overlap px:', await pg.evaluate(() => { const a = document.querySelector('#foot .start-llama').getBoundingClientRect(), b = document.getElementById('open-setup').getBoundingClientRect(); return Math.round(a.right - b.left); }));
  await pg.fill('#input', 'Hello'); await pg.keyboard.press('Enter'); await wait(2500);
  console.log('error:', (await pg.locator('.msg .error').last().innerText().catch(() => '')).replace(/\n/g, ' '));
  await pg.screenshot({ path: `${SH}/missing-error-${mode}.png` });
  await pg.click('.msg .error .err-act'); await wait(1500);
  console.log('setup tab:', await pg.evaluate("document.querySelector('#setup-tabs button[aria-selected=true]')?.dataset.tab"));
  console.log('installed rows:', (await pg.locator('#installed').innerText()).replace(/\n+/g, ' | '));
  await pg.locator('#installed').scrollIntoViewIfNeeded();
  await pg.screenshot({ path: `${SH}/missing-setup-${mode}.png` });
  await pg.click('#close-setup'); await wait(800);
  await pg.click('#foot .start-llama'); await wait(1600);
  await pg.screenshot({ path: `${SH}/missing-downloading-${mode}.png` });
  await wait(5000);
  console.log('after download, picker:', await picked(), '| setup rows:', (await pg.locator('#installed').innerText()).replace(/\n+/g, ' | '));
  await pg.click('#close-setup').catch(() => {}); await wait(1000);
  console.log('foot:', await foot(), '| picker:', await picked());
  await pg.screenshot({ path: `${SH}/missing-done-${mode}.png` });
  console.log('errors', errs); await b.close();
})();
