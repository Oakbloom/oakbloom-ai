// 2.204 Setup in a small window: with long folder paths and a connected program nothing in any section stands outside the
// window or its card, no words lie under another control, and each choice shows its whole text. In both looks.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t204_small_setup_ui.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't204ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'); for (const d of [OUT, HOME, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3204, EP = 9204, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', fs.openSync(path.join(T, 'core.log'), 'w'), fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
const LONG = '/home/somebody/Documents/AVeryLongFolderNameThatCannotBreakAnywhereAtAll_2026/Workspace', CQ = { name: 'CadQuery', command: 'uvx', args: ['--from', 'cadquery-mcp-server@latest', '--python', '3.12', 'cadquery-mcp'] };
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch(), bad = [];
  for (const [look, scheme, userAgent] of [['linux', 'light'], ['windows', 'dark', WIN]]) {
    const pg = await (await b.newContext({ viewport: { width: 420, height: 760 }, colorScheme: scheme, ...(userAgent ? { userAgent } : {}) })).newPage(), errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    const change = (url, fn) => pg.route(url, async r => { if (r.request().method() !== 'GET') return r.continue(); const a = await r.fetch(), j = await a.json(); fn(j); await r.fulfill({ response: a, json: j }); });
    await change(/\/api\/workspace(\?fresh=1)?$/, j => { if (j.light) Object.assign(j.light, { ready: true, folder: LONG, files: 3, python: '3.13' }); });
    await change(/\/api\/connectors$/, j => { j.connectors = [{ id: 'cadquery', ...CQ, enabled: true, ask: 'changes' }, { id: 'long', name: 'AProgramWithAVeryLongNameInOneWordWithoutBreaks', command: LONG, args: [], enabled: false, ask: 'always', unchecked: 'io.github.somebody/something' }]; });
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    await pg.evaluate(() => openSetup('general')); await pg.waitForTimeout(1200);
    for (const width of [420, 360, 1100]) {
      await pg.setViewportSize({ width, height: 760 });
      for (const tab of ['general', 'models', 'pictures', 'voice', 'memory', 'workspace', 'connectors', 'about']) {
        await pg.evaluate(t => showSetupTab(t), tab); await pg.waitForTimeout(120);
        const out = await pg.evaluate(() => {
          const body = document.querySelector('.setup-body'), W = innerWidth, got = [];
          if (body.scrollWidth > body.clientWidth) got.push(`scrolls sideways, ${body.scrollWidth} of ${body.clientWidth}`);
          const say = e => (e.id ? '#' + e.id : e.className || e.tagName) + ' "' + (e.innerText || e.value || '').slice(0, 30) + '"';
          for (const e of body.querySelectorAll('*')) { if (!e.checkVisibility() || e.closest('svg, option')) continue; const r = e.getBoundingClientRect(); if (r.width && (r.right > W + .5 || r.left < 0)) got.push(`outside: ${say(e)} to ${Math.round(r.right)}`); }
          for (const i of body.querySelectorAll('.tool-row .folder-info')) if (i.checkVisibility() && i.offsetWidth < 180) got.push(`squeezed to ${i.offsetWidth}: ${say(i)}`);
          for (const row of body.querySelectorAll('.conn-row')) {
            if (!row.checkVisibility()) continue; const parts = [...row.children].filter(e => e.checkVisibility()).map(e => [e, e.getBoundingClientRect()]);
            const n = row.querySelector('.folder-name'), range = document.createRange(); range.selectNodeContents(n); const words = range.getBoundingClientRect();
            for (const [e, r] of parts) if (!e.contains(n) && words.right > r.left + 1 && words.left < r.right && words.bottom > r.top && words.top < r.bottom) got.push(`the name lies under ${say(e)}`);
            const s = row.querySelector('select'), free = s.cloneNode(true); free.style.cssText = 'position:absolute;width:auto;max-width:none;visibility:hidden'; free.value = s.value; row.append(free); if (free.offsetWidth > s.offsetWidth + 1) got.push(`the choice is cut: ${s.offsetWidth} of ${free.offsetWidth}`); free.remove();
          }
          return got;
        });
        for (const o of out.slice(0, 6)) bad.push(`${look} ${width} ${tab}: ${o}`);
        if (tab === 'workspace' || tab === 'connectors') await pg.screenshot({ path: `${OUT}/${tab}-${width}-${look}.png` });
      }
    }
    assert.deepStrictEqual(errs, []); await pg.context().close();
  }
  await b.close(); assert.deepStrictEqual(bad, []); console.log('Setup in a small window: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
