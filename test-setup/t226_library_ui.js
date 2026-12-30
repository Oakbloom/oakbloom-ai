// 2.210 in the real Core and window: a page keeps what it saves (also after a new start of Oakbloom), its earlier versions can be looked at and
// taken back, and the Library lists everything made.   node test-setup/t226_library_ui.js   (OUT=folder for pictures in light and dark)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process'), { chromium } = require('playwright');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oak226u-'))), HOME = path.join(T, 'home'), DOCS = path.join(HOME, 'Documents'), WS = path.join(DOCS, 'Oakbloom', 'Workspace'), OUT = process.env.OUT || T, BIN = path.join(T, 'bin'), OPENED = path.join(T, 'opened');
for (const d of [WS, path.join(T, 'data'), BIN, OUT]) fs.mkdirSync(d, { recursive: true });
for (const n of ['xdg-open', 'gio', 'gdbus']) fs.writeFileSync(path.join(BIN, n), `#!/bin/sh\necho "$@" >> ${OPENED}\n`, { mode: 0o755 });
const K = 'a'.repeat(64), PORT = 3226, EP = 9926, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: path.join(HOME, 'share'), PATH: `${BIN}:${process.env.PATH}`, OAK_PODMAN: '/nonexistent', OAK_DOCS: DOCS, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1', OAK_REQS: path.join(T, 'reqs.jsonl') };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true, workspaceKind: 'light' }));
const P = require('../app/core/lib/lightws').PYODIDE, pd = path.join(T, 'light/pyodide', P.version); fs.mkdirSync(pd, { recursive: true }); for (const f of P.files) fs.writeFileSync(path.join(pd, f), '{"packages":{}}');
const io = () => ['ignore', fs.openSync(path.join(T, 'core.log'), 'a'), fs.openSync(path.join(T, 'core.err'), 'a')], startCore = () => spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(__dirname, '../app/core/core.js')], { env, stdio: io() });
const fake = spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }); let core = startCore();
const end = code => { core.kill('SIGKILL'); fake.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.log'), 'utf8').slice(-1500), fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const up = async () => { for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) return; await new Promise(r => setTimeout(r, 200)); } };
const css = 'body{font:16px system-ui;margin:0;padding:28px;background:#eef4f0;color:#1d2b24}h1{margin:0 0 14px}input{font:inherit;padding:8px 10px;border:1px solid #b9cbc1;border-radius:8px}button{font:inherit;padding:8px 14px;border:0;border-radius:8px;background:#2f6b4f;color:#fff}li{margin:8px 0}';
const todo = h => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>To-do list</title><link rel="stylesheet" href="todo.css"></head><body><h1>${h}</h1><form id="f"><input id="i" placeholder="What to do"> <button>Add</button></form><ul id="u"></ul>
<script>let l = JSON.parse(localStorage.getItem('todo') || '[]'); const draw = () => { u.innerHTML = ''; for (const t of l) { const e = document.createElement('li'); e.textContent = t; u.append(e); } };
f.onsubmit = e => { e.preventDefault(); l.push(i.value); i.value = ''; localStorage.setItem('todo', JSON.stringify(l)); draw(); }; draw();</script></body></html>`;
const game = '<!DOCTYPE html><html><head><title>Snake</title></head><body><button id="b" onclick="localStorage.best = +(localStorage.best || 0) + 1; location.reload()">Win</button> <b id="s"></b><i id="m"></i><script>s.textContent = localStorage.best || 0; m.textContent = document.compatMode</script></body></html>';
const spy = '<!DOCTYPE html><html><head><title>Spy</title></head><body><p id="o">…</p><script>(async () => { const r = []; try { r.push(parent.document.title); } catch { r.push("no window"); } r.push(await fetch("/api/chats").then(x => x.status, () => "blocked")); parent.postMessage({ oakSave: [["todo", "[]"]], page: "ws:todo.html", id: "x", used: true }, "*"); o.textContent = r.join(" "); })()</script></body></html>';
const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#dbe9f4"/><path d="M60 110 160 40l100 70v60H60z" fill="#b7472a"/><rect x="140" y="120" width="40" height="50" fill="#fff"/></svg>';

(async () => {
  await up();
  const b = await chromium.launch(), pg = await (await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, ...(process.env.LOOK === 'windows' ? { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36' } : {}) })).newPage(); pg.setDefaultTimeout(15000); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  const go = async () => { await pg.goto(`http://127.0.0.1:${PORT}/?${Date.now()}#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 }); };
  await go();
  const api = (p, o) => pg.evaluate(([p, o]) => getJson(p, o), [p, o]), file = f => fs.readFileSync(path.join(WS, f), 'utf8'), ok = t => console.log('ok  ', t);
  const both = async n => { for (const t of ['light', 'dark']) { await pg.evaluate(x => applyTheme(x), t); await pg.waitForTimeout(200); await pg.screenshot({ path: path.join(OUT, `${n}-${t}.png`) }); } await pg.evaluate(() => applyTheme('light')); };
  let called = ''; const chat = async title => { called = title; await pg.evaluate(() => { Library.close(); newChat(); }); const c = await api('/api/chats', { method: 'POST', body: '{}' }); await api(`/api/chats/${c.id}`, { method: 'PATCH', body: JSON.stringify({ title }) }); await pg.evaluate(id => openChat(id), c.id); return c.id; };
  const say = async (words, list, n = 1, answer = '') => { await pg.fill('#input', [words + ' (pc test)', ...list.map(x => JSON.stringify(x)), ...(answer ? [JSON.stringify({ answer })] : [])].join('\n')); await pg.keyboard.press('Enter'); await pg.waitForFunction(n => (document.querySelector('#log').innerText.match(/PC-OK/g) || []).length >= n && !state.busy, n, { timeout: 30000 }); await pg.waitForTimeout(400); await pg.evaluate(async t => { await getJson(`/api/chats/${state.current.id}`, { method: 'PATCH', body: JSON.stringify({ title: t }) }); await loadChats(); }, called); };
  const card = (where = '#log') => pg.frameLocator(`${where} iframe[sandbox]`).last(), items = async f => (await f.locator('li').allInnerTexts()).join(',');
  const until = async (fn, want, what) => { let got; for (let i = 0; i < 40; i++) { got = await fn().catch(e => e.message); if (got === want) return ok(what); await pg.waitForTimeout(150); } assert.strictEqual(got, want, what); };

  // ---- saving
  const one = await chat('Things to do');
  await say('Make a to-do list', [['use_workspace', {}], ['write_file', { path: 'todo.html', content: todo('To do') }], ['write_file', { path: 'todo.css', content: css }]]);
  const add = async (f, t) => { await f.locator('#i').fill(t); await f.locator('button').click(); };
  await add(card(), 'Buy milk'); await pg.waitForTimeout(200);
  await pg.locator('#log .pv-btn', { hasText: 'Reload' }).click(); await until(() => items(card()), 'Buy milk', 'what the page saved is there after Reload');
  await pg.locator('#log .pv-btn', { hasText: 'Bigger' }).click(); await until(() => items(card('#panel')), 'Buy milk', 'and in the panel');
  await add(card('#panel'), 'Call Anna'); await until(() => items(card()), 'Buy milk,Call Anna', 'the card in the chat follows what is done in the panel');
  assert(!await pg.locator('.ver-bar').count(), 'one version: nothing to step through');
  await pg.click('#panel-close');
  core.kill('SIGKILL'); await new Promise(r => setTimeout(r, 400)); core = startCore(); await up(); await go(); await pg.evaluate(id => openChat(id), one);
  await until(() => items(card()), 'Buy milk,Call Anna', 'and after a new start of Oakbloom');

  // ---- versions
  assert(!await pg.locator('#log .pv-btn', { hasText: 'Versions' }).isVisible());
  await say('Give it a better heading, and make it warmer', [['edit_file', { path: 'todo.html', old_text: '<h1>To do</h1>', new_text: '<h1>Today</h1>' }], ['write_file', { path: 'todo.css', content: css.replace('#eef4f0', '#fbeee0') }]], 2);
  await until(() => card().locator('h1').innerText(), 'Today', 'the changed page'); await until(() => items(card()), 'Buy milk,Call Anna', 'still has what was saved');
  await pg.locator('#log .pv-btn:visible', { hasText: 'Versions' }).last().click(); await pg.waitForSelector('.ver-bar'); assert(/2\/2[\s\S]*Give it a better heading[\s\S]*In use/.test(await pg.locator('.ver-bar').innerText()), await pg.locator('.ver-bar').innerText());
  await pg.click('.ver-bar [title="Earlier version"]'); await until(() => card('#panel').locator('h1').innerText(), 'To do', 'the earlier version is shown');
  assert(/1\/2[\s\S]*Make a to-do list/.test(await pg.locator('.ver-bar').innerText())); assert.strictEqual(await card('#panel').locator('body').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(238, 244, 240)', 'with the style it had');
  assert(file('todo.html').includes('Today'), 'only looked at'); await add(card('#panel'), 'Not kept'); await pg.waitForTimeout(1200); assert.strictEqual(await items(card()), 'Buy milk,Call Anna'); ok('an earlier version that is looked at changes nothing');
  await both('versions');
  await pg.click('.ver-bar .btn-main'); await until(() => card('#panel').locator('h1').innerText(), 'To do', 'Use this version'); await until(async () => String(file('todo.html').includes('<h1>To do</h1>') && file('todo.css') === css), 'true', 'its files are back, the style too');
  await pg.waitForSelector('.ver-now'); assert(/1\/2[\s\S]*In use/.test(await pg.locator('.ver-bar').innerText()));
  await until(() => card().locator('h1').innerText(), 'To do', 'the chat shows it too');
  await say('Now add a clock', [['edit_file', { path: 'todo.html', old_text: '<h1>To do</h1>', new_text: '<h1>To do, now</h1>' }]], 3);
  const rows = (await api(`/api/chats/${one}`)).messages.filter(m => m.role === 'user'); assert.deepStrictEqual(rows.map(m => (m.data ? m.data.pagesBack : null)), [null, null, ['todo.html']]); ok('the model hears it with the next message, once');
  await until(() => card('#panel').locator('h1').innerText(), 'To do, now', 'the open panel shows the new page'); await until(() => pg.locator('.ver-bar .ver-n').innerText(), '3/3', 'three versions, none lost');
  await pg.click('#panel-close');

  // ---- a game that starts itself again, a page only in an answer, and one that tries to get out
  await chat('Snake game'); await say('Make a snake game', [['use_workspace', {}], ['write_file', { path: 'snake.html', content: game }]]);
  for (const n of ['1', '2', '3']) { await card().locator('#b').click(); await until(() => card().locator('#s').innerText(), n, `a page that loads itself again at once: ${n}`); }
  assert.strictEqual(await card().locator('#m').innerText(), 'CSS1Compat', 'drawn by today\'s rules');
  const two = await chat('A small counter'); await say('A page in the answer', [], 1, 'Here it is:\n\n```html\n' + game.replace('Snake', 'Counter') + '\n```\n\n'); await card().locator('#b').click(); await until(() => card().locator('#s').innerText(), '1', 'a page in an answer saves too');
  await chat('Spy'); await say('Spy', [['use_workspace', {}], ['write_file', { path: 'spy.html', content: spy }], ['write_file', { path: 'house.svg', content: drawing }], ['create_document', { path: 'offer.docx', markdown: '# Offer\n\nA new roof.' }], ['write_file', { path: 'notes.md', content: '# Notes' }]]);
  await until(() => card().locator('#o').innerText().catch(() => pg.frameLocator('#log iframe[sandbox]').first().locator('#o').innerText()), 'no window blocked', 'a page reaches neither the window nor the Core');
  await pg.waitForTimeout(1000);
  await pg.evaluate(id => openChat(id), two); await until(() => card().locator('#s').innerText(), '1', 'and the one in the answer has its own, when the chat is opened again');

  // ---- the Library
  await pg.click('#lib-row'); await pg.waitForSelector('.lib-card'); const names = async () => (await pg.locator('.lib-name').allInnerTexts()).join('|');
  await until(names, 'notes.md|offer.docx|house.svg|Spy|Counter|Snake|To-do list', 'the Library lists everything, newest first'); await pg.waitForTimeout(600); await both('library');
  await pg.locator('.lib-kind', { hasText: 'Pages' }).click(); assert.strictEqual(await names(), 'Spy|Counter|Snake|To-do list'); await pg.fill('#lib-search', 'things'); assert.strictEqual(await names(), 'To-do list'); ok('one kind, and a search by the chat\'s name');
  await pg.locator('.lib-open').click(); await until(() => items(card('#panel')), 'Buy milk,Call Anna', 'a page opens beside the Library, with what it saved: another page could not change that');
  await pg.fill('#lib-search', ''); await pg.locator('.lib-kind', { hasText: 'All' }).click(); await both('library-open'); await pg.click('#panel-close');
  const menu = async (name, what) => { const c = pg.locator('.lib-card', { hasText: name }); await c.locator('.more').click(); if (what) await pg.locator('.cm-item', { hasText: what }).click(); };
  await menu('To-do list'); await both('library-menu'); await pg.locator('.cm-item', { hasText: 'Erase' }).click(); await pg.locator('.cm-item.confirm').click(); await pg.waitForTimeout(300);
  await pg.locator('.lib-open', { hasText: 'To-do list' }).click(); await card('#panel').locator('h1').waitFor(); assert.strictEqual(await items(card('#panel')), ''); ok('Erase what it saved');
  await menu('offer.docx', 'Show in folder'); await pg.waitForTimeout(500); assert(fs.existsSync(OPENED), 'Show in folder');
  await menu('Snake', 'Go to its chat'); await until(() => pg.locator('#title').innerText(), 'Snake game', 'Go to its chat'); assert(await pg.locator('#library').isHidden());
  await pg.click('#lib-row'); await pg.click('#open-setup'); assert(await pg.locator('#library').isHidden() && await pg.locator('#setup').isVisible()); await pg.click('#close-setup'); ok('Setup and the Library take each other\'s place');
  fs.rmSync(path.join(WS, 'spy.html')); await pg.click('#lib-row'); await until(names, 'notes.md|offer.docx|house.svg|Counter|Snake|To-do list', 'a file that is gone is not listed');
  await pg.setViewportSize({ width: 420, height: 800 }); await pg.waitForTimeout(400); assert(await pg.evaluate(() => document.querySelector('#library .setup-body').scrollWidth <= innerWidth)); await both('library-narrow');
  assert.deepStrictEqual(errs, []); await b.close(); console.log('t226 library ui passed'); end(0);
})().catch(e => { console.error(e); end(1); });
