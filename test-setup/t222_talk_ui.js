// 2.210: talk mode in the real page, with fake engines and a made-up microphone: the voice starts while the answer is written, talking over it
// stops both, and the next question is taken.  node test-setup/t222_talk_ui.js   (needs ffmpeg)
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup'), { VOICE_MODEL } = require('../app/core/lib/engine');
const wait = ms => new Promise(r => setTimeout(r, ms)), T = 'a'.repeat(64), G = 1024 ** 3;
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak222-')), core = Number(process.env.PORT0) || 3522, llama = core + 100, mic = path.join(dir, 'mic.wav'), reqs = path.join(dir, 'reqs.jsonl');
  fs.mkdirSync(path.join(dir, 'data')); fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
  const gpu = { name: 'Test card', vendor: 'intel', vram: 11.9 * G }; fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
  // quiet, a question, quiet, words over the answer, quiet
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(880*t)*(between(t,2,3)+between(t,8.5,9.5))':s=48000:d=40", mic]);
  const env = { ...process.env, HOME: dir, OAK_ROOT: path.join(dir, 'root'), FRESH: '1', OAK_FAKE_MODELS: `${setup.MODEL.id},${VOICE_MODEL}`, TTS_SEC: '0.8', OAK_REQS: reqs, OAK_TEST_HARDWARE: path.join(dir, 'hw.json'),
    OAK_PORT: String(core), OAK_DATA: path.join(dir, 'data'), OAK_ENGINE_URL: `http://127.0.0.1:${llama}`, OAK_TOKEN: T, OAK_KEEP_ALIVE: '1' };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${mic}%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  try {
    const ctx = await b.newContext({ permissions: ['microphone'], viewport: { width: 1100, height: 900 } }), pg = await ctx.newPage(), errs = [], heard = ['This is a long talk test', 'A second talk test'], said = []; pg.setDefaultTimeout(20000);
    pg.on('pageerror', e => errs.push(e.message));
    await pg.route('**/api/transcribe', r => r.fulfill({ json: { text: heard.shift() || '' } }));
    pg.on('request', r => { if (/\/api\/speak$/.test(r.url())) said.push({ at: Date.now(), text: JSON.parse(r.postData()).text }); });
    await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(700);
    // One earlier chat: the question makes the second, and from then on the model may look in the others.
    await pg.evaluate(() => getJson('/api/chats', { method: 'POST', body: '{}' }));
    await pg.click('#talk'); await pg.locator('#talk-bar.speaking').waitFor();
    check(await pg.evaluate(() => document.body.classList.contains('busy')), 'the voice speaks while the answer is written');
    check(/^This is spoken sentence number a/.test(said[0].text), 'from its first sentence', JSON.stringify(said[0]));
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, 'talk.png') });
    await pg.locator('.msg.user', { hasText: 'A second talk test' }).waitFor();
    const first = await pg.locator('.msg.ai').first().innerText(); check(/Stopped\./.test(first) && !/number l /.test(first), 'talking over it stops the answer too', first.slice(-160));
    await pg.waitForFunction(() => !document.body.classList.contains('busy') && document.querySelector('#talk-bar.listening'));
    const n = said.map(x => /number a /.test(x.text)).lastIndexOf(true); check(n > 0 && said.slice(n).map(x => x.text).join(' ') === 'This is spoken sentence number a of them. This is spoken sentence number b of them.', 'the next answer is read whole, once', JSON.stringify(said.slice(n)));
    check(await pg.locator('#talk-bar').isVisible(), 'and it listens again');
    const all = fs.readFileSync(reqs, 'utf8').trim().split('\n').map(x => JSON.parse(x)), early = all.filter(x => x.ready), asked = all.find(x => x.talk);
    check(early.length === 1 && all.indexOf(early[0]) < all.indexOf(asked) && early[0].ready === asked.talk[0] && JSON.stringify(early[0].tools) === JSON.stringify(asked.tools),
      'the model has read its instructions and tools, word for word, before the first question', JSON.stringify([early.length, asked && asked.talk[0].length]));
    check(await pg.evaluate(async () => (await getJson('/api/chats')).length) === 2, 'and that made no chat');
    const sent = all.filter(x => x.talk).map(x => x.talk);
    check(sent.length === 2 && /I said this out loud/.test(sent[0][1]) && !/spoken conversation/.test(sent[0][0]) && /\[said out loud/.test(sent[1].at(-1)) && sent[1][0] === sent[0][0] && sent[1][1] === sent[0][1], 'the instruction stands on the message, and nothing before it changes');
    await pg.click('#talk-end');
    await pg.click('#new'); await pg.fill('#input', 'slip test: North 6120.25, South 5637.5, East 5093.75, all 16851.5'); await pg.keyboard.press('Enter');
    await pg.locator('.msg.ai td', { hasText: '5,093.75' }).waitFor(); await pg.waitForFunction(() => !document.body.classList.contains('busy'));
    const shown = await pg.locator('.msg.ai').innerText(); check(/5,637\.50/.test(shown) && /South: 5,637\.50/.test(shown) && !/6,637/.test(shown), 'a number copied wrong into a table is put right in the answer', shown);
    check(errs.length === 0, 'no errors in the page', errs.join('; '));
  } catch (e) { bad++; console.log('FAIL', e.message.slice(0, 600), fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); }
  finally { await b.close(); for (const k of kids) k.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `${bad} FAILED` : 'T222 TALK UI PASSED'); process.exit(bad ? 1 : 0);
})();
