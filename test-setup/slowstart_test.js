// 2.30.1: the window says "Starting the engine…" while the Core's own start-up start runs, then shows the models
// (or "Engine is off" + Start with the reason if it failed). Usage: node slowstart_test.js light|dark <shot dir> [fail]
const { chromium } = require('playwright');
const mode = process.argv[2] || 'light', SH = process.argv[3] || '.', fail = process.argv[4] === 'fail';
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const pg = await (await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: mode })).newPage();
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.goto('http://127.0.0.1:3090/#k=' + 'a'.repeat(64)); await wait(1500);
  if (await pg.locator('#welcome:not([hidden])').count()) await pg.evaluate("document.getElementById('welcome').hidden = true");
  const foot = async () => (await pg.locator('#foot').innerText()).replace(/\n/g, ' ');
  const model = () => pg.evaluate("document.getElementById('model').selectedOptions[0]?.textContent || ''");
  console.log('at open:', await foot(), '|', await model());
  await pg.screenshot({ path: `${SH}/slow-starting-${mode}.png` });
  await wait(16000);
  console.log('after start:', await foot(), '|', await model());
  console.log('start button title:', await pg.evaluate("document.querySelector('.start-llama')?.title || '(no button)'"));
  await pg.screenshot({ path: `${SH}/slow-${fail ? 'failed' : 'ready'}-${mode}.png` });
  console.log('errors', errs); await b.close();
})();
