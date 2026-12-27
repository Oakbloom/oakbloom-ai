// 2.195 in the real Core and page: chats in projects make their files in the project's own folder, show and open them, and the
// project has a button to that folder.  node test-setup/t195_projects_ui.js   (OUT=folder for pictures)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process'), { chromium } = require('playwright');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oak195u-'))), HOME = path.join(T, 'home'), DOCS = path.join(HOME, 'Documents'), OAK = path.join(DOCS, 'Oakbloom'), OUT = process.env.OUT || T, BIN = path.join(T, 'bin'), OPENED = path.join(T, 'opened');
for (const d of [DOCS, path.join(T, 'data'), BIN, OUT]) fs.mkdirSync(d, { recursive: true });
for (const n of ['xdg-open', 'gio', 'gdbus']) fs.writeFileSync(path.join(BIN, n), `#!/bin/sh\n[ "$1" = trash ] && exec /usr/bin/gio "$@"\necho "$@" >> ${OPENED}\n`, { mode: 0o755 });
const K = 'a'.repeat(64), PORT = 3195, EP = 9995, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: path.join(HOME, 'share'), PATH: `${BIN}:${process.env.PATH}`, OAK_PODMAN: '/nonexistent', OAK_DOCS: DOCS, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1', OAK_REQS: path.join(T, 'reqs.jsonl') };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true, workspaceKind: 'light' }));
// Python for the light workspace counts as installed (nothing here runs it).
const P = require('../app/core/lib/lightws').PYODIDE, pd = path.join(T, 'light/pyodide', P.version); fs.mkdirSync(pd, { recursive: true }); for (const f of P.files) fs.writeFileSync(path.join(pd, f), '{"packages":{}}'); fs.mkdirSync(path.join(OAK, 'Workspace'), { recursive: true });
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.log'), 'utf8').slice(-1500), fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const steps = list => 'pc test please\n' + list.map(x => JSON.stringify(x)).join('\n');
const page = t => `<!doctype html><link rel="stylesheet" href="s.css"><h1>${t}</h1>`;
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), pg = await (await b.newContext({ viewport: { width: 1100, height: 860 }, colorScheme: process.env.SCHEME || 'light', deviceScaleFactor: 2 })).newPage(); pg.setDefaultTimeout(15000); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
  await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
  const api = (p, o) => pg.evaluate(([p, o]) => getJson(p, o), [p, o]), has = f => fs.existsSync(path.join(OAK, f)), text = f => fs.readFileSync(path.join(OAK, f), 'utf8');
  const project = name => api('/api/projects', { method: 'POST', body: JSON.stringify({ name }) });
  const G = await project('Games'), W = await project('Web: site'); assert(!(await api(`/api/projects/${G.id}`)).folder, 'no folder before something is made');
  const chatIn = async pid => { const c = await api('/api/chats', { method: 'POST', body: JSON.stringify({ project: pid }) }); await pg.evaluate(async id => { await loadChats(); await openChat(id); }, c.id); return c.id; };
  const say = async (list, n = 1) => { await pg.fill('#input', steps(list)); await pg.keyboard.press('Enter'); await pg.waitForFunction(n => (document.querySelector('#messages, main').innerText.match(/PC-OK/g) || []).length >= n, n, { timeout: 30000 }); };
  // ordinary chats
  const one = await chatIn(G.id); await say([['use_workspace', {}], ['write_file', { path: 's.css', content: 'h1{color:red}' }], ['write_file', { path: 'index.html', content: page('Tetris') }]]);
  assert(text('Projects/Games/index.html').includes('Tetris') && !has('Workspace/index.html'));
  const frame = pg.frameLocator('iframe[sandbox]').first(); await frame.getByText('Tetris').waitFor(); assert.strictEqual(await frame.locator('h1').evaluate(e => getComputedStyle(e).color), 'rgb(255, 0, 0)', 'a file next to the page');
  await pg.locator('iframe[sandbox]').first().scrollIntoViewIfNeeded(); await pg.waitForTimeout(400); await pg.screenshot({ path: `${OUT}/chat.png` });
  await chatIn(W.id); await say([['use_workspace', {}], ['write_file', { path: 'index.html', content: page('Shop') }]]); assert(text('Projects/Web site/index.html').includes('Shop') && text('Projects/Games/index.html').includes('Tetris'));
  await chatIn(null); await say([['use_workspace', {}], ['write_file', { path: 'index.html', content: page('Loose') }]]); assert(text('Workspace/index.html').includes('Loose'));
  // renamed, and moved out of its project: it goes on where its files are, also after a new start of the page
  await api(`/api/projects/${G.id}`, { method: 'PATCH', body: JSON.stringify({ name: 'Old games' }) }); await api(`/api/chats/${one}`, { method: 'PATCH', body: JSON.stringify({ project: null }) });
  await pg.reload(); await pg.waitForFunction(() => document.getElementById('model').value); await pg.evaluate(id => openChat(id), one); await pg.frameLocator('iframe[sandbox]').first().getByText('Tetris').waitFor();
  await say([['edit_file', { path: 'index.html', old_text: 'Tetris', new_text: 'Tetris 3D' }]], 2); assert(text('Projects/Games/index.html').includes('Tetris 3D'));
  await pg.click('#files-btn'); assert(/Projects\/Games/.test(await pg.locator('.file-list').innerText())); await pg.screenshot({ path: `${OUT}/files.png` });
  await pg.locator('.file-list').getByText('Show in folder').first().click(); await pg.waitForTimeout(600); assert(/Projects\/Games/.test(fs.readFileSync(OPENED, 'utf8')), 'Show in folder');
  // "This computer" in the same project
  const pc = await chatIn(G.id); await api(`/api/chats/${pc}`, { method: 'PATCH', body: JSON.stringify({ computer: true }) }); await pg.evaluate(id => openChat(id), pc);
  await pg.fill('#input', steps([['write_file', { path: 'snake/a.txt', content: 'x' }]])); await pg.keyboard.press('Enter'); const card = pg.locator('.pc-ask'); await card.waitFor(); assert(/Projects\/Games\/snake\/a\.txt/.test(await card.innerText())); await card.getByText('Allow', { exact: true }).click();
  await pg.waitForFunction(() => /PC-OK/.test(document.body.innerText)); assert(has('Projects/Games/snake/a.txt'));
  // the project's own button
  await pg.evaluate(id => openProject(id), G.id); fs.rmSync(OPENED, { force: true }); assert(await pg.locator('#pd-folder').isVisible()); await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/project.png` }); await pg.click('#pd-folder'); await pg.waitForTimeout(600); assert(/Projects\/Games/.test(fs.readFileSync(OPENED, 'utf8')));
  // the project goes, with its files
  const gone = await api(`/api/projects/${G.id}?chats=delete&files=trash`, { method: 'DELETE' }); assert.strictEqual(gone.trashed, 1, JSON.stringify(gone)); assert(!has('Projects/Games/snake') && has('Projects/Games/index.html') && has('Projects/Web site/index.html'), 'the chat that was moved out keeps its file');
  await api(`/api/chats/${one}?files=trash`, { method: 'DELETE' }); await pg.waitForTimeout(500); assert(!has('Projects/Games') && has('Workspace/index.html'), 'and the empty folder goes with the last one');
  assert.deepStrictEqual(errs, []); console.log('T195 PROJECTS UI PASSED'); await b.close(); end(0);
})().catch(e => { console.error(e); end(1); });
