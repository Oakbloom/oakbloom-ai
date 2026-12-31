// 2.215 in the real Core and window with the fake engine: the Core is killed in the middle of an answer. After the new start the text is in the
// chat as a stopped answer, and Continue goes on from it, in the window that lost contact too. A new project opens with a new chat in it.
//   node test-setup/t236_halfway_ui.js
'use strict';
const { chromium } = require('playwright'), { spawn } = require('node:child_process'), assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak236-')), CORE = 3236, LLAMA = 9936, K = 'a'.repeat(64), DATA = path.join(dir, 'data');
const wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(DATA); fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ welcomed: true }));
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const up = async p => { for (let i = 0; i < 80; i++) { await wait(150); if (await fetch(`http://127.0.0.1:${p}/`).then(() => true, () => false)) return; } throw new Error(`${p} did not start`); };
const start = () => spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: DATA, OAK_PORT: String(CORE), OAK_TOKEN: K } });
const llama = spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], io); let core = start(), browser;
process.on('exit', () => { llama.kill('SIGKILL'); core.kill('SIGKILL'); });
(async () => {
  await up(LLAMA); await up(CORE);
  browser = await chromium.launch(); const errs = [], pg = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  pg.setDefaultTimeout(15000); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(1000);
  const idle = async () => { await pg.waitForFunction(() => !state.busy, null, { timeout: 40000 }); await pg.waitForTimeout(400); };
  const chat = () => pg.evaluate(async () => (await getJson(`/api/chats/${state.current.id}`)).messages.filter(m => m.role !== 'tool'));
  const half = () => fs.existsSync(path.join(DATA, 'halfway')) ? fs.readdirSync(path.join(DATA, 'halfway')) : [];

  await pg.fill('#input', 'a slow one please'); await pg.keyboard.press('Enter');
  await pg.waitForFunction(() => /word50 /.test(document.querySelector('#log').innerText)); await wait(1600);
  assert.strictEqual(half().length, 1, 'the text so far is on disk');
  core.kill('SIGKILL'); await pg.waitForSelector('text=Lost contact'); await idle();
  core = start(); await up(CORE); await wait(600);
  let last = (await chat()).pop();
  assert(last.role === 'assistant' && last.data.stopped && /^word0 word1 .*word50 /.test(last.content), `the half answer is kept: ${last.role} ${last.content.slice(0, 40)}`);
  assert.strictEqual(half().length, 0, 'nothing is left beside the chats');

  // Continue in the window that lost contact: the kept text and then the rest, no word twice
  await pg.click('.act-label:has-text("Continue")'); await pg.waitForFunction(() => /that is the end/.test(document.querySelector('#log').innerText)); await idle();
  const words = await pg.evaluate(() => (document.querySelector('#log').innerText.match(/word\d+/g) || []).map(w => +w.slice(4)));
  assert(words.length > 60 && words.every((w, i) => w === i), `every word once and in order: ${words.join(' ').slice(-120)}`);
  assert(!await pg.locator('#log >> text=Lost contact').count(), 'the lost contact is gone from the chat');
  await wait(1700); assert.strictEqual(half().length, 0, 'a finished answer leaves no file');

  // Closed in the ordinary way (as before an update) in the middle of an answer: the same, seen when the chat is opened again
  await pg.evaluate(() => newChat()); await pg.fill('#input', 'another slow one'); await pg.keyboard.press('Enter');
  await pg.waitForFunction(() => /word50 /.test(document.querySelector('#log').innerText)); await wait(1600);
  core.kill('SIGTERM'); await pg.waitForSelector('text=Lost contact'); await idle(); core = start(); await up(CORE); await wait(600);
  last = (await chat()).pop(); assert(last.role === 'assistant' && last.data.stopped && /^word0 /.test(last.content), `kept after closing: ${last.role} ${last.content.slice(0, 40)}`);
  await pg.reload(); await pg.waitForTimeout(1000); await pg.click('#chats >> text=another slow one').catch(() => {});

  // A new project: its window closes and a new chat in it is open
  await pg.evaluate(() => newProjectDialog()); await pg.fill('#pd-name', 'Garden'); await pg.click('#pd-save'); await pg.waitForFunction(() => document.querySelector('#proj-dialog').hidden && !state.current);
  await pg.fill('#input', 'hello there'); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.current && state.busy); await idle();
  assert.strictEqual(await pg.evaluate(() => (state.projects.find(p => p.id === state.current.project) || {}).name), 'Garden', 'the next message is in the project');
  assert.deepStrictEqual(errs.filter(e => e !== 'Failed to fetch'), []);   // (asked for while Oakbloom was away)
  await browser.close();
  console.log('t236_halfway_ui: ok'); process.exit(0);
})().catch(async e => { console.error(e, fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-900)); process.exit(1); });
