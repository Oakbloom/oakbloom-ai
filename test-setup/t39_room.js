// 2.39: the model runs out of context (finish_reason length, or llama.cpp's "Failed to parse tool call") and Oakbloom
// retries once with a short automatic step; if it keeps happening the chat shows a clear error.
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64);
const reqs = () => fs.readFileSync(process.env.OAK_REQS || require('os').tmpdir() + '/oak-reqs.jsonl', 'utf8').trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return {}; } });
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    for (const q of (process.env.ROOM_CASES || 'roomy test,parse test,roomy forever,full test,silent test').split(',')) {
      const n0 = reqs().length;
      await pg.click('#new'); await pg.waitForTimeout(300);
      await pg.selectOption('#model', 'Qwen4-35B-A3B-IQ4_XS');
      await pg.fill('#input', `${q} ${scheme}`); await pg.keyboard.press('Enter');
      if (q === 'repeat test' || q === 'alike test') { await pg.waitForSelector('.approve-card', { timeout: 10000 }); await pg.locator('.approve-card button', { hasText: 'for this chat' }).click(); }
      if (q === 'full test') { await pg.waitForSelector('.approve-card', { timeout: 10000 }); await pg.locator('.approve-card button', { hasText: /^Allow$/ }).click(); }
      await pg.waitForFunction(() => !document.querySelector('#stop') || document.querySelector('#stop').hidden || getComputedStyle(document.querySelector('#stop')).display === 'none', null, { timeout: 30000 }).catch(() => {});
      await pg.waitForTimeout(1500);
      const last = await pg.locator('.msg.assistant, .assistant').last().innerText().catch(() => '');
      const rr = reqs().slice(n0).filter(r => r.roomy);
      console.log(scheme, q, '| tries:', rr.length, '| auto msg on retry:', rr.slice(1).every(r => r.auto), '| retry thinking:', JSON.stringify(rr[1] && (rr[1].think || rr[1].effort)), '| shows:', last.replace(/\s+/g, ' ').slice(0, 160));
      await pg.screenshot({ path: `${OUT}/room_${q.replace(/ /g, '_')}_${scheme}.png` });
    }
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
