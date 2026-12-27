// 2.188 in the window: the card of an install says what, why and that one yes is enough; a page made in the home folder; what
// Oakbloom found when it opened the page. With stand-ins for dnf, rpm and pkexec. Linux.  SHOTS=/tmp/shots node test-setup/t188_ask_less_ui.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't188ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..');
fs.mkdirSync(OUT, { recursive: true }); const HOME = path.join(T, 'home'), BIN = path.join(T, 'bin'), DONE = path.join(T, 'installed'); for (const d of [HOME, BIN, path.join(T, 'data')]) fs.mkdirSync(d);
const put = (n, t) => fs.writeFileSync(path.join(BIN, n), '#!/bin/bash\n' + t + '\n', { mode: 0o755 });
put('dnf', `case "$*" in *repoquery*blender*) echo 'blender|121256446|3D modeling, animation, rendering and post-production' ;; *install*) echo "$*" >> '${DONE}'; echo Complete! ;; esac`);
put('rpm', `[ "$1" = -q ] && [ -e '${DONE}' ]`); put('flatpak', 'exit 1'); put('pkexec', 'while [ "${1#-}" != "$1" ]; do [ "$1" = --user ] && shift; shift; done; exec "$@"');
const K = 'a'.repeat(64), PORT = 3187, EP = 9987, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, HOME, OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', 'ignore', fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const js = (t, k) => `<!doctype html><title>Bricks</title><body style="background:#123"><canvas id="c" width="300" height="200"></canvas>\n<script>\nlet timer = 1;\n${k}\nconst g = c.getContext('2d'); g.fillStyle = 'orange'; g.fillRect(20, 20, 200, 90);\n</script></body>`;
const ASK = scheme => ('pc test: a brick game\n' + [['run_command', { command: 'sudo dnf install -y blender', why: 'Blender makes the bricks for the game.' }], ['run_command', { command: 'mkdir -p ~/bricks && touch ~/bricks/notes.txt', why: 'The game gets a folder of its own.' }],
  ['write_file', { path: '~/bricks/index.html', content: js('', 'let timer = 2;'), why: 'This is the page with the game.' }], ['look_at_page', { file: '~/bricks/index.html' }]].map(x => JSON.stringify(x)).join('\n')).replaceAll('~/bricks', `~/bricks-${scheme}`);
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    fs.rmSync(DONE, { force: true });
    const pg = await (await b.newContext({ viewport: { width: 1000, height: 820 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(20000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value);
    await pg.click('#tools'); await pg.click('#pc-toggle'); await pg.keyboard.press('Escape');
    await pg.fill('#input', ASK(scheme)); await pg.keyboard.press('Enter'); const card = pg.locator('.pc-ask'); await card.waitFor();
    let t = await card.innerText(); assert(/Install blender\?/.test(t) && /Why: Blender makes the bricks for the game\./.test(t) && /one password for all of it/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/install-${scheme}.png` }); await card.getByText('Allow', { exact: true }).click();
    await pg.waitForFunction(() => /mkdir/.test((document.querySelector('.pc-ask') || {}).innerText || '')); await card.getByText('Allow', { exact: true }).click();
    await pg.waitForFunction(() => /index\.html/.test((document.querySelector('.pc-ask') || {}).innerText || '')); t = await card.innerText(); assert(/Why: This is the page/.test(t) && /Allow all file changes in this folder/.test(t), t);
    await pg.waitForTimeout(300); await pg.screenshot({ path: `${OUT}/file-${scheme}.png` }); await card.getByText('Allow', { exact: true }).click();
    await pg.waitForFunction(() => /found this:/.test(document.body.innerText), null, { timeout: 40000 }); t = await pg.locator('#log').innerText(); assert(/Oakbloom opened index\.html and found this:[^]*already been declared/.test(t), t);
    await pg.waitForTimeout(500); await pg.locator('#log').evaluate(e => e.lastElementChild.scrollIntoView({ block: 'end' })); await pg.waitForTimeout(200); await pg.screenshot({ path: `${OUT}/found-${scheme}.png` }); assert.deepStrictEqual(errs, []); await pg.close();
  }
  await b.close(); console.log('T187 in the window: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
