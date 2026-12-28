// 2.184 in the real Core and page: deleting a project, a chat and several chats, with the files made in them.  node test-setup/t184_delete_ui.js   (SHOTS=folder)
const { chromium } = require('playwright'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const OUT = process.env.SHOTS, T = 'a'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak184u-')), core = Number(process.env.PORT0) || 3481, data = path.join(dir, 'data'), docs = path.join(dir, 'Documents'), oak = path.join(docs, 'Oakbloom');
  for (const x of [docs, path.join(data, 'images')]) fs.mkdirSync(x, { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), '{"welcomed":true}');
  const env = { ...process.env, HOME: dir, XDG_DATA_HOME: path.join(dir, 'share'), OAK_DOCS: docs, OAK_ROOT: path.join(dir, 'root'), OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}` };
  const log = fs.openSync(path.join(dir, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] }, llama = spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(core + 100)], io), c = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], io);
  const b = await chromium.launch();
  try {
    for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
    const store = require('../app/core/lib/store').open(data);
    const api = async (p, o) => (await fetch(`http://127.0.0.1:${core}${p}`, { ...o, headers: { Authorization: `Bearer ${T}`, 'X-Oak-Key': T, 'Content-Type': 'application/json' } })).json();
    const open = async scheme => { const pg = await (await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.setDefaultTimeout(8000); await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(500); return pg; };
    let pg = await open('light');
    const shot = async n => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, n + '.png') }); } };
    const picture = async (chat, title) => {
      const id = crypto.randomUUID() + '.png'; fs.copyFileSync(path.join(__dirname, '../app/core/ui/icon.png'), path.join(data, 'images', id));
      await pg.evaluate(([id, t]) => getJson(`/api/made/${id}/show?name=${t}`, { method: 'POST' }), [id, title]);
      store.addMessage(chat, 'tool', 'made', { name: 'make_picture', args: { prompt: title }, ok: true, images: [{ id, type: 'image/png' }] }); store.addMessage(chat, 'assistant', 'Here it is.', {});
      return path.join(oak, 'Pictures', `${title}.png`);
    };
    const chat = (title, project) => { const x = store.createChat(title, null, project); store.addMessage(x.id, 'user', title); return x.id; };
    const file = (id, n) => { const f = path.join(oak, 'Workspace', n); fs.writeFileSync(f, n); store.addMessage(id, 'tool', 'Wrote', { name: 'write_file', args: { path: n }, ok: true, file: n }); return f; };
    const make = async name => { const p = store.createProject(name), one = chat('Paint a red boat', p.id), two = chat('Budget for the summer', p.id); return { p, one, two, files: [await picture(one, `Red boat ${name}`), await picture(one, `Blue boat ${name}`), file(two, `budget-${name}.html`)] }; };
    const there = l => l.filter(f => fs.existsSync(f)).length, names = () => store.listChats().map(x => x.title);
    for (let i = 0; i < 60 && !fs.existsSync(path.join(oak, 'Workspace')); i++) await wait(200); fs.mkdirSync(path.join(oak, 'Workspace'), { recursive: true });
    const own = path.join(oak, 'Pictures/own.png');
    const P = [await make('A'), await make('B'), await make('C')]; fs.writeFileSync(own, 'mine');
    check(P.every(x => there(x.files) === 3), 'the files are there', JSON.stringify(P.map(x => x.files)));
    const ask = async name => { await pg.evaluate(async id => { await loadChats(); await openProject(id); }, P.find(x => x.p.name === name).p.id); await pg.click('#pd-delete'); await pg.locator('#del-dialog').waitFor(); };

    await ask('A'); check(await pg.isChecked('#del-only') && await pg.isDisabled('#del-files'), 'only the project is what happens unless asked for more'); await shot('project-light');
    await pg.keyboard.press('Escape'); check(await pg.locator('#del-dialog').isHidden() && await pg.locator('#proj-dialog').isVisible(), 'Escape closes only the question');
    await pg.click('#pd-delete'); await pg.click('#del-yes'); await pg.locator('#proj-dialog').waitFor({ state: 'hidden' });
    check(!store.getProject(P[0].p.id) && !!store.getChat(P[0].one) && there(P[0].files) === 3, 'only the project: chats and files stay');

    await ask('B'); await pg.check('#del-all'); await pg.click('#del-list summary'); check((await pg.innerText('#del-files-text')).startsWith('Move the 3 files made in them') && await pg.locator('#del-list li').count() === 3, 'says how many, and which', await pg.innerText('#del-files-box')); await shot('project-files-light');
    await pg.click('#del-yes'); await pg.locator('#proj-dialog').waitFor({ state: 'hidden' }); await wait(300);
    check(!store.getProject(P[1].p.id) && !store.getChat(P[1].one) && !there(P[1].files) && fs.existsSync(own), 'project, chats and files went, the user\'s own picture stays'); check(/3 files moved to the trash/.test(await pg.innerText('#hint')), 'and says so', await pg.innerText('#hint')); await shot('done-light');
    check(fs.readdirSync(path.join(dir, 'share/Trash/files')).length === 3, 'they are in the trash');

    await pg.context().close(); pg = await open('dark');
    await ask('C'); await pg.check('#del-all'); await pg.uncheck('#del-files'); await shot('project-dark'); await pg.click('#del-yes'); await pg.locator('#proj-dialog').waitFor({ state: 'hidden' });
    check(!store.getChat(P[2].one) && there(P[2].files) === 3, 'chats without their files');

    // one chat, from its menu
    const menu = async title => { const row = pg.locator('.chat', { hasText: title }).first(); await row.hover(); await row.locator('.more').click(); await pg.locator('.cm-item.danger').click(); };
    await pg.evaluate(() => loadChats()); await menu('Paint a red boat'); await pg.locator('#del-dialog').waitFor(); check(await pg.locator('#del-what').isHidden() && /2 files made in it/.test(await pg.innerText('#del-files-text')), 'a chat with files asks about them'); await shot('chat-dark');
    await pg.click('#del-yes'); await wait(900); check(!store.getChat(P[0].one) && there(P[0].files) === 1, 'the chat and its two pictures went');
    chat('No files here'); await pg.evaluate(() => loadChats()); await menu('No files here'); check(await pg.locator('#del-dialog').isHidden() && await pg.locator('.cm-item.confirm').innerText() === 'Delete this chat?', 'a chat without files asks in the menu, as before'); await pg.locator('.cm-item.confirm').click(); await wait(400); check(!names().includes('No files here'), 'and goes');

    // several
    const many = chat('One more'); file(many, 'more.html'); await pg.evaluate(() => loadChats()); await pg.locator('.chat:not(.project)').first().hover(); await pg.locator('.chat:not(.project) .more').first().click(); await pg.getByText('Select several…').click(); await pg.click('#sel-all'); await pg.click('#sel-del'); await pg.locator('#del-dialog').waitFor(); await shot('several-dark');
    check(/Delete 2 chats\?/.test(await pg.innerText('#del-title')) && /2 files made in them/.test(await pg.innerText('#del-files-text')), 'several chats', await pg.innerText('.del-dialog')); await pg.click('#del-yes'); await wait(900);
    check(!names().length && !fs.existsSync(path.join(oak, 'Workspace/more.html')) && !there(P[0].files), 'all went with their files');
    // a project without chats: one question, no choices
    store.createProject('Empty'); const e = store.listProjects().find(x => x.name === 'Empty'); await pg.evaluate(async id => { await loadChats(); await openProject(id); }, e.id); await pg.click('#pd-delete'); await pg.locator('#del-dialog').waitFor(); check(await pg.locator('#del-what').isHidden() && await pg.locator('#del-files-box').isHidden(), 'an empty project: only yes or no'); await shot('empty-dark'); await pg.click('#del-yes'); await wait(500); check(!store.getProject(e.id), 'and it goes');
  } catch (e) { check(false, 'ran to the end', e.stack); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); }
  finally { await b.close(); c.kill(); llama.kill(); await wait(300); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} FAILED` : '\nT184 DELETE UI PASSED'); process.exit(bad ? 1 : 0);
})();
