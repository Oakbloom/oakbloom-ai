// 2.170 in the real Core and page: Setup → Engine → ArcAngel added (the real source and its Python, a made-up build), asked in a
// chat, failing, tried again, switched off, removed. Linux with internet.  node test-setup/t170_arcangel_ui.js   (SHOTS=folder)
// ARC_REAL=folder with libinkling.so (a stand-in library), head.gguf (the start of the real model file) and script: runs ArcAngel's own server.
const { chromium } = require('playwright'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const OUT = process.env.SHOTS, REAL = process.env.ARC_REAL, T = 'a'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak170u-')), core = Number(process.env.PORT0) || 3470, data = path.join(dir, 'data'), root = path.join(dir, 'root'), bin = path.join(dir, 'bin'), hw = path.join(dir, 'hw.json'), G = 1024 ** 3;
  const put = (f, b, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b, { mode }); }, Q = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M';
  const snap = path.join(dir, '.cache/huggingface/hub/models--unsloth--Qwen4-35B-A3B-GGUF/snapshots/abc'); put(path.join(snap, 'Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf'), REAL ? fs.readFileSync(path.join(REAL, 'head.gguf')) : 'x'); put(path.join(snap, 'Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf'), 'x'); if (!REAL) put(path.join(snap, 'mmproj-BF16.gguf'), 'x');
  put(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true, model: Q }));
  const pc = gpu => ({ cpu: 'Test', ram: 62.6 * G, gpus: [gpu], gpu, freeDisk: 500 * G }), B580 = { name: 'Intel Arc B580', vendor: 'intel', device: '0xe20b', vram: 11.93 * G }; put(hw, JSON.stringify(pc({ name: 'RTX 3060', vendor: 'nvidia', device: '0x2503', vram: 12 * G })));
  // oneAPI and cmake that build nothing: the library comes from elsewhere
  put(path.join(dir, 'oneapi/setvars.sh'), ''); const broken = path.join(dir, 'broken');
  put(path.join(bin, 'cmake'), `#!/bin/sh\nif [ "$1" = -S ]; then echo "$2" > ${dir}/src; exit 0; fi\nfor i in 1 2 3; do echo "[$i/3] Building CXX"; sleep 1; done\n${REAL ? `mkdir -p "$2"; cp ${REAL}/libinkling.so "$2/"` : `mkdir -p "$2"; : > "$2/libinkling.so"; cp ${__dirname}/fake_arcangel.py "$(cat ${dir}/src)/server/inkling_server.py"`}\n`, 0o755);
  const env = { ...process.env, HOME: dir, OAK_ROOT: root, OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}`, OAK_NO_AUTO_FULL: '1', FRESH: '1', OAK_FAKE_MODELS: Q, OAK_DOCS: path.join(dir, 'Documents'), OAK_TEST_HARDWARE: hw, OAK_ARC_PORT: String(core + 200), OAK_ONEAPI: path.join(dir, 'oneapi'), OAK_ARC_MISSING: '', FAKE_ARC_BROKEN: broken, FAKE_ARC_LOG: path.join(dir, 'arc.jsonl'), FAKE_SCRIPT: REAL ? path.join(REAL, 'script') : '',
    NODE_USE_ENV_PROXY: '1', PATH: `${bin}:${path.dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin` };
  delete env.OAK_REQS; const logOf = () => fs.readFileSync(path.join(dir, 'log'), 'utf8');
  const log = fs.openSync(path.join(dir, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] }, coreOn = () => spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], io), llama = spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(core + 100)], io); let c = coreOn();
  const up = async () => { for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); return; } catch { /* not yet */ } } };
  const b = await chromium.launch(), errors = [];
  try {
    await up();
    const open = async pg => { await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=models]'); await pg.waitForFunction(() => document.querySelector('#hw').textContent.includes('Graphics')); };
    const start = async scheme => { const pg = await (await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.on('pageerror', e => errors.push(e.message)); pg.setDefaultTimeout(25000); await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(500); return pg; };
    const both = async (pg, n) => { if (!OUT) return; fs.mkdirSync(OUT, { recursive: true }); for (const s of ['light', 'dark']) { await pg.emulateMedia({ colorScheme: s }); await pg.locator('#engine-cards').scrollIntoViewIfNeeded(); await wait(150); await pg.screenshot({ path: path.join(OUT, `${n}-${s}.png`) }); } };
    const info = pg => pg.innerText('[data-engine=arc]'), ask = async (pg, q) => { const n = await pg.locator('.msg.assistant, .turn.assistant, .assistant').count(); await pg.fill('#input', q); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => !document.querySelector('#stop, .stop:not([hidden])') || true); return n; };
    let pg = await start('light'); await open(pg); check(!(await pg.locator('#engine-cards').isVisible()), 'another graphics card: nothing to see'); await pg.context().close();
    put(hw, JSON.stringify(pc(B580))); c.kill(); await wait(500); c = coreOn(); await up();
    pg = await start('light'); await open(pg); await pg.locator('#engine-cards').waitFor(); check(/Not installed/.test(await info(pg)), 'Arc B580: offered'); await both(pg, 'offered');
    await pg.click('[data-engine=arc] .m-act button'); await pg.locator('[data-engine=arc] .ij-text').filter({ hasText: /Building ArcAngel/ }).waitFor({ timeout: 90000 }); check(!(await pg.locator('[data-engine=arc] .m-act button').count()), 'progress in place of the button'); await both(pg, 'adding');
    await pg.waitForFunction(() => /In use/.test(document.querySelector('[data-engine=arc]').textContent), null, { timeout: 60000 }); const t = await info(pg); check(/Running/.test(t), 'added, asked its first question and in use', t); await both(pg, 'in-use');
    // a chat
    const say = async (q, re) => { await pg.keyboard.press('Escape'); if (await pg.locator('#setup').isVisible()) await pg.click('#close-setup, #setup-close').catch(() => {}); await pg.fill('#input', q); await pg.keyboard.press('Enter'); await pg.waitForFunction(r => new RegExp(r).test(document.querySelector('#messages, #chat, main').innerText), re, { timeout: 30000 }).then(() => check(true, `"${q}" is answered`), async () => check(false, `"${q}" is answered`, (await pg.innerText('body')).slice(-600))); };
    await say('Say hello, please', REAL ? 'ready' : 'Hello from ArcAngel'); if (OUT) await pg.screenshot({ path: path.join(OUT, 'chat-light.png') });
    // it goes: the normal engine finishes
    if (REAL) { process.kill(Number(fs.readFileSync(path.join(root, 'arcangel.pid'), 'utf8')), 'SIGKILL'); await wait(500); } else { await wait(800); await say('Now arc:half please', 'Now arc:half please'); await wait(3000); }
    check(/the normal engine takes over/.test(logOf()), 'the log says why'); const shown = await pg.innerText('main, body'); check(!/connection terminated/.test(shown), 'no error in the chat', shown.slice(-400)); if (OUT) await pg.screenshot({ path: path.join(OUT, 'chat-after-failure-light.png') });
    await open(pg).catch(() => {}); await pg.waitForFunction(() => /Try again/.test(document.querySelector('[data-engine=arc]').textContent)); check(/half way|signal|SIGKILL/.test(await info(pg)), 'Setup says that it stopped, and why', await info(pg)); await both(pg, 'stopped');
    await pg.getByRole('button', { name: 'Try again' }).click(); await pg.waitForFunction(() => /In use/.test(document.querySelector('[data-engine=arc]').textContent)); check(true, 'Try again');
    await pg.locator('[data-engine=llama]').getByRole('button', { name: 'Use' }).click(); await pg.waitForFunction(() => /Installed/.test(document.querySelector('[data-engine=arc]').textContent)); check(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).arcangel === false, 'switched off, and remembered'); await both(pg, 'off');
    await pg.locator('[data-engine=arc]').getByRole('button', { name: 'Use' }).click(); await pg.waitForFunction(() => /In use/.test(document.querySelector('[data-engine=arc]').textContent)); check(true, 'and on again');
    await pg.locator('[data-engine=arc] .remove').click(); await pg.locator('[data-engine=arc] .remove.confirm').click(); await pg.waitForFunction(() => /Not installed/.test(document.querySelector('[data-engine=arc]').textContent)); check(!fs.existsSync(path.join(root, 'arcangel')), 'removed');
    check(!errors.length, 'no errors in the page', errors.join('; '));
  } catch (e) { check(false, 'ran to the end', e.message); if (OUT) for (const x of b.contexts()) for (const p of x.pages()) await p.screenshot({ path: path.join(OUT, 'error.png') }); }
  if (bad) { console.log(logOf().slice(-3000)); try { console.log(fs.readFileSync(path.join(root, 'logs/arcangel.log'), 'utf8').slice(-2500)); } catch { /* none */ } }
  await b.close(); c.kill(); llama.kill(); await wait(600); fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `\n${bad} FAILED` : '\nT170 ARCANGEL UI PASSED'); process.exit(bad ? 1 : 0);
})();
