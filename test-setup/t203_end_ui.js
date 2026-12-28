// 2.203 a chat opens at its end also when it has pictures (they get their height after the chat is drawn), stays where you
// scrolled to, and follows its end when the window gets lower; the line under an answer stays one line beside an open pane.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t203_end_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't203end-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'); for (const d of [OUT, HOME, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3203, EP = 9203, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#8ab"/></svg>`;
const words = 'The box is 60 by 40 by 30 mm with walls of 2 mm, and the lid lies on its edge. '.repeat(12), STATS = { tokensPerSecond: 21.4, wrote: 2547, read: 6475, readSeconds: 45.2, totalSeconds: 164.7, rounds: 4 };
const step = (id, data) => [{ id, role: 'assistant', content: '', data: { toolCalls: [{ id: 'c' + id, name: 'look_at_page', arguments: '{}' }] } }, { id: id + 1, role: 'tool', content: 'ok', data: { toolCallId: 'c' + id, ok: true, summary: 'looked', ...data } }];
const chat = (id, messages) => ({ id, title: 'Box ' + id, running: false, messages });
const CHATS = {
  701: chat(701, [{ id: 1, role: 'user', content: words, data: {} }, ...step(2, { images: [{ id: 'p1' }] }), { id: 9, role: 'assistant', content: words, data: { stats: STATS } }]),
  702: chat(702, [{ id: 1, role: 'user', content: words.repeat(3), data: {} }, ...step(2, { buildShots: [{ id: 'p2', text: 'one' }, { id: 'p3', text: 'two' }], images: [{ id: 'p4' }] }), { id: 9, role: 'assistant', content: 'Done.', data: { stats: STATS } }]),
  703: chat(703, [{ id: 1, role: 'user', content: words, data: {} }, { id: 2, role: 'assistant', content: words.repeat(2), data: {} }, { id: 3, role: 'user', content: 'And this?', data: { images: [{ id: 'p5' }] } }, { id: 4, role: 'assistant', content: 'A box.', data: { stats: STATS } }]),
};
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), bad = [];
  for (const scheme of ['light', 'dark']) {
    const pg = await (await b.newContext({ viewport: { width: 1180, height: 760 }, colorScheme: scheme })).newPage(), errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    let wait = 0;
    await pg.route(/\/api\/chats\/70\d$/, r => r.fulfill({ json: CHATS[r.request().url().slice(-3)] }));
    await pg.route(/\/api\/images\/p\d/, async r => { await new Promise(f => setTimeout(f, wait)); await r.fulfill({ contentType: 'image/svg+xml', body: svg(640, 600) }).catch(() => {}); });
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    const gap = () => pg.evaluate(() => { const l = document.getElementById('log'); return Math.round(l.scrollHeight - l.scrollTop - l.clientHeight); });
    const pictures = () => pg.waitForFunction(() => { const i = [...document.querySelectorAll('#log .msg img')]; return i.length && i.every(x => x.src && x.complete && x.naturalHeight); });
    for (wait of [0, 5, 400]) for (const id of [701, 702, 703]) {
      await pg.evaluate(i => openChat(i), id); await pictures(); await pg.waitForTimeout(250);
      const g = await gap(); if (g > 2) bad.push(`chat ${id}, pictures after ${wait} ms: ${g} px above its end (${scheme})`);
      await pg.evaluate(() => { state.current = null; dropMedia(); });
    }
    // scrolled up while the pictures are still on their way: it stays there
    wait = 700; await pg.evaluate(() => openChat(702)); await pg.waitForTimeout(150); await pg.mouse.move(700, 300); await pg.mouse.wheel(0, -300); await pg.waitForTimeout(200); const up = await gap(); await pictures(); await pg.waitForTimeout(250);
    if (up < 200 || await gap() < up) bad.push(`scrolled up ${up} px, then moved to ${await gap()}`);
    await pg.mouse.wheel(0, 5000); await pg.waitForTimeout(200); await pg.setViewportSize({ width: 1180, height: 560 }); await pg.waitForTimeout(200); if (await gap() > 2) bad.push(`a lower window: ${await gap()} px above its end`);
    // the line under the answer: whole with room, short and on one line beside the pane, the rest in its tip
    await pg.setViewportSize({ width: 1180, height: 760 }); const line = () => pg.locator('.msg.ai .speed').last().evaluate(e => ({ text: e.innerText, tip: e.title, h: e.getBoundingClientRect().height, foot: e.parentNode.getBoundingClientRect().height }));
    const ALL = '21.4 tok/s · wrote 2547 · read 6475 in 45.2 s · 164.7 s total · 4 rounds'; let l = await line(); if (l.text !== ALL || l.h > 24 || l.foot > 36) bad.push('with room: ' + JSON.stringify(l));
    await pg.evaluate(() => openPanel({ html: '<p>Hello</p>' }, 'A page')); await pg.waitForTimeout(400); l = await line(); if (l.text !== '21.4 tok/s · 164.7 s total' || l.tip !== ALL || l.h > 24 || l.foot > 36) bad.push('beside the pane: ' + JSON.stringify(l));
    if (await gap() > 2) bad.push(`beside the pane: ${await gap()} px above its end`);
    // 2.204: while an answer is written a small move upwards stays, coming down follows again, and Stop leaves the chat at its end
    await pg.evaluate(() => { closePanel(); newChat(); }); await pg.fill('#input', 'slowtool please'); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => { const l = document.getElementById('log'); return l.scrollHeight > l.clientHeight + 150; }, null, { timeout: 30000 }); await pg.mouse.move(700, 300);
    const top = () => pg.evaluate(() => document.getElementById('log').scrollTop);
    for (const [name, turns] of [['one turn of 40 px', [40]], ['a slow move, 8 px at a time', [8, 8, 8]]]) {
      if (await gap() > 2) bad.push(`${name}: not at the end before it`);
      for (const d of turns) { await pg.mouse.wheel(0, -d); await pg.waitForTimeout(60); }
      await pg.waitForTimeout(150); const at = await top(); await pg.waitForTimeout(700); if (Math.abs(await top() - at) > 1 || await gap() < 15) bad.push(`${name}: moved from ${at} to ${await top()}, ${await gap()} px above the end`);
      await pg.mouse.wheel(0, 5000); await pg.waitForTimeout(400); if (await gap() > 2) bad.push(`${name}: does not follow again, ${await gap()} px above the end`);
    }
    if (!await pg.locator('#stop').isVisible()) bad.push('the answer was over too soon for this test');
    await pg.click('#stop'); await pg.getByText('Continue', { exact: true }).waitFor(); await pg.waitForTimeout(300); if (await gap() > 2) bad.push(`after Stop: ${await gap()} px above the end`);
    await pg.screenshot({ path: `${OUT}/end-${scheme}.png` }); assert.deepStrictEqual(errs, []); await pg.context().close();
  }
  await b.close(); assert.deepStrictEqual(bad, []); console.log('a chat opens at its end: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
