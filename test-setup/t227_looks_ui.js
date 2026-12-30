// 2.212 every screen in both looks, light and dark: each corner on the page is one the look has (Windows 3, 4 and 8 px, GNOME 6, 8, 9, 12 and 14 px and pills),
// a button has a line on Windows and none on GNOME, and pictures of all of them side by side can be looked at before a release. About a minute.
//   node test-setup/t227_looks_ui.js   (SHOTS=folder for the pictures)
'use strict';
const { chromium } = require('playwright'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oak227-'))), HOME = path.join(T, 'home'), DOCS = path.join(HOME, 'Documents'), OUT = process.env.SHOTS, CORE = 3227, EP = 9927, K = 'a'.repeat(64), G = 1024 ** 3;
for (const d of [path.join(DOCS, 'Oakbloom/Workspace'), path.join(T, 'data'), ...(OUT ? [OUT] : [])]) fs.mkdirSync(d, { recursive: true });
const gpu = { name: 'Test card', vendor: 'intel', vram: 11.3 * G }; fs.writeFileSync(path.join(T, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
fs.writeFileSync(path.join(T, 'data/settings.json'), JSON.stringify({ welcomed: true, workspaceKind: 'light' }));
const P = require('../app/core/lib/lightws').PYODIDE, pd = path.join(T, 'light/pyodide', P.version); fs.mkdirSync(pd, { recursive: true }); for (const f of P.files) fs.writeFileSync(path.join(pd, f), '{"packages":{}}');
const env = { ...process.env, HOME, XDG_DATA_HOME: path.join(HOME, 'share'), OAK_PODMAN: '/nonexistent', OAK_DOCS: DOCS, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: CORE, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: require('../app/core/lib/setup').MODEL.id, FRESH: '1', OAK_TEST_HARDWARE: path.join(T, 'hw.json'), OAK_REQS: path.join(T, 'reqs.jsonl') };
const log = fs.openSync(path.join(T, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] };
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], io), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(__dirname, '../app/core/core.js')], io)];
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
const UA = { windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0' };
const CORNERS = { windows: [0, 3, 4, 8], gnome: [0, 6, 8, 9, 12, 14, 999] };
// Parts that need a program, a model or a long job to show, with the classes app.js gives them.
const RARE = `<div class="msg ai"><div class="player"><button class="player-play"></button><input class="player-at" type="range"><span class="player-time">0:12 / 1:40</span></div><div class="pic-actions"><button class="pic-btn">Save</button><button class="pic-btn">Open</button></div>
<div class="approve-card"><div class="approve-q">Let the model save todo.html?</div><div class="pc-what">dnf install blender</div><div class="actions-row approve-actions"><button class="btn-main">Allow</button><button class="btn-quiet">No</button></div></div>
<div class="window-note"><span class="dot"></span>Working in your own SolidCraft window</div><div class="p3-bar"><div class="p3-seg"><button aria-pressed="true">Part</button><button aria-pressed="false">Scan</button></div><div class="p3-views"><button>Front</button><button aria-pressed="true">Top</button></div></div>
<div class="live-foot"><span class="live-when">Now</span><button>Follow</button></div><div class="web-bar"><button class="web-ico">‹</button><input class="web-addr" value="example.com"></div><div class="voice-list"><div class="voice-row"><span class="voice-name">Anna</span><button class="btn-quiet small-btn voice-test">Listen</button></div></div>
<div class="files"><div class="file"><span class="file-name">plan.pdf</span></div></div><button class="act act-label">Continue</button> <span class="badge">New</span></div>`;
const measure = () => [...document.querySelectorAll('body *')].filter(e => !e.closest('svg') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map(e => { const c = getComputedStyle(e); return { name: (e.className ? '.' + [...e.classList].join('.') : e.id ? '#' + e.id : e.tagName) , r: c.borderRadius, h: e.getBoundingClientRect().height, line: c.borderTopWidth, button: e.matches('.btn-quiet, .files-btn, .pic-btn, .doc-folder, .tools-btn, .lib-kind, .live-foot button'), small: e.matches('.doc-icon, .switch, [type=checkbox], [type=radio], .bar, .bar *, .m-bar, .m-bar *, .ij-bar, .ij-bar *, .player-at, .cm-line') }; });

(async () => {
  for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${CORE}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 200)); }
  const b = await chromium.launch(), errs = [];
  const open = async (look, scheme) => { const pg = await (await b.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: scheme, ...(UA[look] ? { userAgent: UA[look] } : {}) })).newPage(); pg.setDefaultTimeout(12000); pg.on('pageerror', e => errs.push(e.message)); await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value); return pg; };
  const first = await open('gnome', 'light'), api = (p, o) => first.evaluate(([p, o]) => getJson(p, o), [p, o]);
  const say = async (title, words, list) => {
    await first.fill('#input', [words + ' (pc test)', ...list.map(x => JSON.stringify(x))].join('\n')); await first.keyboard.press('Enter'); await first.waitForFunction(() => state.busy); await first.waitForFunction(() => !state.busy, null, { timeout: 30000 }); await first.waitForTimeout(200);
    const id = await first.evaluate(() => state.current.id); await api(`/api/chats/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) }); return id;
  };
  const page = h => `<!DOCTYPE html><html><head><title>To-do list</title></head><body><h1>${h}</h1><script>localStorage.b = 1</script></body></html>`;
  await say('A trip', 'Plan a trip', []); await first.evaluate(() => newChat());
  const main = await say('Things to do', 'Make a to-do list and an offer', [['use_workspace', {}], ['write_file', { path: 'todo.html', content: page('To do') }], ['create_document', { path: 'offer.docx', markdown: '# Offer\n\nA new roof.' }]]);
  await say('Things to do', 'Change the heading', [['edit_file', { path: 'todo.html', old_text: 'To do</h1>', new_text: 'Today</h1>' }]]);
  await api('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'Shed', instructions: 'Be brief' }) }); await first.context().close();

  const run = async (look, scheme) => {
    const pg = await open(look, scheme), wrong = new Map(), lines = new Set(); let n = 0;
    const snap = async name => {
      await pg.waitForTimeout(300); n++; if (OUT) await pg.screenshot({ path: path.join(OUT, `${name}_${look}_${scheme}.png`) });
      for (const e of await pg.evaluate(measure)) {
        if (e.button) lines.add(`${e.name} ${parseFloat(e.line) > 0}`);
        if (!e.small && !/%/.test(e.r)) for (const v of e.r.split(' ')) if (!CORNERS[look].includes(parseFloat(v)) && !(e.h <= 8)) wrong.set(`${e.name} ${e.r}`, name);
      }
    };
    const more = async (row, item) => { await row.hover(); await row.locator('.more').click(); if (item) await pg.locator('.cm-item', { hasText: item }).click(); }, shut = () => pg.evaluate(() => closeChatMenu()), menuRow = () => pg.locator('.cm-item').nth(1).hover();
    await snap('new');
    await pg.evaluate(id => openChat(id), main); await pg.waitForSelector('#log .preview'); await pg.waitForTimeout(400); await snap('chat');
    await more(pg.locator('nav .chat:not(.project)').first()); await menuRow(); await snap('menu-chat'); await shut();
    await pg.click('#tools'); await pg.locator('.tool-item').nth(1).hover(); await snap('menu-tools'); await pg.click('#guide-item'); await pg.waitForSelector('.gd-foot'); await snap('guide'); await pg.click('#panel-close');
    await pg.click('#files-btn'); await snap('files'); await pg.click('#panel-close');
    await pg.locator('#log .pv-btn:visible', { hasText: 'Versions' }).last().click(); await pg.waitForSelector('.ver-bar'); await snap('versions'); await pg.click('#panel-close');
    await pg.click('#new-project'); await pg.waitForSelector('#pd-name'); await pg.focus('#pd-name'); await snap('project');
    if (look === 'windows') check(await pg.evaluate(() => { const c = getComputedStyle(document.getElementById('pd-name')); return c.boxShadow.startsWith(c.borderBottomColor); }), `${look}, ${scheme}: the line under a text box you type in is one colour`); await pg.keyboard.press('Escape'); await pg.evaluate(() => document.querySelectorAll('.dialog-back').forEach(d => { d.hidden = true; }));
    await more(pg.locator('nav .chat:not(.project)').first(), 'Select'); await snap('select'); await pg.click('#sel-cancel');
    await pg.evaluate(h => { document.getElementById('log').innerHTML = h; }, RARE); await snap('rare');
    await pg.click('#lib-row'); await pg.waitForSelector('.lib-card'); await snap('library'); await more(pg.locator('.lib-card').first()); await menuRow(); await snap('menu-library'); await shut();
    await pg.click('#open-setup'); for (const tab of await pg.locator('#setup-tabs [data-tab]').evaluateAll(l => l.map(x => x.dataset.tab))) { await pg.click(`#setup-tabs [data-tab="${tab}"]`); await snap(`setup-${tab}`); if (tab === 'pictures') { await pg.locator('.gd-how').first().click(); await snap('guide-how'); await pg.keyboard.press('Escape'); } }
    await pg.click('#close-setup'); await pg.evaluate(() => { document.getElementById('welcome').hidden = false; }); await snap('welcome');
    check(!wrong.size, `${look}, ${scheme}: every corner on ${n} screens is one of the look's ${[...wrong].slice(0, 8).map(([k, v]) => `${v}: ${k}`).join('; ')}`);
    const want = look === 'windows', off = [...lines].filter(l => !l.endsWith(String(want))); check(lines.size > 5 && !off.length, `${look}, ${scheme}: buttons ${want ? 'have a line' : 'are flat'} ${off.join('; ')}`);
    await pg.context().close();
  };
  await Promise.all(['windows', 'gnome'].flatMap(l => ['light', 'dark'].map(s => run(l, s))));
  check(!errs.length, `no errors in the window ${errs.join(' | ')}`); await b.close();
})().catch(e => { console.error(e); bad++; }).finally(() => { kids.forEach(k => k.kill('SIGKILL')); if (bad) console.log(fs.readFileSync(path.join(T, 'log'), 'utf8').slice(-1500)); fs.rmSync(T, { recursive: true, force: true }); console.log(bad ? `${bad} FAILED` : 't227 looks ui passed'); process.exit(bad ? 1 : 0); });
