// 2.211 The message box grows with its text, in a new chat and an open one, then scrolls inside. Linux and Windows looks.
// Starts everything itself. Linux.  SHOTS=/tmp/shots node test-setup/t211_box_ui.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { chromium } = require('playwright');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't211ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), HOME = path.join(T, 'home'); for (const d of [OUT, HOME, path.join(T, 'data')]) fs.mkdirSync(d, { recursive: true });
const K = 'a'.repeat(64), PORT = 3211, EP = 9211, MODEL = require('../app/core/lib/setup').MODEL.id;
const env = { ...process.env, HOME, XDG_DATA_HOME: '', XDG_DATA_DIRS: T, OAK_REQS: path.join(T, 'reqs.jsonl'), OAK_DATA: path.join(T, 'data'), OAK_ROOT: T, OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1', OAK_FAKE_MODELS: MODEL, FRESH: '1' };
fs.writeFileSync(path.join(T, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const kids = [spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }), spawn(process.execPath, ['-r', path.join(__dirname, 'mock.js'), path.join(REPO, 'app/core/core.js')], { env, stdio: ['ignore', 'ignore', fs.openSync(path.join(T, 'core.err'), 'w')] })];
const end = code => { for (const k of kids) k.kill('SIGKILL'); if (code) console.log(fs.readFileSync(path.join(T, 'core.err'), 'utf8').slice(-2000)); else fs.rmSync(T, { recursive: true, force: true }); process.exit(code); };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
const LINE = 'The box grows with what is written in it, so that a pasted text can be read before it is sent. ', PARA = LINE.repeat(5).trim(), LONG = Array(9).fill(PARA).join('\n\n');
(async () => {
  for (let i = 0; i < 60; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
  const b = await chromium.launch();
  for (const [look, userAgent] of [['linux'], ['windows', WIN]]) {
    const pg = await (await b.newContext({ viewport: { width: 1344, height: 708 }, deviceScaleFactor: 2, ...(userAgent ? { userAgent } : {}) })).newPage(), errs = []; pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(15000);
    await pg.goto(`http://127.0.0.1:${PORT}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 });
    const paste = text => pg.evaluate(t => { const i = document.getElementById('input'); i.focus(); i.select(); document.execCommand('insertText', false, t); }, text);
    const size = () => pg.evaluate(() => { const i = document.getElementById('input'), l = document.getElementById('log'), s = document.getElementById('send').getBoundingClientRect(); return { h: i.offsetHeight, need: i.scrollHeight, bar: i.style.overflowY, send: s.bottom, left: l.scrollHeight - l.scrollTop - l.clientHeight, top: l.scrollTop, H: innerHeight }; });
    for (const where of ['new', 'open']) {
      if (where === 'open') {
        await pg.fill('#input', 'Hello\n'.repeat(40)); await pg.press('#input', 'Enter');
        await pg.waitForFunction(() => document.querySelector('.msg.user') && document.querySelector('.msg:not(.user) .md')?.textContent.trim() && document.getElementById('stop').hidden); await pg.waitForTimeout(300);
        assert.ok((await size()).h <= 40, 'one line again after sending');
      }
      for (const [width, height] of [[1344, 708], [420, 760], [900, 420]]) {
        await pg.setViewportSize({ width, height }); await paste('Hi'); await pg.waitForTimeout(80);
        const one = await size(), at = `${look} ${where} ${width}x${height}`; assert.ok(one.h <= 40, at + ' one line: ' + one.h);
        await paste(LINE + '\n' + LINE); const few = await size(); assert.ok(few.h > one.h && few.h >= few.need && few.bar === 'hidden', `${at} a few lines: ${JSON.stringify(few)}`);
        await paste(LONG); await pg.waitForTimeout(80); const all = await size(), most = Math.round(Math.max(120, Math.min(420, height * .45)));
        assert.ok(all.h === most && all.need > most && all.bar === 'auto', `${at} long: ${JSON.stringify(all)}`);
        assert.ok(all.send <= height, `${at} Send is outside: ${all.send}`);
        if (where === 'open') assert.ok(all.left < 2, `${at} the chat left its end: ${all.left}`);
        for (const scheme of ['light', 'dark']) { await pg.emulateMedia({ colorScheme: scheme }); await pg.waitForTimeout(80); await pg.screenshot({ path: `${OUT}/${look}-${where}-${width}-${scheme}.png` }); }
      }
      // Another width breaks the lines anew.
      await pg.setViewportSize({ width: 1344, height: 900 }); await paste(PARA); await pg.waitForTimeout(100); const wide = await size();
      await pg.setViewportSize({ width: 420, height: 900 }); await pg.waitForTimeout(150); const thin = await size();
      assert.ok(thin.h > wide.h && thin.h >= thin.need, `${look} ${where} narrower: ${wide.h} to ${JSON.stringify(thin)}`);
      await pg.setViewportSize({ width: 1344, height: 708 }); await paste('');
    }
    // Typing while the chat is scrolled up a little does not move it.
    await paste(PARA); await pg.waitForTimeout(100); await pg.evaluate(() => { document.getElementById('log').scrollTop -= 30; }); await pg.waitForTimeout(100);
    const before = await size(); await pg.type('#input', 'abc'); await pg.waitForTimeout(100); const after = await size();
    assert.ok(before.left > 20 && Math.abs(after.top - before.top) < 1, `${look} the chat moved: ${before.top} to ${after.top}`);
    assert.deepStrictEqual(errs, []); await pg.context().close();
  }
  await b.close(); console.log('The message box grows with its text: all passed'); end(0);
})().catch(e => { console.error(e); end(1); });
