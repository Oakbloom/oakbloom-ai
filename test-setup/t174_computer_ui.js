// 2.174 "This computer" in the window: switched on for one chat, a card for each change, yes and no, a stopped step, the
// Setup card. Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t174_computer_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't174ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..');
fs.mkdirSync(OUT, { recursive: true }); const HOME = path.join(T, 'home'); fs.mkdirSync(HOME); fs.mkdirSync(path.join(T, 'data'));
const K = 'a'.repeat(64), PORT = 3174, EP = 9974, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1', OAK_REQS: path.join(T, 'reqs.jsonl') };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const steps = list => 'pc test please\n' + list.map(x => JSON.stringify(x)).join('\n');
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  await Promise.all(['light', 'dark'].map(async scheme => {
    const pg = await (await b.newContext({ viewport: { width: 1100, height: 860 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    assert(!(await pg.locator('#pc').isChecked()), 'a new chat starts without it');
    await pg.click('#tools'); await pg.click('#pc-toggle'); await pg.screenshot({ path: `${OUT}/tools-${scheme}.png` }); await pg.keyboard.press('Escape');
    assert(/This computer/.test(await pg.locator('#chips').innerText()));
    const conf = path.join(HOME, `${scheme}.conf`); fs.writeFileSync(conf, 'color=1\nsize=2\nlast=3\n');
    await pg.fill('#input', steps([['run_command', { command: 'uname -s' }], ['run_command', { command: `echo made > ~/made-${scheme} && rm -rf ~/old-${scheme}` }], ['edit_file', { path: conf, old_text: 'size=2', new_text: 'size=5' }], ['run_command', { command: `touch ~/never-${scheme}` }]]));
    await pg.keyboard.press('Enter');
    const card = pg.locator('.pc-ask'); await card.waitFor({ timeout: 30000 });
    assert(!fs.existsSync(path.join(HOME, `made-${scheme}`)), 'nothing ran before the yes');
    let t = await card.innerText(); assert(/Run this on your computer\?/.test(t) && t.includes(`rm -rf ~/old-${scheme}`) && /for good/.test(t) && !/for this chat/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/ask-${scheme}.png` });
    await card.getByText('Allow', { exact: true }).click();
    await pg.waitForFunction(() => /Change this file/.test(document.body.innerText), null, { timeout: 20000 });
    assert(fs.existsSync(path.join(HOME, `made-${scheme}`))); t = await card.innerText(); assert(/- size=2/.test(t) && /\+ size=5/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/edit-${scheme}.png` });
    await card.getByText('Allow', { exact: true }).click();
    await pg.waitForFunction(() => /touch ~\/never/.test((document.querySelector('.pc-ask') || {}).innerText || ''), null, { timeout: 20000 });
    assert(/size=5/.test(fs.readFileSync(conf, 'utf8')));
    await card.getByText("Don't allow").click();
    await pg.waitForFunction(() => /PC-OK/.test(document.body.innerText), null, { timeout: 20000 });
    assert(!fs.existsSync(path.join(HOME, `never-${scheme}`)), 'a no is a no'); await pg.waitForFunction(() => /you said no, so this was not done/.test(document.body.innerText), null, { timeout: 5000 });
    await pg.waitForTimeout(400); await pg.screenshot({ path: `${OUT}/done-${scheme}.png` });
    // 2.178: a document, saved on the computer: the card offers "all files in this folder" (not in the home folder itself), and the chat has its buttons.
    fs.mkdirSync(path.join(HOME, 'proj'), { recursive: true });
    await pg.fill('#input', steps([['run_command', { command: 'cd ~/proj' }], ['create_document', { path: `budget-${scheme}.xlsx`, sheets: [{ name: 'Budget', rows: [['What', 'Kr'], ['Rent', 9500], ['Food', 4200], ['Total', '=SUM(B2:B3)']] }] }], ['create_document', { path: `report-${scheme}.pdf`, markdown: '# Report\n\nShort.' }], ['write_file', { path: `page-${scheme}.html`, content: '<h1>Hi</h1>' }]]));
    await pg.keyboard.press('Enter'); await card.waitFor(); t = await card.innerText(); assert(/Make this file\?/.test(t) && /Rent {2}\| {2}9500/.test(t) && /Allow all file changes in this folder/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/document-${scheme}.png` });
    await card.getByText('Allow all file changes').click(); await pg.waitForFunction(() => document.querySelectorAll('.doc-card').length === 2 && document.querySelectorAll('.step .open-ws').length >= 2, null, { timeout: 20000 });
    for (const f of [`budget-${scheme}.xlsx`, `report-${scheme}.pdf`, `page-${scheme}.html`]) assert(fs.existsSync(path.join(HOME, 'proj', f)), f);
    { const at = path.join(HOME, 'proj', `report-${scheme}.pdf`), open = q => pg.evaluate(([u, k]) => fetch(u, { method: 'POST', headers: { 'X-Oak-Key': k } }).then(r => r.status), [`/api/workspace/open?${q}`, K]);
      assert.strictEqual(await open(`file=${encodeURIComponent(at)}`), 200); assert.notStrictEqual(await open(`file=${encodeURIComponent(conf)}.pdf`), 200, 'only files made here'); }
    await pg.waitForTimeout(500); await pg.screenshot({ path: `${OUT}/made-${scheme}.png` }); await pg.click('#files-btn'); await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/files-${scheme}.png` }); await pg.click('#panel-close');
    // Stop while it waits for the yes; then the chat is opened again: still on this computer; a new chat is not.
    await pg.fill('#input', steps([['run_command', { command: `touch ~/never2-${scheme}` }]])); await pg.keyboard.press('Enter'); await card.waitFor(); await pg.click('#stop'); await card.waitFor({ state: 'detached' });
    assert(!fs.existsSync(path.join(HOME, `never2-${scheme}`)));
    await pg.click('#new'); assert(!(await pg.locator('#pc').isChecked()) && !/This computer/.test(await pg.locator('#chips').innerText()));
    await pg.locator('.chat .name').first().click(); await pg.waitForFunction(() => document.getElementById('pc').checked);
    await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab="workspace"]'); await pg.locator('#pc-card').scrollIntoViewIfNeeded(); await pg.waitForTimeout(500);
    assert(await pg.locator('#pc-card').isVisible() && !(await pg.locator('#pc-none').isVisible())); await pg.locator('#pc-card').screenshot({ path: `${OUT}/setup-${scheme}.png` });
    assert.deepStrictEqual(errs, []);
  }));
  await b.close();
  const last = fs.readFileSync(path.join(T, 'reqs.jsonl'), 'utf8').split('\n').filter(l => l.includes('pc_tools')).map(l => JSON.parse(l)).pop();
  assert(last.pc_tools.includes('run_command') && /You work on the user's own computer/.test(last.system) && !/private Linux workspace/.test(last.system));
  console.log('tools in such a chat:', last.pc_tools.join(', ')); console.log('T174 COMPUTER UI TEST PASSED'); end(0);
})().catch(e => { console.error(e); end(1); });
