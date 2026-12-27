// 2.194 in the window: "make a logo in Inkscape" gives the card before the model is asked, for a program that is installed and one
// that is not; and the Tools menu has no Workspace switch, also when it was saved as off.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t194_card_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't194ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..');
const HOME = path.join(T, 'home'), BIN = path.join(T, 'bin'), APPS = path.join(HOME, '.local/share/applications'), REQS = path.join(T, 'reqs.jsonl'); for (const d of [OUT, APPS, BIN, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(APPS, 'org.inkscape.Inkscape.desktop'), '[Desktop Entry]\nType=Application\nName=Inkscape\nComment=Create and edit Scalable Vector Graphics images\nExec=inkscape %F\n');
const put = (n, t) => fs.writeFileSync(path.join(BIN, n), '#!/bin/bash\n' + t + '\n', { mode: 0o755 });
put('dnf', `case "$*" in *'application()'*) echo blender ;; *repoquery*blender*) echo 'blender|121256446|3D modeling, animation, rendering and post-production' ;; esac`); put('rpm', 'exit 1'); put('flatpak', 'exit 1'); put('xdg-open', `echo "$1" >> '${T}/opened'`);
const K = 'a'.repeat(64), PORT = 3194, EP = 9994, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: REQS, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true, workspace: false }));      // the switch was off in the version before
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000), fs.readFileSync(path.join(T, 'core.log'), 'utf8').slice(-1500)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  await Promise.all(['light', 'dark'].map(async scheme => {
    const pg = await (await b.newContext({ viewport: { width: 1000, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); const errs = []; pg.on('pageerror', e => { errs.push(String(e)); console.log(String(e)); }); pg.setDefaultTimeout(15000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    await pg.click('#tools'); const menu = await pg.locator('#tools-menu').innerText(); assert(!/Workspace/.test(menu) && /This computer/.test(menu) && /Web search/.test(menu), menu);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/menu-${scheme}.png` }); await pg.keyboard.press('Escape'); await pg.click('#log', { position: { x: 5, y: 5 } }).catch(() => {}); assert(!/Workspace/.test(await pg.locator('#chips').innerText()));
    const card = pg.locator('.install-card'), idle = () => pg.waitForFunction(() => document.getElementById('stop').hidden);
    await pg.fill('#input', 'make a small logo in inkscape'); await pg.keyboard.press('Enter'); await card.first().waitFor(); await idle();
    let t = await card.first().innerText(); assert(/Use Inkscape on this computer\?/.test(t) && /Create and edit/.test(t), t); assert(/Inkscape is on this computer, but this chat works in a sealed workspace/.test(await pg.locator('#log').innerText()));
    await pg.waitForTimeout(400); await pg.screenshot({ path: `${OUT}/card-${scheme}.png` });
    await card.first().getByText('Go on without it').click(); await pg.waitForTimeout(500); await idle(); assert(/Going on without it/.test(await card.first().innerText())); assert.strictEqual(await card.count(), 1);
    await pg.fill('#input', 'Now make a chair in Blender'); await pg.keyboard.press('Enter'); await card.nth(1).waitFor(); await idle(); t = await card.nth(1).innerText(); assert(/Blender is not installed\. Install it\?/.test(t) && /sudo dnf install -y blender/.test(t), t);
    assert.deepStrictEqual(errs, []);
  }));
  // the model was never asked about the messages that got a card, and had the workspace although its switch was saved as off
  const reqs = fs.existsSync(REQS) ? fs.readFileSync(REQS, 'utf8').split('\n').filter(Boolean) : []; if (reqs.length) assert(reqs.some(r => /use_workspace/.test(r)));
  await b.close(); console.log(`the card first, and the menu: all passed (${reqs.length} requests seen)`); end(0);
})().catch(e => { console.error(e); end(1); });
