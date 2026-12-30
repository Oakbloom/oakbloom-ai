// 2.206: the chat, the side list and Setup scroll as layers of their own on a screen of normal density. Without that the browser redraws
// them in place at every step, and on a busy graphics card old lines of text stayed behind between the new ones (a Windows laptop).
// The layer of a low, long list holds only what is near (2.212), so its whole height is not asked for.
// Starts everything itself. Linux.  node test-setup/t209_own_layer_ui.js
const { chromium } = require('playwright'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), P = 3209, E = 9209, K = 'a'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms)), Q = require('../app/core/lib/setup').MODEL;
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't209-')); fs.mkdirSync(T + '/data'); fs.writeFileSync(T + '/data/settings.json', JSON.stringify({ welcomed: true, model: Q.id }));
const env = { ...process.env, HOME: T, FRESH: '1', OAK_FAKE_MODELS: Q.id, OAK_REQS: T + '/r', OAK_DATA: T + '/data', OAK_PORT: String(P), OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${E}` };
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(E)], { env, stdio: 'ignore' }), spawn('node', [path.join(ROOT, 'app/core/core.js')], { env, stdio: 'ignore' })];
const end = code => { for (const k of kids) k.kill(); fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
(async () => {
  for (let i = 0; i < 100; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${E}/health`); await fetch(`http://127.0.0.1:${P}/`); break; } catch {} }
  const b = await chromium.launch({ args: ['--disable-prefer-compositing-to-lcd-text'] }), bad = [];   // as the browser does by itself on Windows at 100 %
  for (const [look, userAgent] of [['windows', WIN], ['windows, see-through', WIN], ['linux', undefined]]) {
    const pg = await (await b.newContext({ viewport: { width: 1100, height: 600 }, ...(userAgent ? { userAgent } : {}) })).newPage(); await pg.goto(`http://127.0.0.1:${P}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value);
    if (/through/.test(look)) await pg.evaluate(() => document.documentElement.classList.add('oak-window', 'oak-mica'));
    let layers = []; const c = await pg.context().newCDPSession(pg); c.on('LayerTree.layerTreeDidChange', e => { if (e.layers) layers = e.layers; }); await c.send('DOM.enable'); await c.send('LayerTree.enable');
    const own = async (name, sel) => {
      const high = await pg.evaluate(s => { const e = [...document.querySelectorAll(s)].find(x => x.clientHeight); if (!e) return 0; e.scrollTop = 40; return e.scrollHeight > e.clientHeight + 40 && { all: e.scrollHeight, seen: e.clientHeight, wide: e.clientWidth }; }, sel); assert(high, `${name} has nothing to scroll`);
      let ok = false; for (let i = 0; i < 20 && !ok; i++) { await wait(100); ok = layers.some(l => l.drawsContent && l.height > high.seen + 40 && l.height < high.all + 40 && Math.abs(l.width - high.wide) < 60); }
      if (!ok) bad.push(`${look}: ${name}`);
    };
    await pg.evaluate(() => { document.getElementById('empty').hidden = true; for (let i = 0; i < 60; i++) {
      const m = document.createElement('div'); m.className = 'msg assistant'; m.innerHTML = '<div class="body"><p>Some text in the chat</p></div>'; document.getElementById('log').append(m);
      const r = document.createElement('div'); r.className = 'chat'; r.textContent = `A chat ${i}`; document.querySelector('nav').append(r); } });
    await own('the chat', '#log'); await own('the side list', 'nav');
    await pg.evaluate(() => openSetup('models')); await wait(600); await own('Setup', '.setup-body'); 
    // Another section starts at its top (2.212: the Library's page was found instead).
    const top = () => pg.evaluate(() => document.querySelector('#setup .setup-body').scrollTop); assert(await top() > 0); await pg.evaluate(() => openSetup('general')); await pg.evaluate(() => openSetup('models')); assert.strictEqual(await top(), 0, 'a section starts at its top'); await pg.context().close();
  }
  await b.close(); assert.deepStrictEqual(bad, []); console.log('Scrolling areas are layers of their own: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
