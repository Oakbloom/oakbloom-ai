// 2.29: updates from a PUBLIC GitHub repo without a token (Node Playwright version of the test).
// Start fake_github.py with FAKE_GH_VER=2.29.5, and the Core with
// OAK_TEST_GITHUB=http://127.0.0.1:9940 OAK_TEST_UPDATE=1. Usage: node gh_public_test.js light|dark <shot dir>
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const K = 'a'.repeat(64), B = 'http://127.0.0.1:3090', mode = process.argv[2] || 'light', SH = process.argv[3] || '.';
const D = path.join(os.homedir(), 'work', 'ghfake'), H = { 'x-oak-key': K };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, colorScheme: mode }); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  const gh = async () => (await pg.locator('#gh-update').innerText()).replace(/\n/g, ' | ');
  const btns = () => pg.evaluate("[...document.querySelectorAll('#gh-update button')].map(b=>b.textContent+(b.disabled?' (off)':''))");
  const openEngine = async () => {
    await pg.goto(B + '/#k=' + K); await wait(1500);
    if (await pg.locator('#welcome:not([hidden])').count()) await pg.evaluate("document.getElementById('welcome').hidden = true");
    await pg.click('#open-setup'); await wait(600); await pg.click('#setup-tabs button[data-tab=engine]'); await wait(800);
    await pg.locator('#gh-update').scrollIntoViewIfNeeded();
  };
  await pg.request.post(B + '/api/update/discard', { headers: H });
  await openEngine();
  console.log('start:', await gh());
  await pg.click('#gh-update button:has-text("Check now")'); await wait(1200);
  console.log('checked:', await gh());
  console.log('token box gone:', await pg.locator('#gh-update input, .gh-token-box').count() === 0);
  await pg.screenshot({ path: `${SH}/ghp-newer-${mode}.png` });
  fs.writeFileSync(path.join(D, 'baddigest'), '');
  await pg.click('#gh-update button:has-text("Check now")'); await wait(1200);
  await pg.click('#gh-update button:has-text("Download")'); await wait(2500);
  console.log('bad digest:', await gh());
  let st = await (await pg.request.get(B + '/api/update', { headers: H })).json();
  console.log('staged after bad digest:', !!st.staged);
  await pg.locator('#gh-update').scrollIntoViewIfNeeded();
  await pg.screenshot({ path: `${SH}/ghp-baddigest-${mode}.png` });
  fs.unlinkSync(path.join(D, 'baddigest'));
  await pg.click('#gh-update button:has-text("Check now")'); await wait(1200);
  await pg.click('#gh-update button:has-text("Download")'); await wait(150);
  console.log('while downloading:', await btns());
  await pg.waitForSelector('#update-actions button:has-text("Update and restart")', { timeout: 20000 });
  console.log('info:', (await pg.locator('#update-info').innerText()).replace(/\n/g, ' | '));
  const log = fs.readFileSync(path.join(D, 'log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  console.log('requests:', log.length, '| any Authorization header:', log.some(l => l.auth));
  await pg.request.post(B + '/api/update/discard', { headers: H });
  await openEngine();
  await pg.click('#gh-update button:has-text("Turn off automatic checks")'); await wait(100);
  console.log('while turning off:', await btns());
  await wait(800); await openEngine();
  console.log('auto off after reload:', await gh());
  await pg.screenshot({ path: `${SH}/ghp-autooff-${mode}.png` });
  await pg.click('#gh-update button:has-text("Turn on automatic checks")'); await wait(800);
  console.log('auto on again:', (await gh()).includes('Turn off automatic checks'));
  console.log('errors', errs); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
