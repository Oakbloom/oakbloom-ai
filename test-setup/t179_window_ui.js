// 2.180.1: small things in the window: text dragged or pasted into the box, a chat whose answer got done meanwhile, a file shown
// twice, two clicks on the microphone, a chat that is gone, a message sent while there is no model.
//   node test-setup/t179_window_ui.js   (starts its own Core and engine)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak179-ui-')), CORE = 3178, LLAMA = 9978, K = 'a'.repeat(64);
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
fs.mkdirSync(path.join(dir, 'data')); fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const kids = [spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], { ...io, env: { ...process.env, OAK_REQS: path.join(dir, 'reqs.jsonl') } }),
  spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(CORE), OAK_TOKEN: K } })];

(async () => {
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${LLAMA}/health`); await fetch(`http://127.0.0.1:${CORE}/`); break; } catch { /* not yet */ } }
  const browser = await chromium.launch(), errs = [];
  const pg = await (await browser.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
  pg.setDefaultTimeout(8000); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(1200);
  const hint = () => pg.evaluate(() => document.querySelector('#hint').textContent);

  // Dragged: text belongs to the box it is dropped on; elsewhere nothing happens; files are attached.
  const drop = (sel, kind) => pg.evaluate(([s, k]) => {
    const d = new DataTransfer(); if (k === 'file') d.items.add(new File(['hello'], 'a.txt', { type: 'text/plain' })); else d.setData('text/plain', 'dragged');
    const go = n => !document.querySelector(s).dispatchEvent(new DragEvent(n, { dataTransfer: d, bubbles: true, cancelable: true }));
    return [go('dragover'), go('drop')];
  }, [sel, kind]);
  check((await drop('#input', 'text')).every(x => !x), 'dragged text may be dropped in the box');
  check((await drop('body', 'text')).every(x => x), 'a drop beside it does nothing');
  check((await drop('#input', 'file')).every(x => x), 'a file on the box is taken by Oakbloom');
  await pg.waitForFunction(() => pending.length === 1); await pg.evaluate(() => { pending.length = 0; });

  // Pasted: cells from Excel are text with a picture of themselves; a picture alone is a picture.
  const paste = withText => pg.evaluate(t => {
    const d = new DataTransfer(); d.items.add(new File([new Uint8Array(9)], 'image.png', { type: 'image/png' }));
    if (t) { d.setData('text/plain', 'a\tb'); d.setData('text/html', '<table></table>'); }
    return !document.querySelector('#input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  }, withText);
  check(!await paste(true), 'cells from Excel are pasted as text'); check(await paste(false), 'a picture is attached');
  await pg.waitForTimeout(500); await pg.evaluate(() => { pending.length = 0; });

  // The answer got done between the reading of the chat and the question for the rest of it.
  await pg.fill('#input', 'first question'); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); await pg.waitForFunction(() => !state.busy); await pg.waitForTimeout(400);
  const id = await pg.evaluate(() => state.current.id);
  await pg.evaluate(() => $('new').click()); let first = true;
  await pg.route(u => u.pathname === `/api/chats/${id}`, async r => {
    const a = await r.fetch(), b = await a.json(); if (first) { first = false; b.running = true; b.liveFrom = b.messages[0].id; }
    await r.fulfill({ response: a, json: b });
  });
  await pg.evaluate(i => pickChat(i), id); await pg.waitForTimeout(1500);
  check(!first && await pg.locator('.msg.ai').count() === 1 && !await pg.evaluate(() => state.busy), 'a chat whose answer got done meanwhile shows it');
  await pg.unroute(() => true).catch(() => {});

  // A chat that cannot be opened says so.
  await pg.evaluate(() => pickChat('nothere')); check(/Could not open the chat/.test(await hint()), 'a chat that is gone: ' + await hint());

  // A file shown twice at once stands there once.
  const frames = await pg.evaluate(async () => {
    const real = window.previewId; let n = 0; window.previewId = async s => { const r = await real(s); await new Promise(f => setTimeout(f, n++ ? 10 : 150)); return r; };
    const c = previewCard({ html: '<h1>Hi</h1>' }, 'Page'); document.body.append(c); await new Promise(f => setTimeout(f, 20));
    c.querySelector('[title*="eload"], [title*="gain"]')?.click(); await new Promise(f => setTimeout(f, 600)); window.previewId = real;
    const k = c.querySelectorAll('iframe').length; c.remove(); return k;
  });
  check(frames === 1, `a page loaded twice at once stands there once (${frames})`);

  // The microphone is asked for once, however often it is clicked.
  const asked = await pg.evaluate(async () => {
    let n = 0; navigator.mediaDevices.getUserMedia = () => { n++; return new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('no'), { name: 'NotFoundError' })), 100)); };
    startRecording(); startRecording(); await new Promise(f => setTimeout(f, 300)); const k = n; startRecording(); await new Promise(f => setTimeout(f, 300)); return [k, n - k];
  });
  check(asked[0] === 1 && asked[1] === 1, `the microphone is asked for once, and again later (${asked})`);

  check(!errs.length, 'no errors in the window ' + errs.join(' | '));
  await browser.close(); for (const k of kids) k.kill();
  console.log(bad ? `${bad} failed (log: ${dir}/log)` : 't179 window ui passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); for (const k of kids) k.kill(); process.exit(1); });
