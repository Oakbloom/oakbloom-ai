// 2.207 clicked through in the real Core with the fake engine: an edited message shows at once that the earlier version is kept, a message
// whose answer was stopped is kept too when it is edited, a refused edit leaves the chat on the screen, and Stop ends a slow lookup of a tool.
//   node test-setup/t208_edit_stop_ui.js   (SHOTS=folder for screenshots in light and dark)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak208-ui-')), OUT = process.env.SHOTS || dir, CORE = 3208, LLAMA = 9908, K = 'a'.repeat(64);
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
fs.mkdirSync(path.join(dir, 'data')); fs.mkdirSync(path.join(dir, 'bin')); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
// A package list that takes its time (a slow network), as dnf and flatpak can.
for (const n of ['dnf', 'flatpak']) fs.writeFileSync(path.join(dir, 'bin', n), '#!/bin/sh\nexec sleep 12\n', { mode: 0o755 });
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const kids = [spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], { ...io, env: { ...process.env, OAK_REQS: path.join(dir, 'reqs.jsonl') } }),
  spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(CORE), OAK_TOKEN: K } })];

(async () => {
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${LLAMA}/health`); await fetch(`http://127.0.0.1:${CORE}/`); break; } catch { /* not yet */ } }
  const browser = await chromium.launch(), errs = [];
  const pg = await (await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 })).newPage();
  pg.setDefaultTimeout(8000); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(1200);
  const idle = async () => { await pg.waitForFunction(() => !state.busy, null, { timeout: 60000 }); await pg.waitForTimeout(400); };
  const send = async t => { await pg.fill('#input', t); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); };
  const users = () => pg.evaluate(() => [...document.querySelectorAll('#log .msg.user .body')].map(b => b.innerText).join('|'));
  const vers = () => pg.evaluate(() => [...document.querySelectorAll('#log .ver-n')].map(b => b.innerText + (b.closest('.msg.user') ? ' user' : ' answer')).join(','));
  const edit = async (n, t) => { const m = pg.locator('.msg.user').nth(n); await m.hover(); await m.locator('[title="Edit message"]').click(); await pg.fill('.edit-input', t); await pg.keyboard.press('Enter'); };
  const both = async n => { for (const t of ['light', 'dark']) { await pg.evaluate(x => applyTheme(x), t); await pg.waitForTimeout(150); await pg.screenshot({ path: path.join(OUT, `${n}_${t}.png`) }); } await pg.evaluate(() => applyTheme('system')); };
  const lookup = 'pc test: a song about tables\n["find_tool", {"query": "songmaker"}]\nwith Songmaker';   // looked up before the first step, and by find_tool
  const stop = async () => { const t = Date.now(); await pg.click('#stop'); await idle(); return Date.now() - t - 400; };

  // Three messages; the middle one is edited, and its answer looks up a tool for a long time.
  for (const t of ['first question', 'second question', 'third question']) { await send(t); await idle(); }
  await edit(1, lookup); await pg.waitForTimeout(1500);
  check((await users()).startsWith('first question|pc test'), `the message before the edited one stays: ${(await users()).slice(0, 40)}`);
  check(await vers() === '2/2 user', `while it answers, the earlier version is shown to be there: "${await vers()}"`);
  await both('while');
  let ms = await stop(); check(ms < 1500, `Stop ends the lookup (${ms} ms)`);
  check(await vers() === '2/2 user' && await pg.locator('text=Continue').count() > 0, `after Stop: ${await vers()}, with Continue`);
  await edit(1, lookup.replace('with Songmaker', 'about a songmaker')); await pg.waitForSelector('text=Looking up tools', { timeout: 30000 }); await pg.waitForTimeout(600); await both('lookup');
  ms = await stop(); check(ms < 1500, `Stop ends the model's own lookup (${ms} ms)`); await pg.click('[title="Earlier version"]'); await pg.waitForTimeout(500);
  await pg.click('[title="Earlier version"]'); await pg.waitForTimeout(500);
  check(await users() === 'first question|second question|third question', `the earlier version is whole: ${await users()}`);

  // A message whose answer was stopped before a word of it, then edited: the first text is kept.
  await pg.evaluate(() => newChat()); await send('[slow] a long text I wrote'); await stop();
  await edit(0, 'a shorter text'); await idle();
  check(await vers() === '2/2 user', `a message with a stopped answer: ${await vers()}`);
  if (await vers()) { await pg.click('[title="Earlier version"]'); await pg.waitForTimeout(500); check(await users() === '[slow] a long text I wrote', `its text is back: ${await users()}`); }

  // An edit that is refused leaves everything on the screen.
  await pg.evaluate(() => newChat()); for (const t of ['one', 'two']) { await send(t); await idle(); }
  await pg.route('**/edit', r => r.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"Oakbloom is moving its files to another folder."}' }));
  await edit(0, 'one, changed'); await idle(); await pg.waitForTimeout(500);
  check(await users() === 'one|two', `after a refused edit: ${await users()}`);
  check(/moving its files/.test(await pg.innerText('body')), 'and the reason is said'); await both('refused');
  await pg.unroute('**/edit');
  check(!errs.length, `no errors in the page ${errs.join('; ')}`);
  await browser.close();
})().catch(e => { console.error(e); bad++; }).finally(() => { for (const k of kids) k.kill(); console.log(bad ? `${bad} failed` : 't208 edit and stop ui passed', dir); process.exit(bad ? 1 : 0); });
