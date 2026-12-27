// A click through the everyday things in the real Core with the fake engine (Playwright): thinking text, Enter pressed
// twice, switching between chats with pictures, a slow chat that must not replace a newer one, a project with a file, a
// project deleted with its chats, and every tab in Setup. Starts its own Core and engine in a temporary folder.
//   node test-setup/t122_click_ui.js   (SHOTS=folder for screenshots in light and dark)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { crc32 } = require('../app/core/lib/office');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak122-ui-')), OUT = process.env.SHOTS || dir, CORE = 3122, LLAMA = 9922, K = 'a'.repeat(64);
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
// A plain picture of one colour, as PNG.
function png(r, g, b, w = 320, h = 200) {
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(crc32(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(w).fill(Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
fs.mkdirSync(path.join(dir, 'data')); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true, showThinking: true }));
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const kids = [spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], { ...io, env: { ...process.env, OAK_REQS: path.join(dir, 'reqs.jsonl') } }),
  spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(CORE), OAK_TOKEN: K, OAK_IDLE_MS: '99999999' } })];
const api = (p, o = {}) => fetch(`http://127.0.0.1:${CORE}${p}`, { ...o, headers: { 'x-oak-key': K, 'Content-Type': 'application/json' } });
const pics = () => { try { return fs.readdirSync(path.join(dir, 'data', 'images')).filter(f => /png$/.test(f)).length; } catch { return 0; } };

(async () => {
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${LLAMA}/health`); await fetch(`http://127.0.0.1:${CORE}/`); break; } catch { /* not yet */ } }
  const browser = await chromium.launch(), errs = [];
  const open = async scheme => {
    const pg = await (await browser.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage();
    pg.setDefaultTimeout(15000); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(1200); return pg;
  };
  const pg = await open('light');
  const chats = () => pg.evaluate(async () => (await getJson('/api/chats')).map(c => c.id));
  const idle = () => pg.waitForFunction(() => !state.busy);
  const send = async text => { await pg.fill('#input', text); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); await idle(); await pg.waitForTimeout(300); };
  const current = () => pg.evaluate(() => state.current && state.current.id);

  // Enter twice makes one chat; the thinking text is whole.
  await pg.fill('#input', 'ponder this'); await pg.evaluate(() => { const k = () => document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); k(); k(); });
  await pg.waitForFunction(() => state.busy); await idle(); await pg.waitForTimeout(500);
  check((await chats()).length === 1 && await pg.locator('#log .msg.user, #log .user').count() === 1, 'Enter pressed twice sends one message in one chat');
  const think = await pg.locator('.think-body').first().textContent();
  check(think === Array.from({ length: 60 }, (_, i) => `hmm${i} `).join(''), 'the thinking text is whole and in order');
  await pg.screenshot({ path: path.join(OUT, 'thinking_light.png') });

  // Two chats with a picture each, back and forth.
  const two = [];
  for (const [name, colour] of [['red', [200, 40, 40]], ['blue', [40, 60, 200]]]) {
    await pg.click('#new'); await pg.setInputFiles('#file', { name: `${name}.png`, mimeType: 'image/png', buffer: png(...colour) }); await pg.waitForTimeout(500);
    await send(`what is on this ${name} picture`); two.push(await current());
  }
  check(pics() === 2, 'both pictures are saved');
  for (const id of [two[0], two[1], two[0], two[1]]) {
    await pg.evaluate(i => openChat(i), id); await pg.waitForTimeout(500);
    check(await pg.evaluate(() => { const i = [...document.querySelectorAll('#log img')]; return i.length === 1 && i[0].naturalWidth === 320; }), 'the picture shows after switching chats');
  }
  // The first chat asked for answers late: the one asked for last stays.
  await pg.route(`**/api/chats/${two[0]}`, async r => { await wait(1200); await r.continue(); });
  await pg.evaluate(([a, b]) => { openChat(a); openChat(b); }, two); await pg.waitForTimeout(2200);
  check(await current() === two[1], 'a slower chat does not replace the one opened after it');
  await pg.unroute(`**/api/chats/${two[0]}`);
  await pg.screenshot({ path: path.join(OUT, 'picture_light.png') });

  // A project with a file, and a chat with a picture in it; deleting it with its chats takes the picture too.
  await pg.click('#new-project'); await pg.fill('#pd-name', 'Shed'); await pg.setInputFiles('#pd-file', { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('The shed is 3 by 4 metres, målad grön.') });
  await pg.locator('.pd-fname', { hasText: 'plan.txt' }).waitFor(); await pg.screenshot({ path: path.join(OUT, 'project_light.png') });
  await pg.click('#pd-save'); await pg.waitForTimeout(400);
  const project = (await (await api('/api/projects')).json())[0];
  check(project && project.name === 'Shed' && project.files.length === 1, 'the project keeps its name and file');
  await Promise.all(['a', 'b', 'c'].map(n => api(`/api/projects/${project.id}/files`, { method: 'POST', body: JSON.stringify({ name: `${n}.txt`, text: n }) })));
  check((await (await api('/api/projects')).json())[0].files.length === 4, 'files that arrive together are all kept');
  await pg.evaluate(id => { newChat(); state.newProject = id; }, project.id);
  await pg.setInputFiles('#file', { name: 'g.png', mimeType: 'image/png', buffer: png(30, 150, 60) }); await pg.waitForTimeout(500); await send('what is on this picture');
  check(pics() === 3 && (await chats()).length === 4, 'a chat with a picture in the project');
  await api(`/api/projects/${project.id}?chats=delete`, { method: 'DELETE' }); await wait(500);
  check(pics() === 2 && (await chats()).length === 3, 'deleting the project with its chats removes its picture, and only that');

  // 2.127: stopped while thinking, or in a step: Continue is there, also when the chat is opened again, and the answer comes.
  for (const [text, at] of [['ponder slowly', '.think-body'], ['slowtool', '#log .step']]) {
    await pg.click('#new'); await pg.fill('#input', text); await pg.keyboard.press('Enter');
    await pg.locator(at).first().waitFor({ state: 'attached' }); await pg.click('#stop'); await idle(); await pg.waitForTimeout(300);
    const cont = pg.locator('.msg.ai .act-label', { hasText: 'Continue' }), id = await current();
    check(await cont.count() === 1, `${text}: Continue after Stop`);
    if (at !== '.think-body') await pg.screenshot({ path: path.join(OUT, 'stopped_light.png') });
    await pg.click('#new'); await pg.evaluate(i => openChat(i), id); await pg.waitForTimeout(500);
    check(await cont.count() === 1, `${text}: and when the chat is opened again`);
    await cont.click(); await pg.waitForFunction(() => { const t = document.querySelector('#log .msg.ai .md'); return t && t.innerText.length > 5; });
    if (await pg.evaluate(() => state.busy)) { await pg.click('#stop'); await idle(); }
    check(await pg.locator('#log .msg.ai').count() === 1 && await pg.locator('#log .msg.user').count() === 1, `${text}: the answer comes in the same place`);
  }

  // Stop right after Send, at different moments: it is always heard, and Continue brings the answer.
  const late = [];
  for (const ms of [0, 5, 10, 20, 40, 60, 90, 130]) {
    late.push(await pg.evaluate(async ms => {
      const id = (await getJson('/api/chats', { method: 'POST', body: '{}' })).id;
      const run = api(`/api/chats/${id}/messages`, { method: 'POST', body: JSON.stringify({ content: 'ponder at once' }) }).then(r => r.text());
      await new Promise(r => setTimeout(r, ms));
      while (!(await getJson(`/api/chats/${id}/stop`, { method: 'POST' })).stopped) await new Promise(r => setTimeout(r, 1));
      await run; const l = (await getJson(`/api/chats/${id}`)).messages.pop(); await api(`/api/chats/${id}`, { method: 'DELETE' });
      return l.role === 'assistant' && !!(l.data && l.data.stopped) && !l.content;
    }, ms));
  }
  check(late.every(Boolean), `a very early Stop is heard: ${late}`);

  // Every tab in Setup, light and dark.
  for (const scheme of ['light', 'dark']) {
    const p = await open(scheme);
    if (scheme === 'dark') { await p.evaluate(i => openChat(i), two[1]); await p.waitForTimeout(700); await p.screenshot({ path: path.join(OUT, 'picture_dark.png') }); }
    await p.click('#open-setup');
    for (const tab of await p.locator('#setup-tabs [data-tab]').evaluateAll(l => l.map(b => b.dataset.tab))) {
      await p.click(`#setup-tabs [data-tab="${tab}"]`); await p.waitForTimeout(500);
      check(await p.locator(`#setup .card[data-tab="${tab}"]:visible`).count() > 0, `Setup, ${tab}, ${scheme}`);
      await p.screenshot({ path: path.join(OUT, `setup_${tab}_${scheme}.png`) });
    }
  }
  check(!errs.length, 'no errors in the window ' + errs.join(' | '));
  await browser.close();
})().catch(e => { console.error(e); bad++; }).finally(() => { kids.forEach(k => k.kill()); console.log(bad ? `${bad} failed (log: ${dir}/log)` : 'click-through passed'); process.exit(bad ? 1 : 0); });
