// 2.115 in the real Core and page with fake engines: Setup's card, a video asked for in a chat, its progress, the MP4 the page
// makes of it, playing, saving, and seeing it again.  node test-setup/t115_video_ui.js   (SHOTS=folder: pictures, light and dark)
// Needs ffmpeg and ffprobe (to make the engine's kind of file, and to have the MP4 judged by another program).
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup'), P = require('../app/core/lib/pictures');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), T = 'a'.repeat(64);
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak115-')), core = Number(process.env.PORT0) || 3315, llama = core + 100;
  const root = path.join(dir, 'root'), models = path.join(root, 'pictures/models');
  for (const d of [path.join(dir, 'data'), models]) fs.mkdirSync(d, { recursive: true });
  const hw = (ram, vram) => { const gpu = { name: 'Test card', vendor: 'intel', vram: vram * G }; fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: ram * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' })); };
  hw(63.9, 11.9);
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
  // What the engine writes: JPEG pictures and plain sound in an AVI.
  const clip = path.join(dir, 'clip.avi');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=768x512:r=24:d=5.0417', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=5.04', '-frames:v', '121', '-ac', '2', '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', '-c:a', 'pcm_s16le', clip]);
  const fake = path.join(dir, 'fake.json'), steer = o => fs.writeFileSync(fake, JSON.stringify({ clip, ...o })); steer({ delay: 60 });
  // Empty files of the right size stand in for the models.
  const have = id => { for (const k of P.MODELS[id].files) { const f = path.join(models, P.FILES[k].name); fs.writeFileSync(f, ''); fs.truncateSync(f, P.FILES[k].bytes); } };
  // GNOME's own programs, faked: what they were asked for is written down.
  const bin = path.join(dir, 'bin'), asked = path.join(dir, 'asked'); fs.mkdirSync(bin); fs.writeFileSync(asked, '');
  for (const n of ['gdbus', 'gio']) fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $*" >> '${asked}'\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'Dokument')); fs.mkdirSync(path.join(dir, '.config')); fs.writeFileSync(path.join(dir, '.config/user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="$HOME/Dokument"\n');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: dir, OAK_ROOT: root, FRESH: '1', OAK_FAKE_MODELS: setup.MODEL.id, OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(core), OAK_TOKEN: T,
    OAK_ENGINE_URL: `http://127.0.0.1:${llama}`, FAKE_SD: fake, OAK_PICTURE_ENGINE: JSON.stringify([process.execPath, path.join(__dirname, 'fake_sd.js')]) };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const b = await chromium.launch();
  try {
    const start = async (scheme = 'light', width = 1100) => {
      const ctx = await b.newContext({ viewport: { width, height: 860 }, colorScheme: scheme, deviceScaleFactor: 2, acceptDownloads: true });
      const pg = await ctx.newPage(); pg.setDefaultTimeout(20000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message)); pg.on('console', m => { if (/clip:/.test(m.text())) pg.errs.push(m.text()); });
      await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(700); return pg;
    };
    const shot = async (pg, name) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, `${name}.png`) }); } };
    const pics = async pg => { await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=pictures]'); await pg.waitForSelector('#video-models .m-card'); await wait(300); return pg.locator('#video-models .m-card', { hasText: 'LTX-2.5' }); };
    const ask = async (pg, text) => { await pg.fill('#input', text); await pg.keyboard.press('Enter'); };

    for (const scheme of ['light', 'dark']) { const pg = await start(scheme); const c = await pics(pg); check(/LTX-2\.5\s*Lightricks/.test(await c.innerText()) && await c.getByRole('button', { name: 'Download' }).isVisible(), `Setup offers the video model (${scheme})`, await c.innerText()); await shot(pg, `setup-offer-${scheme}`); await pg.context().close(); }
    have('ltx'); have('zimage');

    const pg = await start();
    await ask(pg, 'Make a video of a boat on a lake'); await pg.waitForSelector('.picture.video .pic-wait');
    await pg.waitForFunction(() => /step [3-6] of 8/.test(document.querySelector('.pic-text').textContent)); await shot(pg, 'progress-light');
    check(await pg.locator('.pic-wait').count() === 1, 'one card shows how far it is');
    await pg.waitForSelector('.picture video'); await pg.getByText('VIDEO-OK').waitFor();
    const facts = await pg.evaluate(async () => { const v = document.querySelector('.picture video'); if (v.readyState < 2) await new Promise(r => { v.onloadeddata = r; }); return { d: v.duration, w: v.videoWidth, h: v.videoHeight, e: v.error }; });
    check(Math.abs(facts.d - 5.04) < 0.15 && facts.w === 768 && facts.h === 512 && !facts.e, 'the page plays the clip', JSON.stringify(facts));
    const played = await pg.evaluate(async () => { const v = document.querySelector('.picture video'); v.muted = true; await v.play(); await new Promise(r => setTimeout(r, 900)); v.pause(); return v.currentTime; });
    check(played > 0.4, 'and it runs', played); await wait(200); await shot(pg, 'clip-light');
    // 2.162: it is in the user's Oakbloom folder already; Show in folder selects it there, Open plays it
    const got = path.join(dir, 'Dokument/Oakbloom/Videos/A red wooden boat drifts on a calm lake at sunrise.mp4'), said = () => fs.readFileSync(asked, 'utf8');
    check(fs.existsSync(got), 'saved in the Oakbloom folder under a name of its own', 'not there');
    check(fs.readFileSync(path.join(dir, 'reqs.jsonl'), 'utf8').includes('Saved as ' + got), 'the model knows where');
    await pg.getByRole('button', { name: 'Show in folder' }).click(); await pg.waitForFunction(() => /Saved as/.test(document.querySelector('#hint').textContent)); check(/ShowItems .*Oakbloom\/Videos\/A%20red%20wooden/.test(said()), 'Show in folder selects it', said()); await shot(pg, 'shown-light');
    await pg.locator('.picture').getByRole('button', { name: 'Open', exact: true }).click(); await wait(300); check(said().includes(`gio open ${got}`), 'Open opens it', said());
    fs.renameSync(got, got + '.moved'); await pg.getByRole('button', { name: /Show in folder|Opened/ }).last().click(); await wait(500); check(fs.existsSync(got), 'moved away: saved anew'); fs.rmSync(got + '.moved');
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', got])), [v, s] = probe.streams;
    check(+v.nb_read_frames === 121 && v.avg_frame_rate === '24/1', 'ffprobe: every picture is there, 24 a second', `${v.nb_read_frames} ${v.avg_frame_rate}`);
    check(s && Math.abs(+s.duration - 5.04) < 0.1, 'ffprobe: the sound is as long', s && s.duration); check(/Made with AI/.test(JSON.stringify(probe.format.tags || {})), 'marked as made with AI', JSON.stringify(probe.format.tags));
    let err = ''; try { err = String(execFileSync('sh', ['-c', 'ffmpeg -v warning -i "$0" -f null - 2>&1', got])); } catch (e) { err = e.message; } check(!err.trim(), 'ffmpeg reads it without a complaint', err.slice(0, 400));
    if (OUT) fs.copyFileSync(got, path.join(OUT, 'saved.mp4'));
    const kept = fs.readdirSync(path.join(dir, 'data/images')); check(kept.length === 1 && /\.mp4$/.test(kept[0]), 'the MP4 took the AVI\'s place', kept.join());
    check(!pg.errs.length, 'no errors in the page', pg.errs.join(' | '));

    // the same chat in a new window, dark; then a narrow one, upright and sharper
    const dark = await start('dark'); await dark.locator('nav .chat').first().click(); await dark.waitForSelector('.picture video'); await wait(500); await shot(dark, 'clip-dark');
    check(await dark.locator('.picture video').count() === 1, 'there again after opening the chat anew');
    await ask(dark, 'make a sharp tall video of it'); await dark.waitForFunction(() => /step (9|10|11) of 11/.test((document.querySelector('.pic-text') || {}).textContent || '')); await shot(dark, 'progress-dark'); await dark.waitForFunction(() => document.querySelectorAll('.picture video').length === 2);
    const slim = await start('light', 420); await slim.click('#menu'); await slim.locator('nav .chat').first().click(); await slim.waitForSelector('.picture video'); await wait(500);
    const over = await slim.evaluate(() => [...document.querySelectorAll('.picture video')].some(x => x.getBoundingClientRect().right > innerWidth)); check(!over, 'fits a narrow window'); await shot(slim, 'clip-narrow');

    // a failure and Stop leave no empty card
    await wait(300); steer({ fail: 2 }); await ask(pg, 'make a video that fails'); await pg.getByText('It did not work.').waitFor(); check(await pg.locator('.pic-wait').count() === 0, 'no empty card after a failure');
    steer({ delay: 400 }); await ask(pg, 'make a video I stop'); await pg.waitForSelector('.pic-wait'); await wait(900); await pg.click('#stop'); await wait(900); check(await pg.locator('.pic-wait').count() === 0, 'nor after Stop');

    for (const scheme of ['light', 'dark']) { const s2 = await start(scheme); const c = await pics(s2); check(/Downloaded/.test(await c.innerText()) && /In use/.test(await c.innerText()) && /Speed\s+\d+ (s|min)/.test(await c.innerText()), `Setup shows it installed (${scheme})`, await c.innerText()); await shot(s2, `setup-installed-${scheme}`); await s2.context().close(); }
    // Wan too: one is in use, the other has the button
    have('wan');
    for (const scheme of ['light', 'dark']) { const s3 = await start(scheme); await pics(s3); const card = n => s3.locator('#video-models .m-card', { hasText: n }); await card('Wan 2.2').scrollIntoViewIfNeeded();
      const [now, other] = scheme === 'light' ? ['LTX-2.5', 'Wan 2.2'] : ['Wan 2.2', 'LTX-2.5'];
      check(/In use/.test(await card(now).innerText()) && await card(other).getByRole('button', { name: 'Use' }).isVisible() && !(await card(now).getByRole('button', { name: 'Use' }).count()), `${now} is in use, ${other} can be chosen`); await shot(s3, `setup-both-${scheme}`);
      await card(other).getByRole('button', { name: 'Use' }).click(); await card(other).getByText('In use').waitFor(); check(!/In use/.test(await card(now).innerText()), `${other} chosen`); await s3.context().close(); }
    for (const k of P.MODELS.wan.files) fs.rmSync(path.join(models, P.FILES[k].name));
    for (const k of P.MODELS.ltx.files) fs.rmSync(path.join(models, P.FILES[k].name)); hw(31.8, 8);
    const small = await start(); const c = await pics(small); check(/Needs 64 GB of memory and a graphics card with 12 GB\. This computer has 32 GB of memory and a graphics card with 8 GB\./.test(await c.innerText()) && !(await c.getByRole('button', { name: 'Download' }).isVisible()), 'too small a computer: said, not offered', await c.innerText()); await shot(small, 'setup-too-small');
  } catch (e) { check(false, 'ran to the end', e.message); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); }
  finally { await b.close(); for (const k of kids) k.kill(); await wait(300); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} FAILED` : '\nT115 VIDEO UI PASSED'); process.exit(bad ? 1 : 0);
})();
