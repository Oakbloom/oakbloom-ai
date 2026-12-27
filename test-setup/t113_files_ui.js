// 2.113, attached recordings and the pictures of a presentation: the real Core, page and tools with the fake engine.
//   node test-setup/t113_files_ui.js   (SHOTS=folder: pictures, light and dark)
//   LISTEN=<data folder>/listen TALK=a.mp3,b.m4a node …   writes these down with the real listener instead, and prints it
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup'), { sizeOf } = require('../app/core/lib/deck'), { zip } = require('../app/core/lib/office');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), T = 'a'.repeat(64);
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };

// A WAV with a tone that is silent for 0.4 s at the given times (in seconds): pauses between words.
function wav(seconds, pauses = [], rate = 22050, level = 0.3) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const t = i / rate, v = pauses.some(p => t >= p && t < p + 0.4) ? 0 : Math.round(Math.sin(t * 1900) * level * 32767); b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4); }
  return b;
}
const audio = (name, buffer) => ({ name, mimeType: 'audio/wav', buffer });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak113-')), core = Number(process.env.PORT0) || 3313, llama = core + 100, ear = core + 200;
  for (const d of ['data', 'logs']) fs.mkdirSync(path.join(dir, d));
  if (process.env.LISTEN) fs.symlinkSync(path.resolve(process.env.LISTEN), path.join(dir, 'data', 'listen'));
  const gpu = { name: 'Test card', vendor: 'intel', vram: 11.3 * G };
  fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
  const reqs = path.join(dir, 'reqs.jsonl');
  const env = { ...process.env, HOME: dir, FRESH: '1', OAK_FAKE_MODELS: setup.MODEL.id, OAK_REQS: reqs, OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${llama}` };
  if (!process.env.LISTEN) env.OAK_LISTEN_URL = `http://127.0.0.1:${ear}`;
  // The made-up listener: says how long each piece was. `slow` holds it back, for a look at the progress.
  const heard = []; let slow = 0;
  const listener = http.createServer((q, s) => {
    if (q.url !== '/transcribe') return s.end('{}');
    const parts = []; q.on('data', d => parts.push(d)); q.on('end', async () => {
      const { wav: sent, long } = JSON.parse(Buffer.concat(parts)), w = Buffer.from(sent, 'base64'), seconds = (w.length - 44) / 32000;
      heard.push({ seconds, rate: w.readUInt32LE(24), channels: w.readUInt16LE(22), end: Math.abs(w.readInt16LE(w.length - 2)) });
      if (!long) check(false, 'the listener is told that it is a recording'); await wait(slow); s.end(JSON.stringify({ text: `del ${heard.length}`, lang: 'sv', seconds: 0.1 }));
    });
  }).listen(ear, '127.0.0.1');
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const b = await chromium.launch();
  try {
    const start = async (scheme = 'light') => {
      const ctx = await b.newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 });
      const pg = await ctx.newPage(); pg.setDefaultTimeout(15000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
      await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(900);
      return pg;
    };
    const chip = pg => pg.locator('#attachments .att-file').last();
    const ready = async pg => { await pg.waitForFunction(() => pending.length && pending.every(p => !p.reading)); return pg.evaluate(() => pending[pending.length - 1].text); };
    const hint = pg => pg.locator('#hint').innerText();
    const shot = async (pg, name) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, `${name}.png`) }); } };

    if (process.env.TALK) {
      const pg = await start();
      for (const f of process.env.TALK.split(',')) {
        const t0 = Date.now(); await pg.setInputFiles('#file', f);
        await pg.waitForFunction(() => pending.every(p => !p.reading) && (pending.length || document.querySelector('#hint.warn')), null, { timeout: 170000 });
        console.log(`\n== ${path.basename(f)}, ${((Date.now() - t0) / 1000).toFixed(1)} s\n${await pg.evaluate(() => (pending.length ? pending[0].text : `hint: ${document.querySelector('#hint').textContent}`))}`);
        await pg.evaluate(() => { pending = []; drawAttachments(); });
      }
      return;
    }

    const pg = await start();
    // ---- a recording ----
    // Pauses at 25.0 s (inside the last 8 s of the first piece) and 49.0 s: the cuts must fall there.
    await pg.setInputFiles('#file', audio('möte.wav', wav(130, [25, 49])));
    const text = await ready(pg);
    check(/^\[Recording, 2:10 long, written down by speech recognition: some words may be misheard\]\n\n\[0:00\] del 1 del 2 del 3\n\n\[1:\d\d\] del 4 del 5( del 6)?$/.test(text), 'written down, one time a minute', text);
    check(heard.every(h => h.rate === 16000 && h.channels === 1 && h.seconds <= 28), '16 kHz mono pieces of at most 28 s', JSON.stringify(heard));
    check(Math.abs(heard[0].seconds - 25.2) < 0.45 && Math.abs(heard[1].seconds - 24) < 0.6 && heard[0].end < 400, 'cut in the pauses, not in a word', JSON.stringify(heard));
    check(/möte\.wav/.test(await chip(pg).innerText()), 'chip');
    await pg.fill('#input', 'web test [["web_search", {"query": "x"}]]'); await pg.click('#send'); await wait(2500);
    const said = await pg.evaluate(async () => (await getJson(`/api/chats/${state.current.id}`)).messages.find(m => m.role === 'user'));
    check(said.data.files[0].name === 'möte.wav' && said.data.files[0].text === text, 'sent with the message');
    check(!/view_picture/.test(fs.readFileSync(reqs, 'utf8')), 'a recording adds no tool');
    check(!fs.existsSync(path.join(dir, 'logs', 'last-recording.wav')) && !/heard: del/.test(fs.readFileSync(path.join(dir, 'log'), 'utf8')), 'not kept in the log');

    // ---- taken away while it is written down ----
    await pg.evaluate(() => newChat());
    slow = 700; const count = heard.length;
    await pg.setInputFiles('#file', { name: 'kvar.txt', mimeType: 'text/plain', buffer: Buffer.from('kvar') });
    await pg.setInputFiles('#file', audio('lång.wav', wav(200)));
    await pg.waitForFunction(() => /Listening 0:\d\d \/ 3:20/.test(document.querySelector('#attachments').textContent) && !/ 0:00 \//.test(document.querySelector('#attachments').textContent));
    check(await pg.locator('#send').isDisabled(), 'cannot be sent before it is ready');
    await chip(pg).locator('.att-x').click(); await wait(1800);
    check(await pg.evaluate(() => pending.map(p => p.name).join()) === 'kvar.txt', 'only that file goes away');
    check(heard.length - count <= 3, 'and the writing stops', heard.length - count);
    slow = 0;
    // ---- what cannot be written down ----
    await pg.setInputFiles('#file', { name: 'trasig.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('this is no sound') }); await wait(700);
    check(/trasig\.mp3 could not be played here/.test(await hint(pg)) && await pg.evaluate(() => pending.length) === 1, 'a broken file', await hint(pg));
    await pg.setInputFiles('#file', audio('tyst.wav', wav(5, [], 22050, 0))); await wait(700);
    check(/No words were heard in tyst\.wav/.test(await hint(pg)), 'silence', await hint(pg));

    // ---- a presentation with a big picture ----
    const [big, small] = await pg.evaluate(async () => {
      const make = async (w, h, color, label) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = `${h / 4}px sans-serif`; g.fillText(label, w / 10, h / 2); return c.toDataURL('image/png').split(',')[1]; };
      return [await make(4000, 3000, '#b03020', 'PUMP 7'), await make(640, 400, '#2050a0', 'Plan')];
    });
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', img = (n, alt) => `<p:pic><p:nvPicPr><p:cNvPr id="${n}" name="b" descr="${alt}"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId${n}"/></p:blipFill></p:pic>`;
    const deck = zip([
      ['ppt/slides/slide1.xml', `<p:sld><a:p><a:r><a:t>Driftrapport</a:t></a:r></a:p>${img(1, 'Pumpen i hall 2')}${img(2, '')}</p:sld>`],
      ['ppt/slides/_rels/slide1.xml.rels', `<Relationships><Relationship Id="rId1" Type="${rel}/image" Target="../media/image1.png"/><Relationship Id="rId2" Type="${rel}/image" Target="../media/image2.png"/></Relationships>`],
      ['ppt/media/image1.png', Buffer.from(big, 'base64')], ['ppt/media/image2.png', Buffer.from(small, 'base64')]]);
    const file = { name: 'Driftrapport.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: deck };
    const look = async (page, name) => {
      await page.evaluate(() => { newChat(); pending = []; drawAttachments(); });
      await page.setInputFiles('#file', file);
      const t = await ready(page), id = /\[pics:([0-9a-f]{12})\]/.exec(t)[1];
      await page.fill('#input', `web test [["view_picture", {"pics": "${id}", "number": 1}]]`); await page.click('#send');
      await page.waitForFunction(() => /WEB-DONE 1/.test(document.querySelector('#log').textContent)); await wait(600);
      await shot(page, name);
      return t;
    };
    check(/\(Picture 1: Pumpen i hall 2\)\n\(Picture 2\)$/.test(await look(pg, 'slide-picture-light')), 'the text says where the pictures are');
    const last = fs.readFileSync(reqs, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.web === 1).pop();
    check(last.names.includes('view_picture') && last.pics.length === 1, 'the picture reaches the model', JSON.stringify(last).slice(0, 300));
    const size = sizeOf(Buffer.from(last.pics[0].split(',')[1], 'base64'));
    check(size.width * size.height <= 1_200_000 && size.width > 1200, 'made smaller first', JSON.stringify(size));
    check(/Looking at picture 1/.test(await pg.locator('#log').innerText()), 'the step is shown', await pg.locator('#log').innerText());
    // ---- in a project ----
    const project = await pg.evaluate(async data => { const p = await getJson('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'P' }) }); const r = await getJson(`/api/projects/${p.id}/files`, { method: 'POST', body: JSON.stringify({ name: 'd.pptx', data }) }); await shrinkSlidePictures(r.pics); return { id: p.id, pics: r.pics }; }, deck.toString('base64'));
    await pg.evaluate(id => { newChat(); state.newProject = id; }, project.id);
    await pg.fill('#input', `web test [["view_picture", {"pics": "${project.pics.id}", "number": 2}]]`); await pg.click('#send'); await pg.waitForFunction(() => /WEB-DONE 1/.test(document.querySelector('#log').textContent));
    check(fs.readFileSync(reqs, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.web === 1).pop().pics.length === 1, 'also from a project file');

    // ---- listening is not set up; and pictures of the window ----
    for (const scheme of ['light', 'dark']) {
      const p2 = await start(scheme);
      if (scheme === 'dark') await look(p2, 'slide-picture-dark');
      await p2.evaluate(() => { newChat(); pending = []; drawAttachments(); });
      slow = 1500; p2.setInputFiles('#file', audio('Projektmöte.m4a', wav(200))); await p2.waitForFunction(() => /Listening 0:[1-9]/.test(document.querySelector('#attachments').textContent)); await shot(p2, `recording-${scheme}`);
      await chip(p2).locator('.att-x').click(); slow = 0;
      await p2.route('**/api/listen', r => r.fulfill({ json: { installed: false, bytes: 5e8 } }));
      await p2.setInputFiles('#file', audio('Projektmöte.m4a', wav(3))); await p2.waitForSelector('.att-note'); await shot(p2, `not-set-up-${scheme}`);
      await p2.click('.att-note .link-btn'); await wait(500);
      check(await p2.locator('.att-note').count() === 0 && /Voice/.test(await p2.locator('.setup-tabs [aria-selected=true]').innerText()), `the button opens Setup, ${scheme}`);
      check(!p2.errs.length, `no page errors, ${scheme}`, p2.errs.join());
    }
    check(!pg.errs.length, 'no page errors', pg.errs.join());
  } finally {
    await b.close(); listener.close(); for (const k of kids) k.kill(); await wait(300); 
    if (bad) console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500));
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(bad ? `${bad} FAILED` : 'T113 FILES TEST PASSED'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
