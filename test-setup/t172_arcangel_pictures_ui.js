// 2.171 in the real Core and page: a picture and a video asked for while ArcAngel holds the graphics card, with fake engines.
// The card must be free when the picture program starts, and ArcAngel must answer again afterwards.  node test-setup/t172_arcangel_pictures_ui.js   (SHOTS=folder; needs ffmpeg)
const { chromium } = require('playwright'), { spawn, execFileSync } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const P = require('../app/core/lib/pictures'), A = require('../app/core/lib/arcangel'), OUT = process.env.SHOTS, T = 'a'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak172u-')), core = Number(process.env.PORT0) || 3490, data = path.join(dir, 'data'), root = path.join(dir, 'root'), G = 1024 ** 3, models = path.join(root, 'pictures/models'), seen = path.join(dir, 'seen');
  const put = (f, b, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b, { mode }); }, Q = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M';
  const gguf = path.join(dir, '.cache/huggingface/hub/models--unsloth--Qwen4-35B-A3B-GGUF/snapshots/abc/Qwen4-35B-A3B-UD-Q4_K_M.gguf'); put(gguf, 'x'); fs.truncateSync(gguf, 35e9); put(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true, model: Q, arcangel: true })); put(seen, '');
  const gpu = { name: 'Intel Arc B580', vendor: 'intel', device: '0xe20b', vram: 11.93 * G }; put(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 62.6 * G, gpus: [gpu], gpu, freeDisk: 500 * G })); put(path.join(dir, 'oneapi/setvars.sh'), '');
  const home = path.join(root, 'arcangel', A.COMMIT.slice(0, 12)); put(path.join(home, 'build/libinkling.so'), ''); put(path.join(home, 'oakbloom.json'), '{"chip":"bmg_g21"}'); put(path.join(home, 'server/inkling_server.py'), fs.readFileSync(path.join(__dirname, 'fake_arcangel.py'))); put(path.join(home, 'server/.venv/bin/python'), '#!/bin/sh\nexec python3 "$@"\n', 0o755);
  fs.mkdirSync(models, { recursive: true }); for (const id of ['ltx', 'zimage']) for (const k of P.MODELS[id].files) { const f = path.join(models, P.FILES[k].name); fs.writeFileSync(f, ''); fs.truncateSync(f, P.FILES[k].bytes); }
  const clip = path.join(dir, 'clip.avi'); execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=768x512:r=24:d=1', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=1', '-ac', '2', '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', '-c:a', 'pcm_s16le', clip]);
  put(path.join(dir, 'fake.json'), JSON.stringify({ clip, delay: 60 }));
  // The picture program, with a look at the card first: is ArcAngel still there?
  put(path.join(dir, 'sd.sh'), `#!/bin/bash\ncase "$*" in *--list-devices*) ;; *) p=$(cat ${root}/arcangel.pid 2>/dev/null); if [ -n "$p" ] && [ -d /proc/$p ]; then echo held >> ${seen}; else echo free >> ${seen}; fi;; esac\nexec ${process.execPath} ${__dirname}/fake_sd.js "$@"\n`, 0o755);
  const env = { ...process.env, HOME: dir, OAK_ROOT: root, OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}`, OAK_NO_AUTO_FULL: '1', FRESH: '1', OAK_FAKE_MODELS: Q, OAK_DOCS: path.join(dir, 'Documents'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_ARC_PORT: String(core + 200), OAK_ONEAPI: path.join(dir, 'oneapi'), OAK_ARC_MISSING: '', OAK_ARC_IDLE_MS: '5000', FAKE_SD: path.join(dir, 'fake.json'), OAK_PICTURE_ENGINE: JSON.stringify(['bash', path.join(dir, 'sd.sh')]) };
  const log = fs.openSync(path.join(dir, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] }, c = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], io), llama = spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(core + 100)], io), b = await chromium.launch(), errors = [];
  const pid = () => { try { return Number(fs.readFileSync(path.join(root, 'arcangel.pid'), 'utf8')); } catch { return 0; } }, seenNow = () => fs.readFileSync(seen, 'utf8').trim().split('\n').filter(Boolean);
  try {
    for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
    const pg = await (await b.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 })).newPage(); pg.on('pageerror', e => errors.push(e.message)); pg.setDefaultTimeout(30000); await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(500);
    const answers = () => pg.locator('main').getByText('Hello from ArcAngel.').count(), ask = async q => { const n = await answers(); await pg.fill('#input', q); await pg.keyboard.press('Enter'); await pg.waitForFunction(n => document.querySelector('main').innerText.split('Hello from ArcAngel.').length - 1 > n, n); };
    await ask('Say hello, please'); const first = pid(); check(!!first, 'ArcAngel holds the card');
    await ask('Draw a picture, arc:picture now'); check(await pg.locator('.picture img').count() === 1, 'the picture is there'); check(seenNow().length >= 1 && seenNow().every(x => x === 'free'), 'the card was free when it was drawn', seenNow().join()); check(pid() && pid() !== first, 'ArcAngel is back and said the last words');
    const n = seenNow().length; await ask('Make a video, arc:video now'); check(seenNow().length > n && seenNow().every(x => x === 'free'), 'the same for a video', seenNow().join()); check(await pg.locator('.picture.video').count() === 1, 'the video is there'); if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, 'picture-video.png') }); }
    check(!/takes over/.test(fs.readFileSync(path.join(dir, 'log'), 'utf8')), 'nothing counted as a failure');
    for (let i = 0; i < 40 && pid(); i++) await wait(300); check(!pid(), 'the card is free after the idle time, with the window open'); await ask('Hello again'); check(!!pid(), 'and it starts with the next question');
    check(!errors.length, 'no errors in the page', errors.join('; '));
  } catch (e) { check(false, 'ran to the end', e.message); }
  if (bad) console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-3000));
  await b.close(); c.kill(); llama.kill(); await wait(500); if (pid()) try { process.kill(pid()); } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `\n${bad} FAILED` : '\nT172 ARCANGEL PICTURES UI PASSED'); process.exit(bad ? 1 : 0);
})();
