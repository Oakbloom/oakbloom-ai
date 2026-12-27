// 2.44: in a chat with a 3D file the model gets view_part, find_features (2.45) and compare_to_scan; their pictures show in the chat
// and go back to the model. Light and dark screenshots.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64);
const reqs = () => fs.readFileSync(process.env.OAK_REQS || require('os').tmpdir() + '/oak-reqs.jsonl', 'utf8').trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return {}; } });
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.setInputFiles('#file', '/tmp/bracket.stl'); await pg.waitForFunction(() => !document.querySelector('.att-file .reading') && !/Reading/.test(document.querySelector('#attachments').innerText));
    const n0 = reqs().length;
    await pg.fill('#input', `part test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => /PART-OK/.test(document.body.innerText), null, { timeout: 30000 });
    await pg.waitForTimeout(800);
    const steps = await pg.locator('.step').allInnerTexts().catch(() => []);
    const imgs = await pg.locator('.msg.ai img').count();
    const rr = reqs().slice(n0).filter(r => r.part_tools);
    console.log(scheme, '| tools offered:', JSON.stringify(rr[0] && rr[0].part_tools), '| pictures to model on last round:', rr.length && rr[rr.length - 1].images_to_model,
      '| pictures in chat:', imgs, '| steps:', steps.map(s => s.replace(/\s+/g, ' ').slice(0, 90)).join(' || '), '| errors:', errs.length ? errs : 'none');
    await pg.screenshot({ path: `${OUT}/part_${scheme}.png`, fullPage: false });
    await ctx.close();
  }
  await b.close();
})();
