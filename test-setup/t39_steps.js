// 2.39: steps for the model per connector (Setup → Connectors), and that they reach the system prompt.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64);
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(600);
    if (!(await pg.locator('#conn-add-box').evaluate(d => d.open))) await pg.click('#conn-add-box > summary');
    console.log(scheme, 'ScanRuler button gone:', (await pg.locator('#conn-scanruler').count()) === 0);
    await pg.screenshot({ path: `${OUT}/steps_form_${scheme}.png`, fullPage: true });
    // the Fake CAD connector: add steps through the row's button
    const row = pg.locator('.conn-row', { hasText: 'Fake CAD' });
    await row.locator('button', { hasText: /steps/i }).click(); await pg.waitForTimeout(200);
    await row.locator('.conn-steps textarea').fill(`1. Look first with inspect_design.\n2. Then build. STEPMARK-${scheme}`);
    await row.locator('.conn-steps button', { hasText: 'Save' }).click(); await pg.waitForTimeout(600);
    console.log(scheme, 'save button after:', await row.locator('.conn-steps button').first().innerText());
    await pg.screenshot({ path: `${OUT}/steps_row_${scheme}.png`, fullPage: true });
    await pg.click('#close-setup'); await pg.waitForTimeout(300);
    // a chat: the steps must be in the system prompt
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.selectOption('#model', 'Qwen4-35B-A3B-IQ4_XS');
    await pg.fill('#input', 'cad test with steps'); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.approve-card', { timeout: 15000 });
    const reqs = fs.readFileSync(process.env.OAK_REQS || require('os').tmpdir() + '/oak-reqs.jsonl', 'utf8').trim().split('\n').reverse();
    const sys = reqs.map(l => { try { return JSON.parse(l); } catch { return {}; } }).find(r => r.messages && /cad test with steps/.test(JSON.stringify(r.messages)));
    const s = sys ? sys.messages[0].content : '';
    console.log(scheme, 'prompt has steps:', s.includes(`STEPMARK-${scheme}`), '| plan rule:', /numbered plan/.test(s));
    await pg.click('#stop'); await pg.waitForTimeout(800);
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
