// 2.120 in the real Core and page with fake engines: Setup's card, a voice of your own from a file and from the microphone,
// a sound file and a voice over a video in a chat, reading aloud.  node test-setup/t120_speech_ui.js   (SHOTS=folder)
// Needs ffmpeg and ffprobe.
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup'), P = require('../app/core/lib/pictures'), S = require('../app/core/lib/speech');
const { VOICE_MODEL } = require('../app/core/lib/engine');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), T = 'a'.repeat(64);
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak120-')), core = Number(process.env.PORT0) || 3417, llama = core + 100, root = path.join(dir, 'root'), models = path.join(root, 'pictures/models'), smodels = path.join(root, 'speech/models');
  for (const d of [path.join(dir, 'data'), models, smodels]) fs.mkdirSync(d, { recursive: true });
  const gpu = { name: 'Test card', vendor: 'intel', vram: 11.9 * G }; fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
  const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]), clip = path.join(dir, 'clip.avi'), mic = path.join(dir, 'mic.wav'), mp3 = path.join(dir, 'me.mp3');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=768x512:r=24:d=5.0417', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=5.04', '-frames:v', '121', '-ac', '2', '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', '-c:a', 'pcm_s16le', clip);
  ff('-f', 'lavfi', '-i', 'sine=220:r=48000:d=30', mic); ff('-f', 'lavfi', '-i', 'sine=300:r=44100:d=9', mp3);
  const fake = path.join(dir, 'sd.json'), tts = path.join(dir, 'tts.json'); fs.writeFileSync(fake, JSON.stringify({ clip, delay: 15 })); const steer = o => fs.writeFileSync(tts, JSON.stringify(o)); steer({ delay: 700 });
  const put = (d, f) => { fs.writeFileSync(path.join(d, f.name), ''); fs.truncateSync(path.join(d, f.name), f.bytes); };
  for (const k of P.MODELS.ltx.files) put(models, P.FILES[k]);
  // GNOME's own programs, faked: what they were calls for is written down.
  const bin = path.join(dir, 'bin'), calls = path.join(dir, 'calls'); fs.mkdirSync(bin); fs.writeFileSync(calls, '');
  for (const n of ['gdbus', 'gio']) fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $*" >> '${calls}'\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'Dokument')); fs.mkdirSync(path.join(dir, '.config')); fs.writeFileSync(path.join(dir, '.config/user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="$HOME/Dokument"\n');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: dir, OAK_ROOT: root, FRESH: '1', OAK_FAKE_MODELS: `${setup.MODEL.id},${VOICE_MODEL}`, TTS_SEC: '2', OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${llama}`,
    FAKE_SD: fake, FAKE_TTS: tts, OAK_PICTURE_ENGINE: JSON.stringify([process.execPath, path.join(__dirname, 'fake_sd.js')]), OAK_SPEECH_ENGINE: JSON.stringify([process.execPath, path.join(__dirname, 'fake_tts.js')]) };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const b = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic}`, '--autoplay-policy=no-user-gesture-required'] });
  try {
    const start = async (scheme = 'light', width = 1100) => {
      const ctx = await b.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2, acceptDownloads: true, permissions: ['microphone'], locale: 'sv-SE' });
      const pg = await ctx.newPage(); pg.setDefaultTimeout(20000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message)); pg.on('console', m => { if (/clip:|voice-over:/.test(m.text())) pg.errs.push(m.text()); });
      await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(700); return pg;
    };
    const shot = async (pg, name) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, `${name}.png`) }); } };
    const card = async pg => { await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=voice]'); await wait(400); const c = pg.locator('#speech-card'); await c.scrollIntoViewIfNeeded(); return c; };
    const ask = async (pg, text) => { await pg.fill('#input', text); await pg.keyboard.press('Enter'); };
    for (const scheme of ['light', 'dark']) { const pg = await start(scheme), c = await card(pg); check(await c.getByRole('button', { name: 'Download' }).isVisible() && /Not downloaded\s+1\.\d GB/.test(await c.innerText()) && !(await pg.locator('#speech-aloud-row').isVisible()), `Setup offers it (${scheme})`, await c.innerText()); await shot(pg, `offer-${scheme}`); await pg.context().close(); }
    const pg = await start(); let c;
    // the natural voice makes a sound file, without the extra
    await ask(pg, 'Please read this text aloud into a file'); await pg.waitForSelector('.picture.sound audio'); await pg.getByText('SPEECH-OK').waitFor();
    const reqs = () => fs.readFileSync(path.join(dir, 'reqs.jsonl'), 'utf8').trim().split('\n').map(x => JSON.parse(x)), ttsSaid = () => reqs().filter(x => x.tts).map(x => x.tts);
    check(ttsSaid().length === 1 && ttsSaid()[0].voice === 'female' && !fs.existsSync(tts + '.calls'), 'the natural voice makes the file', JSON.stringify(ttsSaid()));
    await pg.click('#new'); await ask(pg, 'Hello, what is the capital of France?'); await wait(1500);
    const hasTool = x => (x.tools || []).some(t => t.function.name === 'make_speech'), asked = reqs().filter(x => x.tools && JSON.stringify(x.messages).includes('capital of France')); check(asked.length > 0 && !asked.some(hasTool), 'a chat about something else does not get the tool', asked.length);
    for (const f of Object.values(S.FILES)) put(smodels, f);
    c = await card(pg); check(await c.locator('.voice-row').count() === 0 && !(await pg.locator('#speech-aloud-row').isVisible()), 'no voice of your own yet'); await shot(pg, 'empty-light');
    // from a file
    await c.getByRole('button', { name: 'Add a voice…' }).click(); await shot(pg, 'new-light'); check(await pg.locator('#sv-save').isDisabled(), 'nothing to save yet'); check(/^Yesterday I went/.test(await pg.innerText('#sv-text')), 'the text to read is English on a Swedish computer too');
    await pg.fill('#sv-name', 'Anna'); await pg.setInputFiles('#sv-file', mp3); await pg.getByText('9 seconds. Listen').waitFor(); check(await pg.locator('#sv-save').isDisabled(), 'not without the permission box');
    await pg.check('#sv-ok'); await shot(pg, 'new-filled-light'); await pg.click('#sv-save'); await c.locator('.voice-row.on', { hasText: 'Anna' }).waitFor(); check(true, 'a voice from a file, in use');
    // from the microphone
    await c.getByRole('button', { name: 'Add a voice…' }).click(); await pg.fill('#sv-name', 'Mikrofon'); await pg.check('#sv-ok'); await pg.click('#sv-rec'); await wait(6500); await shot(pg, 'recording-light'); await pg.click('#sv-rec'); await pg.getByText(/[67] seconds\. Listen/).waitFor(); await pg.click('#sv-save'); await c.locator('.voice-row.on', { hasText: 'Mikrofon' }).waitFor(); check(true, 'a voice from the microphone');
    await c.locator('.voice-row', { hasText: 'Anna' }).getByRole('button', { name: 'Use' }).click(); await c.locator('.voice-row.on', { hasText: 'Anna' }).waitFor();
    const mk = c.locator('.voice-row', { hasText: 'Mikrofon' }); await mk.getByRole('button', { name: 'Remove' }).click(); await mk.getByRole('button', { name: 'Delete it?' }).click(); await wait(500); check(await c.locator('.voice-row').count() === 2 && /Natural voice/.test(await c.locator('.voice-row').first().innerText()), 'and removed again, next to the natural voice');
    const jt = c.locator('.voice-row', { hasText: 'Anna' }).locator('.voice-test'); await jt.click(); await wait(200); check(await jt.innerText() === 'Making…', 'Test says what it does', await jt.innerText()); await pg.waitForFunction(() => [...document.querySelectorAll('.voice-test')].some(x => x.textContent === 'Stop')); check(true, 'and plays'); check(/^Hi! This is how I sound/.test(JSON.parse(fs.readFileSync(tts + '.calls', 'utf8').trim().split('\n').at(-1)).text), 'in English'); await jt.click(); await wait(300); check(await jt.innerText() === 'Test', 'and stops', await jt.innerText());
    await pg.check('#speech-aloud'); await wait(300); await shot(pg, 'installed-light'); await pg.click('#close-setup'); await pg.click('#new'); const before = ttsSaid().length;

    // a sound file in a chat, with the voice of one's own
    await ask(pg, 'Please read this text aloud into a file'); await pg.waitForSelector('.picture.sound .pic-wait'); await shot(pg, 'making-light'); await pg.waitForSelector('.picture.sound audio'); await pg.getByText('SPEECH-OK').waitFor(); await wait(300); check(!/Making the speech/.test(await pg.innerText('#hint')), 'no hint is left behind'); await shot(pg, 'sound-light');
    const len = await pg.evaluate(async () => { const a = document.querySelector('.picture audio'); if (!a.duration) await new Promise(r => { a.onloadedmetadata = r; }); return a.duration; }); check(len > 5 && len < 12, 'the player has the whole speech', len);
    const newest = d => { const at = path.join(dir, 'Dokument/Oakbloom', d), n = fs.readdirSync(at).map(f => [fs.statSync(path.join(at, f)).mtimeMs, f]).sort((a, b) => b[0] - a[0])[0][1]; return [path.join(at, n), n]; }, save = async (d, to) => { const [f, n] = newest(d); fs.copyFileSync(f, to); return n; }, wav = path.join(dir, 'out.wav');
    const name = await save('Sound', wav); check(/^Hej och välkommen.*\.wav$/.test(name), 'saved under a name of its own', name);
    const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', f])); check(/Made with AI/.test(JSON.stringify(probe(wav).format.tags || {})), 'marked as made with AI');
    // reading aloud with the voice; it does not go through the natural voice
    await pg.locator('.act[title="Read aloud"]').last().click(); await pg.locator('.act[title="Stop reading"]').waitFor(); await pg.waitForFunction(() => !document.querySelector('.act.on')); check(fs.readFileSync(tts + '.calls', 'utf8').trim().split('\n').map(x => JSON.parse(x)).at(-1).text.includes('SPEECH-OK'), 'the answer was read with it'); check(ttsSaid().length === before, 'without the natural voice');
    // the head start for a voice slower than speech: 20 s of speech made in 60 s
    const head = await pg.evaluate(() => { const m = n => Array.from({ length: n }, () => ({ chars: 70, seconds: 5, took: 15 })); return [1, 2, 3, 4].map(n => readyToPlay(m(n), 280 - 70 * n)).concat(readyToPlay([{ chars: 70, seconds: 5, took: 1 }], 210), readyToPlay([], 9)); }); check(JSON.stringify(head) === '[false,false,false,true,true,false]', 'a slow voice waits, a quick one starts at once', JSON.stringify(head));

    // a voice over a video
    await ask(pg, 'Make a video of a boat'); await pg.waitForSelector('.picture.video video'); await pg.getByText('VIDEO-OK').waitFor(); await ask(pg, 'Put a voice speaking over the video'); await pg.waitForFunction(() => document.querySelectorAll('.picture video').length === 2); await pg.waitForFunction(() => document.querySelectorAll('.picture video')[1].readyState >= 2); await wait(300); await shot(pg, 'dub-light');
    const mp4 = path.join(dir, 'dub.mp4'); await save('Videos', mp4); if (OUT) fs.copyFileSync(mp4, path.join(OUT, 'dub.mp4'));
    const pr = probe(mp4), [v, s] = pr.streams; check(+v.nb_read_frames === 121 && v.codec_name === probe(mp4).streams[0].codec_name && s && Math.abs(+s.duration - +pr.format.duration) < 0.2, 'every picture is there and the sound lasts to the end', JSON.stringify([v.nb_read_frames, v.duration, s && s.duration]));
    check(+pr.format.duration > 7 && +pr.format.duration < 9, 'the last picture stays until the voice is done', pr.format.duration);
    let err = ''; try { err = String(execFileSync('sh', ['-c', 'ffmpeg -v warning -i "$0" -f null - 2>&1', mp4])); } catch (e) { err = e.message; } check(!err.trim(), 'ffmpeg reads it without a complaint', err.slice(0, 300));
    const loud = hz => +/mean_volume: (-?[\d.]+)/.exec(String(execFileSync('sh', ['-c', `ffmpeg -t 4 -i "$0" -af bandpass=f=${hz}:w=20,volumedetect -vn -f null - 2>&1`, mp4])))[1]; const tones = [loud(330), loud(440), loud(700)]; check(tones[0] > tones[1] + 3 && tones[1] > tones[2] + 5, 'the voice on top, the clip\'s own sound under it', tones.join());
    const kept = fs.readdirSync(path.join(dir, 'data/images')).map(f => path.extname(f)).sort().join(); check(kept === '.mp4,.mp4,.wav,.wav', 'kept as MP4, and the first video is still there', kept);

    const dark = await start('dark'); await dark.locator('nav .chat').first().click(); await dark.waitForFunction(() => document.querySelectorAll('.picture video').length === 2 && document.querySelector('.picture audio')); await dark.locator('.picture audio').scrollIntoViewIfNeeded(); await wait(400); await shot(dark, 'chat-dark'); check(true, 'all there again in a new window');
    c = await card(dark); await c.getByRole('button', { name: 'Add a voice…' }).click(); await c.scrollIntoViewIfNeeded(); await wait(200); await shot(dark, 'new-dark'); await dark.click('#sv-cancel'); await wait(300); await shot(dark, 'installed-dark');
    const slim = await start('light', 420); c = await card(slim).catch(async () => { await slim.click('#menu'); return card(slim); }); await wait(200); check(await slim.evaluate(() => [...document.querySelectorAll('#speech-card *')].every(x => x.getBoundingClientRect().right <= innerWidth + 1)), 'fits a narrow window'); await shot(slim, 'installed-narrow');
    // failure and Stop
    steer({ fail: 9, delay: 100 }); await ask(pg, 'read that aloud into a file again'); await pg.getByText('It did not work.').waitFor(); check(await pg.locator('.pic-wait').count() === 0, 'no empty card after a failure');
    steer({ delay: 3000 }); await ask(pg, 'read this aloud into a file, I stop it'); await pg.waitForSelector('.pic-wait'); await wait(500); await pg.click('#stop'); await wait(900); check(await pg.locator('.pic-wait').count() === 0, 'nor after Stop');
    check(!pg.errs.length && !dark.errs.length, 'no errors in the page', [...pg.errs, ...dark.errs].join(' | '));
  } catch (e) { check(false, 'ran to the end', e.message); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); if (OUT) for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: path.join(OUT, 'failed.png') }).catch(() => {}); }
  finally { await b.close(); for (const k of kids) k.kill(); await wait(300); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} FAILED` : '\nT120 SPEECH UI PASSED'); process.exit(bad ? 1 : 0);
})();
