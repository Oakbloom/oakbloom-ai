// 2.190 in the window: the card of a command says that its yes covers the same command later, and another script that changed without
// a question brings one more card with "every time". Linux.  SHOTS=/tmp/shots node test-setup/t190_same_command_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't190ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..');
fs.mkdirSync(OUT, { recursive: true }); const HOME = path.join(T, 'home'), BIN = path.join(T, 'bin'), DONE = path.join(T, 'installed'); for (const d of [HOME, BIN, path.join(T, 'data')]) fs.mkdirSync(d);
const put = (n, t) => fs.writeFileSync(path.join(BIN, n), '#!/bin/bash\n' + t + '\n', { mode: 0o755 });
put('dnf', `case "$*" in *repoquery*blender*) echo 'blender|121256446|3D modeling, animation, rendering and post-production' ;; *install*) echo "$*" >> '${DONE}'; echo Complete! ;; esac`);
put('rpm', `[ "$1" = -q ] && [ -e '${DONE}' ]`); put('flatpak', 'exit 1'); put('pkexec', 'while [ "${1#-}" != "$1" ]; do [ "$1" = --user ] && shift; shift; done; exec "$@"');
const K = 'a'.repeat(64), PORT = 3190, EP = 9984, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, HOME, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', 'ignore', fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const ASK = scheme => 'pc test: the same command\n' + [['write_file', { path: '~/b/embed.py', content: 'print(1)', why: 'This script puts the bricks into the game.' }], ['run_command', { command: 'cd ~/b && python3 embed.py', why: 'It builds the game.' }], ['run_command', { command: 'cd ~/b && python3 embed.py', why: 'Again.' }],
  ['write_file', { path: '~/b/bricks.py', content: 'print(2)', why: 'A mistake in it.' }], ['run_command', { command: 'cd ~/b && python3 embed.py', why: 'It builds the game again.' }]].map(x => JSON.stringify(x)).join('\n').replaceAll('~/b', `~/b-${scheme}`);
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const pg = await (await b.newContext({ viewport: { width: 1000, height: 820 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(20000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value);
    await pg.click('#tools'); await pg.click('#pc-toggle'); await pg.keyboard.press('Escape');
    await pg.fill('#input', ASK(scheme)); await pg.keyboard.press('Enter'); const card = pg.locator('.pc-ask'); await card.getByText('Allow all file changes in this folder').click();
    await pg.waitForFunction(() => /It builds the game\./.test((document.querySelector('.pc-ask') || {}).innerText || '')); let t = await card.innerText(); assert(/A yes also covers running python3 on embed\.py again in this chat, also after the model has changed that file\. A script can do anything on this computer that you can\./.test(t) && !/every time/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/same-${scheme}.png` }); await card.getByText('Allow', { exact: true }).click();
    // the second time it just runs; the next card is the one after the script changed
    await pg.waitForFunction(() => /You allowed this command before/.test((document.querySelector('.pc-ask') || {}).innerText || '')); t = await card.innerText(); assert(/builds the game again/.test(t) && /bricks\.py changed without a question/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/changed-${scheme}.png` }); await card.getByText('Allow this command every time in this chat').click(); await card.waitFor({ state: 'detached' });
    assert.deepStrictEqual(errs, []); await pg.close();
  }
  await b.close(); console.log('T190 in the window: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
