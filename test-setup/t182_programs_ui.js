// 2.182 in the window: the user names a program that is not installed. The card, "Go on without it", "Install and go on"
// (the chat goes on in "This computer" and the command on the card runs without a second card), and the chat opened again.
// Starts everything itself, with stand-ins for dnf, rpm and pkexec. Linux.  SHOTS=/tmp/shots node test-setup/t182_programs_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't182ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..');
fs.mkdirSync(OUT, { recursive: true }); const HOME = path.join(T, 'home'), BIN = path.join(T, 'bin'), DONE = path.join(T, 'installed'); for (const d of [HOME, BIN, path.join(T, 'data')]) fs.mkdirSync(d);
const put = (n, t) => fs.writeFileSync(path.join(BIN, n), '#!/bin/bash\n' + t + '\n', { mode: 0o755 });
put('dnf', `case "$*" in *repoquery*blender*) echo 'blender|121256446|3D modeling, animation, rendering and post-production' ;; *install*) echo "$*" >> '${DONE}'; echo Complete! ;; esac`);
put('rpm', 'exit 1'); put('flatpak', 'exit 1'); put('pkexec', 'while [ "${1#-}" != "$1" ]; do [ "$1" = --user ] && shift; shift; done; exec "$@"');
const K = 'a'.repeat(64), PORT = 3181, EP = 9981, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, HOME, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', 'ignore', fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const ASK = 'pc test: make a small wooden chair in Blender\n["find_tool", {"query": "blender"}]';
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  await Promise.all(['light', 'dark'].map(async scheme => {
    const pg = await (await b.newContext({ viewport: { width: 1000, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); const errs = []; pg.on('pageerror', e => { errs.push(String(e)); console.log(String(e)); }); pg.setDefaultTimeout(15000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    const idle = n => pg.waitForFunction(n => (document.body.innerText.match(/PC-OK/g) || []).length >= n && document.getElementById('stop').hidden, n, { timeout: 15000 }).catch(async e => { await pg.screenshot({ path: `${OUT}/failed-${scheme}.png` }); throw e; }), card = pg.locator('.install-card');
    await pg.fill('#input', ASK); await pg.keyboard.press('Enter'); await card.first().waitFor({ timeout: 30000 }); await idle(1);
    let t = await card.innerText(); assert(/Blender is not installed\. Install it\?/.test(t) && t.includes('sudo dnf install -y blender') && /116 MB, plus what it needs/.test(t), t);
    await pg.waitForTimeout(400); await pg.screenshot({ path: `${OUT}/card-${scheme}.png` });
    // without it: no other card, the chat stays in the workspace
    await card.getByText('Go on without it').click(); await idle(2); assert.strictEqual(await card.count(), 1); assert(/Not installed/.test(await card.innerText())); assert(!(await pg.locator('#pc').isChecked()));
    // named again: offered again. What is being typed stays in the box.
    await pg.fill('#input', ASK); await pg.keyboard.press('Enter'); await card.nth(1).waitFor(); await idle(3); await pg.fill('#input', 'half a line');
    await card.nth(1).getByText('Install and go on').click(); await idle(4);
    assert.strictEqual(await pg.inputValue('#input'), 'half a line'); assert(await pg.locator('#pc').isChecked()); assert.strictEqual(await pg.locator('.pc-ask').count(), 0, 'no second card for the same command');
    await pg.waitForTimeout(400); await pg.screenshot({ path: `${OUT}/installed-${scheme}.png` });
    await pg.reload(); await pg.waitForFunction(() => document.getElementById('model').value); if (!(await card.count())) await pg.locator('.chat .name').nth(0).click(); await card.nth(1).waitFor(); 
    assert(!/Install and go on/.test(await pg.locator('#log').innerText()), 'answered cards have no buttons'); assert.deepStrictEqual(errs, []);
  }));
  assert.strictEqual(fs.readFileSync(DONE, 'utf8'), 'install -y blender\n'.repeat(2));
  await b.close(); console.log('programs in the window: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
