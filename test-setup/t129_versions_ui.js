// 2.129 clicked through in the real Core with the fake engine: earlier versions (regenerate, edit), a branch, the Thinking
// choice in new chats, a new project closed without Save, and the keyboard shortcuts. Starts its own Core and engine.
//   node test-setup/t129_versions_ui.js   (SHOTS=folder for screenshots in light and dark)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak129-ui-')), OUT = process.env.SHOTS || dir, CORE = 3129, LLAMA = 9929, K = 'a'.repeat(64);
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
fs.mkdirSync(path.join(dir, 'data')); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const kids = [spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], { ...io, env: { ...process.env, OAK_REQS: path.join(dir, 'reqs.jsonl') } }),
  spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(CORE), OAK_TOKEN: K } })];

(async () => {
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${LLAMA}/health`); await fetch(`http://127.0.0.1:${CORE}/`); break; } catch { /* not yet */ } }
  const browser = await chromium.launch(), errs = [];
  const pg = await (await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 })).newPage();
  pg.setDefaultTimeout(8000); pg.on('pageerror', e => errs.push(e.message));
  const load = async () => { await pg.goto('about:blank'); await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(1200); };
  await load();
  const idle = async () => { await pg.waitForFunction(() => !state.busy); await pg.waitForTimeout(400); };
  const send = async t => { await pg.fill('#input', t); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); await idle(); };
  const users = () => pg.evaluate(() => [...document.querySelectorAll('#log .msg.user .body')].map(b => b.innerText).join('|'));
  const vers = () => pg.evaluate(() => [...document.querySelectorAll('#log .ver-n')].map(b => b.innerText + (b.closest('.msg.user') ? ' user' : ' answer')).join(','));
  const both = async n => { for (const t of ['light', 'dark']) { await pg.evaluate(x => applyTheme(x), t); await pg.waitForTimeout(150); await pg.screenshot({ path: path.join(OUT, `${n}_${t}.png`) }); } await pg.evaluate(() => applyTheme('system')); };

  await send('first question'); await send('second question');
  check(await vers() === '', 'no version numbers in a plain chat');
  await pg.locator('.msg.ai').last().locator('[title="Regenerate answer"]').click(); await pg.waitForFunction(() => state.busy); await idle();
  check(await vers() === '2/2 answer', `after Regenerate: ${await vers()}`);
  await pg.click('[title="Earlier version"]'); await pg.waitForTimeout(500);
  check(await vers() === '1/2 answer', 'back to the first answer');

  // Arrow up edits the last message; the first message is edited with its button.
  await pg.click('#input'); await pg.keyboard.press('ArrowUp');
  check(await pg.locator('.msg.user').last().locator('.edit-input').inputValue() === 'second question', 'arrow up opens the last message'); await pg.keyboard.press('Escape');
  await pg.locator('.msg.user').first().hover(); await pg.locator('.msg.user').first().locator('[title="Edit message"]').click();
  await pg.fill('.edit-input', 'another question'); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); await idle();
  check(await users() === 'another question' && await vers() === '2/2 user', `after an edit: ${await users()} ${await vers()}`);
  await both('edited');
  await pg.click('[title="Earlier version"]'); await pg.waitForTimeout(500);
  check(await users() === 'first question|second question' && await vers() === '1/2 user,1/2 answer', `the first version, with its own versions: ${await vers()}`);
  await both('versions');
  await load(); await pg.locator('#chats .chat .name').first().click(); await pg.waitForTimeout(500);
  check(await vers() === '1/2 user,1/2 answer', 'the same after a restart of the window');

  // A branch from the first answer.
  const first = await pg.evaluate(() => state.current.id);
  await pg.locator('.msg.ai').first().locator('[title="Go on from here in a new chat"]').click(); await pg.waitForFunction(id => state.current.id !== id, first); await pg.waitForTimeout(400);
  check(await users() === 'first question' && /^Branch: /.test(await pg.innerText('#title')) && await vers() === '', 'a branch holds the chat up to that answer');
  await send('a new direction'); check(await users() === 'first question|a new direction', 'and goes on by itself');
  await pg.evaluate(id => openChat(id), first); await pg.waitForTimeout(400); check(await users() === 'first question|second question', 'the first chat is as it was');

  // Thinking stays as it was chosen, in the next chat and after a restart; a chat keeps its own.
  await pg.evaluate(() => setThinking('off')); await pg.waitForTimeout(200); await pg.keyboard.press('Control+Shift+O'); await pg.waitForTimeout(300);
  check(await pg.evaluate(() => !state.current && state.thinking) === 'off', 'Ctrl+Shift+O: a new chat, with the last Thinking choice'); await load();
  check(await pg.evaluate(() => state.thinking) === 'off', 'also after a restart of the window'); await pg.evaluate(() => setThinking('default'));
  await pg.evaluate(id => openChat(id), first); await pg.waitForTimeout(400); check(await pg.evaluate(() => state.thinking) === 'off', 'the older chat keeps its own');

  // Projects.
  const projects = () => pg.evaluate(async () => (await getJson('/api/projects')).map(p => p.name).join());
  await pg.click('#new-project'); await pg.click('#pd-close'); await pg.waitForTimeout(300); check(await projects() === '', 'New project, Close: no project');
  await pg.click('#new-project'); await pg.setInputFiles('#pd-file', { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') }); await pg.locator('.pd-fname', { hasText: 'plan.txt' }).waitFor();
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(400); check(await projects() === '', 'a file added, then Escape: no project');
  await pg.click('#new-project'); await pg.fill('#pd-name', 'Shed'); await pg.setInputFiles('#pd-file', { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('plan') }); await pg.locator('.pd-fname', { hasText: 'plan.txt' }).waitFor();
  check(await pg.inputValue('#pd-name') === 'Shed' && await pg.locator('#pd-delete').isHidden(), 'adding a file keeps what was typed'); await pg.click('#pd-save'); await pg.waitForTimeout(400);
  check(await projects() === 'Shed', 'Save makes it');
  await pg.locator('#chats .chat').filter({ hasNot: pg.locator('.group') }).last().hover(); await pg.locator('#chats .chat .more').last().click(); await pg.click('text=Move to project…'); await pg.click('text=+ New project…');
  await pg.fill('#pd-name', 'Boat'); await pg.click('#pd-save'); await pg.waitForTimeout(500);
  check(await projects() === 'Boat,Shed' && await pg.evaluate(async () => (await getJson('/api/projects')).find(p => p.name === 'Boat').chats) === 1, 'a chat moved to a new project');

  // The other shortcuts.
  await pg.keyboard.press('Control+/'); await pg.waitForTimeout(400); check(await pg.locator('#keys-card').isVisible(), 'Ctrl+/ shows the shortcuts'); await both('shortcuts');
  await pg.keyboard.press('Control+,'); check(await pg.locator('#setup').isHidden(), 'Ctrl+, leaves Setup'); await pg.keyboard.press('Control+,'); check(await pg.locator('#setup').isVisible(), 'and opens it');
  await pg.keyboard.press('Control+k'); check(await pg.evaluate(() => document.activeElement.id) === 'search' && await pg.locator('#setup').isHidden(), 'Ctrl+K: search');
  const chooser = pg.waitForEvent('filechooser'); await pg.keyboard.press('Control+u'); check(!!await chooser, 'Ctrl+U: attach');
  await pg.keyboard.press('Control+Shift+O'); await pg.fill('#input', 'ponder this'); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); await pg.waitForTimeout(500);
  await pg.keyboard.press('Control+.'); await idle(); check(await pg.locator('.msg.ai .error').count() === 1, 'Ctrl+. stops the answer');
  check(!errs.length, 'no errors in the window ' + errs.join(' | '));
  await browser.close();
})().catch(e => { console.error(e); bad++; }).finally(() => { kids.forEach(k => k.kill()); console.log(bad ? `${bad} failed (log: ${dir}/log)` : 't129 versions ui passed'); process.exit(bad ? 1 : 0); });
