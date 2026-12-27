// Oakbloom Core - speech files, voice-over and your own voice (2.120). The natural voice (lib/engine.js) speaks
// unless the user picked a voice of their own: only those need Chatterbox, an optional extra. Chatterbox Multilingual V3
// (Resemble AI, MIT, 23 languages) speaks in the voice of a short sample. It runs in llama.cpp's own speech program
// (llama-tts), one start per piece of text, so it only uses the graphics card while it works. The natural voice stays the
// standard because it says Swedish words more surely (both listened to, 2026-12-23).
//
// Why not the engine Oakbloom already has: Chatterbox needs its guidance (a second pass without the text) to speak clearly,
// and "llama serve" does not do that for it. Swedish came out as nonsense there (2026-12-23, builds b12970 to b13499).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const download = require('./download');
const syslibs = require('./syslibs');

// One tested build, checked against its SHA-256. Not signed: Smart App Control blocks it when that is on (see blockedText).
const BUILD = 'b13656';
const REL = `https://github.com/ggml-org/llama.cpp/releases/download/${BUILD}/llama-${BUILD}-bin-`;
const ENGINES = {
  win32: { exe: 'llama-tts.exe', bytes: 31158747, url: `${REL}win-vulkan-x64.zip`, sha256: '8235422914b401f9f7c59ec2e7f735ac77f4e6b9ef8779617b0c131c09dba1fb' },
  // libs: what it needs of the system itself before it starts (Fedora 45 no longer has OpenSSL 3; 2.185).
  linux: { libs: ['libssl.so.3', 'libcrypto.so.3', 'libgomp.so.1'], exe: 'llama-tts', bytes: 29496192, url: `${REL}ubuntu-vulkan-x64.tar.gz`, sha256: '3f796667903ec0ed853f38e2061c52105288e6cc2cd6bddf0f79643746866582' },
};
const HF = 'https://huggingface.co/ggml-org/chatterbox-GGUF/resolve/a5c19d4a1377a265a3488d13d9ef53314cc06e81/';
const FILES = {
  model: { name: 'chatterbox-Q8_0.gguf', bytes: 558520640, sha256: '8fb23a4008577f4fab96083b04da83789934624b0675aafeb7ed72c2bfa5f8d5', url: `${HF}chatterbox-Q8_0.gguf` },
  sound: { name: 'mmproj-chatterbox-F16.gguf', bytes: 595185120, sha256: 'e2bc7506753d8f4ad6f66afe8fb27fdea4256c9a88a37386303e97e0c4a9f492', url: `${HF}mmproj-chatterbox-F16.gguf` },
};
const LANGS = ['ar', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'it', 'ja', 'ko', 'ms', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'sw', 'tr', 'zh'];
const USES_MIB = 3200;                 // room to make on the graphics card (it took 2.8 GB on an Arc B580)
const MAX_CHARS = 12000;               // one speech file: about 15 minutes
const RATE = 24000;                    // what Chatterbox makes
const MIN_SAMPLE = 4, MAX_SAMPLE = 20; // seconds of a voice sample
const MADE_WITH = 'Made with AI in Oakbloom (Chatterbox)';

const blockedText = process.platform === 'linux'
  ? 'The speech program did not start on this computer.'
  : `Windows blocked the speech program because it is not signed. This is most often Smart App Control. ${require('./appcontrol').HOW} The rest of Oakbloom works as before.`;

// ---------- text ----------
const looksSwedish = t => (t.match(/[åäöÅÄÖ]/g) || []).length > t.length / 200 || /\b(och|att|det|inte|jag|hej|som|ett|tack)\b/i.test(t.slice(0, 400));
// The clean-up Chatterbox's own code does before it speaks (punc_norm). The last step matters most: the model learned å as
// an a and a ring (Unicode NFKD). Without it "på" was read as "P A" and "Tåget" as "T-get".
function clean(text) {
  let t = String(text).replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').replace(/\s+/g, ' ').trim();
  t = t.replace(/\.\.\.|…/g, ', ').replace(/:(?!\d)/g, ',').replace(/ [-–—] /g, ', ').replace(/;/g, ', ').replace(/[–—]/g, '-').replace(/ ,/g, ',').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = t[0].toUpperCase() + t.slice(1);
  if (!/[.!?,、。，？！-]["')]?$/.test(t)) t += '.';
  return t.normalize('NFKD');
}
// Pieces of whole sentences, at most `max` characters (about 17 s: longer ones lose the thread). [{ text, pause }], pause in seconds.
function pieces(text, max = 240) {
  const out = [];
  for (const para of String(text).split(/\n\s*\n|\r?\n/)) {
    const list = []; let cur = '';
    const push = () => { if (cur.trim()) list.push(cur.trim()); cur = ''; };
    for (let s of para.trim().split(/(?<=[.!?…。！？]["')”’]?)\s+/)) {
      while (s.length > max) {
        push();
        let cut = s.lastIndexOf(', ', max); if (cut < 60) cut = s.lastIndexOf(' ', max); if (cut < 60) cut = max;
        list.push(s.slice(0, cut + 1).trim()); s = s.slice(cut + 1).trim();
      }
      if (cur && cur.length + s.length + 1 > max) push();
      cur = cur ? `${cur} ${s}` : s;
    }
    push();
    const spoken = list.filter(x => /[\p{L}\p{N}]/u.test(x));
    spoken.forEach((t, i) => out.push({ text: t, pause: i === spoken.length - 1 ? 0.6 : 0.25 }));
  }
  if (out.length) out.at(-1).pause = 0;
  return out;
}

// ---------- sound ----------
// The samples of a 16-bit WAV: { rate, channels, pcm: Buffer }, or null.
function readWav(b) {
  if (!Buffer.isBuffer(b) || b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let fmt = null;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString('latin1', p, p + 4), size = b.readUInt32LE(p + 4), at = p + 8;
    if (id === 'fmt ' && at + 16 <= b.length) fmt = { kind: b.readUInt16LE(at), channels: b.readUInt16LE(at + 2), rate: b.readUInt32LE(at + 4), bits: b.readUInt16LE(at + 14) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16 || !fmt.channels || !fmt.rate || ![1, 0xfffe].includes(fmt.kind)) return null;
      const end = Math.min(b.length, at + size);
      return { rate: fmt.rate, channels: fmt.channels, pcm: b.subarray(at, end - (end - at) % (2 * fmt.channels)) };
    }
    p = at + size + (size & 1);
  }
  return null;
}
// One channel, 16 bits. The file says that it is made with AI (Chatterbox's hidden watermark is not in llama.cpp).
function writeWav(pcm, rate = RATE, comment = MADE_WITH) {
  const str = Buffer.from(comment + '\0', 'latin1'), note = Buffer.concat([str, Buffer.alloc(str.length & 1)]);
  const info = Buffer.alloc(20); info.write('LIST', 0, 'latin1'); info.writeUInt32LE(12 + note.length, 4); info.write('INFOICMT', 8, 'latin1'); info.writeUInt32LE(str.length, 16);
  const extra = comment ? Buffer.concat([info, note]) : Buffer.alloc(0), h = Buffer.alloc(36), d = Buffer.alloc(8);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + extra.length + pcm.length, 4); h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  d.write('data', 0, 'latin1'); d.writeUInt32LE(pcm.length, 4);
  return Buffer.concat([h, extra, d, pcm]);
}
const secondsOf = (pcm, rate = RATE) => pcm.length / 2 / rate;
// Speech runs at about 9 to 20 characters a second. Far outside that, the model lost the thread: it stopped early or babbled on.
function oddLength(chars, seconds) { return seconds > 2.5 + chars / 7 || seconds < chars / 30; }

// The natural voice's two, and what else a voice of one's own can not be called.
const NATURAL = [{ id: 'female', name: 'Female' }, { id: 'male', name: 'Male' }], TAKEN = /^(female|male|natural voice)$/i;
// A chat gets the tool once it is about speech, so no other chat pays for it. A word too many costs 210 tokens in one chat.
const ABOUT_SPEECH = /(?<!\p{L})(sound|audio|voices?|voice-?overs?|speech|narrat\p{L}*|aloud|mp3|wav|speaker\p{L}*|ljud\p{L}*|uppläs\p{L}*|inläs\p{L}*|berättar\p{L}*|spela in|stimme\p{L}*|voix|voz|voce)(?!\p{L})|(?<![bt])röst|(?<!\p{L})(read|say|speak|läs|säg)(?!\p{L})[^\n]{0,60}(?<!\p{L})(out|upp|loud|högt|(?:in)?(?:to|as) an? file|(?:till|som) en fil|video\p{L}*|film\p{L}*|clip|klipp\p{L}*)(?!\p{L})/iu;
// The model likes to pick a voice by itself, over the one chosen in Setup (the test PC, 2026-12-23). So its pick only counts when
// the user wrote about such a voice.
const FEMALE_MALE = /(?<!\p{L})(fe)?males?(?!\p{L})|(?<!\p{L})(wom[ae]n|a man|man's|girl|boy|guy|lady)(?!\p{L})|kvinn|(?<!\p{L})(mans?-?röst|manlig|tjej|kille)/iu;

function makeSpeech({ root, dataDir, log = () => {}, freeChatModel = async () => false, hasCard = async () => false, run = null, files = FILES, platform = process.platform, natural = null, models = () => path.join(root, 'speech', 'models') }) {
  const engine = ENGINES[platform] || ENGINES.win32;
  const dir = path.join(root, 'speech'), engineDir = path.join(dir, 'engine', BUILD), tmp = path.join(dir, 'tmp');
  const ownDir = path.join(dataDir, 'voices'), stateFile = path.join(ownDir, 'voices.json');   // the user's own: kept with the chats
  const readState = () => { let s = {}; try { s = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch { /* none yet */ } return { own: Array.isArray(s.own) ? s.own : [], use: String(s.use || 'natural'), aloud: s.aloud === true, fails: s.fails && s.fails.build === BUILD ? s.fails : { build: BUILD, n: 0 }, speed: s.speed || {} }; };
  const writeState = patch => { const s = { ...readState(), ...patch }; fs.mkdirSync(ownDir, { recursive: true }); fs.writeFileSync(stateFile + '.new', JSON.stringify(s, null, 1)); fs.renameSync(stateFile + '.new', stateFile); return s; };
  const program = () => path.join(engineDir, engine.exe);
  const fileOf = k => path.join(models(), files[k].name);
  const haveFile = k => { try { return fs.statSync(fileOf(k)).size === files[k].bytes; } catch { return false; } };
  const haveEngine = () => !!run || fs.existsSync(program());
  const lacks = () => (run ? [] : syslibs.missing(engine.libs || []));
  const installed = () => haveEngine() && Object.keys(files).every(haveFile) && !lacks().length;
  const supported = () => !!run || ((platform === 'win32' || platform === 'linux') && os.arch() === 'x64');
  const procs = new Set();
  let working = 0, cardUsed = false, tail = Promise.resolve();

  // ---------- setting up ----------
  const missingBytes = () => (haveEngine() ? 0 : engine.bytes) + Object.keys(files).filter(k => !haveFile(k)).reduce((n, k) => n + files[k].bytes, 0);
  async function install(send = () => {}, signal) {
    if (!supported()) throw new Error('These voices need Windows or Linux on an ordinary (x64) computer for now.');
    const need = missingBytes();
    try {
      fs.mkdirSync(models(), { recursive: true });
      const st = fs.statfsSync(models()), free = st.bavail * st.bsize;
      if (free < need + 1e9) throw Object.assign(new Error(`Not enough disk space: ${(need / 1e9).toFixed(1)} GB is needed, and ${(free / 1e9).toFixed(1)} GB is free.`), { space: true });
    } catch (e) { if (e.space) throw e; }
    const say = t => log(`[speech] ${t}`), libs = { what: 'The speech program', send, signal, log };
    await syslibs.ensure(lacks(), libs);                 // before the downloads
    if (!haveEngine()) {
      send({ type: 'status', text: 'Downloading the speech program…' });
      const pack = path.join(dir, path.basename(engine.url)), fresh = engineDir + '.new';
      await download.fetchFile(engine, pack, signal, done => send({ type: 'progress', done, total: engine.bytes, text: 'Downloading the speech program…' }), say);
      fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true });
      // Windows' own signed tar.exe reads zip files; the Linux pack has everything in one folder.
      const [cmd, argv] = platform === 'win32' ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', pack, '-C', fresh]] : ['tar', ['-xzf', pack, '-C', fresh, '--strip-components=1']];
      await new Promise((ok, no) => execFile(cmd, argv, { windowsHide: true, timeout: 120000 }, e => (e ? no(new Error(`Could not unpack the speech program: ${e.message}`)) : ok())));
      fs.rmSync(engineDir, { recursive: true, force: true }); fs.renameSync(fresh, engineDir); fs.rmSync(pack, { force: true });
    }
    // Tried before the large downloads: if Windows blocks it, nothing more is fetched.
    const r = await syslibs.tried(() => exec(['--list-devices'], { timeout: 60000 }), libs);
    if (r.code !== 0) throw new Error(!r.out.trim() || (r.code >>> 16) === 0xc0e9 ? blockedText : `The speech program does not run here (code ${r.code}).`);
    const keys = Object.keys(files).filter(k => !haveFile(k)), total = keys.reduce((n, k) => n + files[k].bytes, 0);
    let before = 0, last = 0;
    for (const k of keys) {
      await download.fetchFile(files[k], fileOf(k), signal, done => { if (Date.now() - last > 400) { last = Date.now(); send({ type: 'progress', done: before + done, total, text: 'Downloading Chatterbox…' }); } }, say);
      before += files[k].bytes;
    }
    writeState({ fails: undefined, speed: {} });
    log(`[speech] set up (${BUILD})`);
  }
  function remove() {                                      // the user's own voices stay: they are theirs
    if (working) throw new Error('Speech is being made. Wait for it, or stop it first.');
    for (const k of Object.keys(files)) for (const f of [fileOf(k), fileOf(k) + '.part']) fs.rmSync(f, { force: true, maxRetries: 6, retryDelay: 250 });
    try { fs.rmdirSync(models()); } catch { /* not empty */ }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    writeState({ aloud: false });
    log('[speech] removed');
  }

  // ---------- voices ----------
  const voices = () => readState().own.map(v => ({ id: v.id, name: v.name }));
  const inUse = () => { const s = readState(); return voices().some(v => v.id === s.use) ? s.use : 'natural'; };
  function use(id) { if (id !== 'natural' && !voices().some(v => v.id === id)) throw new Error('That voice is gone.'); writeState({ use: id }); }
  function addVoice(name, wav, allowed) {
    if (allowed !== true) throw new Error('Confirm that this is your own voice, or that you have the person\'s permission.');
    name = String(name || '').replace(/[\p{C}<>"`]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) throw new Error('Give the voice a name.');
    if (TAKEN.test(name) || voices().some(v => v.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a voice called ${name}.`);
    const own = readState().own;
    if (own.length >= 12) throw new Error('At most 12 voices of your own. Remove one first.');
    const w = readWav(wav);
    if (!w || w.channels !== 1) throw new Error('The recording could not be read.');
    const seconds = secondsOf(w.pcm, w.rate);
    if (seconds < MIN_SAMPLE) throw new Error(`The recording is too short (${seconds.toFixed(0)} s of speech). About 10 seconds is best.`);
    const id = crypto.randomUUID();
    fs.mkdirSync(ownDir, { recursive: true });
    fs.writeFileSync(path.join(ownDir, `${id}.wav`), writeWav(w.pcm.subarray(0, Math.floor(MAX_SAMPLE * w.rate) * 2), w.rate, ''));
    writeState({ own: [...own, { id, name, at: new Date().toISOString() }], use: id });
    return { id, name };
  }
  function removeVoice(id) {
    const s = readState(), v = s.own.find(x => x.id === id);
    if (!v) throw new Error('That voice is gone.');
    fs.rmSync(path.join(ownDir, `${v.id}.wav`), { force: true });
    writeState({ own: s.own.filter(x => x.id !== id), use: s.use === id ? 'natural' : s.use });
  }

  // ---------- speaking ----------
  function exec(args, { signal, timeout = 0, cwd } = {}) {
    return new Promise((resolve, reject) => {
      const cmd = run ? run[0] : program(), argv = run ? [...run.slice(1), ...args] : args;
      const env = { ...process.env, ...(platform === 'win32' ? {} : { LD_LIBRARY_PATH: engineDir }) };
      let child;
      try { child = spawn(cmd, argv, { cwd: cwd || (run ? undefined : engineDir), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return reject(new Error(blockedText)); }
      procs.add(child);
      let out = '', timer = null, timedOut = false;
      const kill = () => { try { child.kill(); } catch { /* gone */ } };
      if (signal) { if (signal.aborted) kill(); signal.addEventListener('abort', kill, { once: true }); }
      if (timeout) timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
      const take = c => { out = (out + c.toString('utf8')).slice(-60000); };
      child.stdout.on('data', take); child.stderr.on('data', take);
      const end = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', kill); procs.delete(child); };
      child.on('error', e => { end(); reject(new Error(e.code === 'ENOENT' ? 'The speech program is missing. Download it again under "Setup" → Voice & speech.' : blockedText)); });
      child.on('close', code => { end(); resolve({ code, out, timedOut }); });
    });
  }
  // One piece of text -> 16-bit samples. The text goes through a file: it can hold anything, and other programs can not read
  // it off the command line. The program works in the folder with the files, so odd letters in the user's name do no harm.
  async function piece({ text, lang, sample, card, seed }, signal) {
    const box = fs.mkdtempSync(path.join(tmp, 's-')), ref = 'voice' + path.extname(sample);
    try {
      fs.copyFileSync(sample, path.join(box, ref)); fs.writeFileSync(path.join(box, 'text.txt'), text);
      const r = await exec(['-m', fileOf('model'), '-mm', fileOf('sound'), '-c', '4096', ...(card ? ['-ngl', '99'] : ['--device', 'none', '-ngl', '0']), '--tts-lang', lang, '--tts-speaker-file', ref, '--seed', String(seed), '-f', 'text.txt', '-o', 'out.wav'], { signal, timeout: 15 * 60000, cwd: box });
      if (signal && signal.aborted) throw new Error('stopped');
      const out = path.join(box, 'out.wav'), w = r.code === 0 && fs.existsSync(out) ? readWav(fs.readFileSync(out)) : null;
      if (!w) throw new Error(r.timedOut ? 'the speech program took too long' : (r.code >>> 16) === 0xc0e9 ? blockedText : `the speech program stopped (${(r.out.split(/[\r\n]+/).filter(l => /error|failed|lost| E /i.test(l)).pop() || `code ${r.code}`).trim().slice(0, 160)})`);
      return Buffer.from(w.pcm);
    } finally { fs.rmSync(box, { recursive: true, force: true }); }
  }
  // One at a time, in the order they were asked for.
  function inTurn(signal, fn) {
    const mine = tail.then(async () => { if (signal && signal.aborted) throw new Error('stopped'); working++; try { return await fn(); } finally { working--; cardUsed = false; } });
    tail = mine.catch(() => {});
    return mine;
  }
  // With a voice of the user's own (its id). text -> { wav, seconds, took }. lang: two letters; left out, Swedish or English
  // is told from the text.
  function speak({ text, lang, voice }, signal, onProgress = () => {}) {
    return inTurn(signal, async () => {
      if (!installed()) throw new Error(missingBytes() ? 'Chatterbox is not downloaded.' : `the speech program needs ${syslibs.packages(lacks()).join(' and ')}, which this computer does not have. Add it under "Setup" → Voice & speech.`);
      if (!voices().some(v => v.id === voice)) throw new Error('That voice is gone.');
      const list = pieces(text), sample = path.join(ownDir, `${voice}.wav`);
      if (!list.length) throw new Error('there is nothing to read');
      lang = LANGS.includes(lang) ? lang : looksSwedish(text) ? 'sv' : 'en';
      if (!fs.existsSync(sample)) throw new Error('the recording of that voice is missing');
      fs.mkdirSync(tmp, { recursive: true });
      const t0 = Date.now(), parts = [], seed = crypto.randomInt(1, 2 ** 31 - 9);
      let card = readState().fails.n < 2 && await hasCard().catch(() => false);
      cardUsed = !!card;                                   // no ArcAngel meanwhile (2.172.1)
      if (card && await freeChatModel(USES_MIB).catch(() => false)) log('[speech] the chat model made room on the graphics card');
      for (let i = 0; i < list.length; i++) {
        onProgress(progress(i, list.length));
        const job = { text: clean(list[i].text), lang, sample, card, seed };
        let pcm;
        try { pcm = await piece(job, signal); }
        catch (e) {
          if (!card || (signal && signal.aborted)) throw e;
          log(`[speech] on the graphics card: ${e.message}; using the processor`);
          card = job.card = cardUsed = false; pcm = await piece(job, signal);
          writeState({ fails: { build: BUILD, n: readState().fails.n + 1 } });   // twice, and this build stays on the processor
        }
        const n = list[i].text.length;
        if (oddLength(n, secondsOf(pcm))) {
          log(`[speech] ${secondsOf(pcm).toFixed(1)} s for ${n} characters: once more`);
          const again = await piece({ ...job, seed: seed + 7 }, signal), off = p => Math.abs(Math.log(secondsOf(p) * 14 / n || 0.001));
          if (off(again) < off(pcm)) pcm = again;
        }
        parts.push(pcm, Buffer.alloc(Math.round(list[i].pause * RATE) * 2));
      }
      const pcm = Buffer.concat(parts), seconds = secondsOf(pcm), took = (Date.now() - t0) / 1000;
      // Starting takes about 7 s whatever the length, so a short text says little about the speed.
      if (seconds >= 8) writeState({ speed: { card, ratio: Math.round(took / seconds * 100) / 100 } });
      log(`[speech] ${seconds.toFixed(1)} s of speech in ${took.toFixed(1)} s (${lang}, ${card ? 'graphics card' : 'processor'})`);
      return { wav: writeWav(pcm), seconds, took };
    });
  }

  const progress = (i, n) => ({ text: n > 1 ? `Making the speech, part ${i + 1} of ${n}` : 'Making the speech', done: i, total: n });
  // With the natural voice (voice: 'female', 'male' or left out for the one chosen in Setup), on the processor.
  function speakNatural({ text, lang, voice }, signal, onProgress = () => {}) {
    return inTurn(signal, async () => {
      const list = pieces(text), parts = [];
      if (!list.length) throw new Error('there is nothing to read');
      lang = lang || (looksSwedish(text) ? 'sv' : 'en');
      let rate = RATE;
      for (let i = 0; i < list.length; i++) {
        onProgress(progress(i, list.length));
        const w = readWav(await natural({ text: list[i].text, lang, voice }, signal));
        if (signal && signal.aborted) throw new Error('stopped');
        if (!w || w.channels !== 1) throw new Error('the natural voice gave no sound');
        rate = w.rate; parts.push(Buffer.from(w.pcm), Buffer.alloc(Math.round(list[i].pause * rate) * 2));
      }
      const pcm = Buffer.concat(parts);
      return { wav: writeWav(pcm, rate, 'Made with AI in Oakbloom'), seconds: secondsOf(pcm, rate) };
    });
  }

  function status() {
    const s = readState();
    return { supported: supported(), installed: installed(), toDownload: installed() ? 0 : missingBytes(), lacks: supported() ? syslibs.packages(lacks()) : [], asks: syslibs.canAdd(), bytes: engine.bytes + Object.values(files).reduce((n, f) => n + f.bytes, 0),
      voices: voices(), use: inUse(), aloud: s.aloud && installed() && inUse() !== 'natural', speed: s.speed, busy: working > 0 };
  }
  const setAloud = on => { writeState({ aloud: on === true }); };

  // ---------- the model's tool ----------
  // clip(): the newest video in the chat, or null. hasNatural: the natural voice is downloaded. said: what the user wrote in
  // the chat; used: the chat has made speech before. No tool, so no tokens, in a chat that is not about speech.
  const wanted = ({ said = '', used = false }) => used || ABOUT_SPEECH.test(said);
  function tools({ clip = () => null, hasNatural = false, said = '', used = false } = {}) {
    const own = installed() ? voices() : [], all = [...(hasNatural && natural ? NATURAL : []), ...own];
    if (!all.length || !wanted({ said, used })) return null;
    const def = toolDef(all), chosen = own.find(v => v.id === inUse()) || (hasNatural && natural ? null : own[0]);
    return {
      definitions: () => [def],
      has: name => name === 'make_speech',
      label: (name, a) => `Making speech: ${String((a && a.text) || '').slice(0, 80)}`,
      async execute(tool, a, signal, onProgress) {
        const bad = (text, summary) => ({ ok: false, text: `Error: ${text}`, summary, sources: [] });
        const text = String((a && a.text) || '').trim();
        if (!text) return bad('the text was empty.', 'empty text');
        if (text.length > MAX_CHARS) return bad(`the text is too long (${text.length} characters, at most ${MAX_CHARS}). Make it in parts.`, 'too long');
        const over = a.over_video === true ? clip() : null;
        if (a.over_video === true && !over) return bad('there is no video in this chat to put the speech over.', 'no video in the chat');
        const name = String(a.voice || '').trim().toLowerCase(), pick = all.find(x => x.name.toLowerCase() === name);
        const v = pick && (own.includes(pick) ? said.toLowerCase().includes(name) : FEMALE_MALE.test(said)) ? pick : chosen;
        try {
          const r = await (own.includes(v) ? speak : speakNatural)({ text, lang: String(a.language || '').slice(0, 2).toLowerCase(), voice: (v || {}).id }, signal, onProgress);
          const secs = Math.round(r.seconds * 10) / 10;
          return { ok: true, sound: r.wav, over: over || undefined, summary: `${secs} s`, sources: [],
            text: `Done: ${over ? 'the video with the speech over it' : 'the sound file'} (${secs} seconds of speech) is now shown to the user in the chat. ` +
              'You cannot hear it yourself, so do not claim that it came out right. Answer in one or two short sentences, without a link.' };
        } catch (e) {
          if (signal && signal.aborted) return { ok: false, text: 'The user stopped the speech.', summary: 'stopped', sources: [] };
          log(`[speech] make_speech: ${e.message}`);
          return bad(`the speech was not made: ${e.message.replace(/\.$/, '')}. Tell the user so; do not say that there is a sound file.`, e.message);
        }
      },
    };
  }

  function stop() { for (const c of procs) { try { c.kill(); } catch { /* gone */ } } }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* in use */ }
  return { status, install, remove, use, setAloud, addVoice, removeVoice, speak, tools, wanted, stop, installed, onCard: () => cardUsed, dir };
}

const toolDef = (voices = NATURAL) => ({ type: 'function', function: {
  name: 'make_speech',
  description: 'Make a sound file of a voice reading a text (narration, voice-over) and show it to the user in the chat. Only when the user asks for one.',
  parameters: { type: 'object', properties: {
    text: { type: 'string', description: 'Exactly what is said, in the language it is spoken in. Numbers, times and abbreviations written out as words.' },
    language: { type: 'string', description: 'Two-letter code, only if it is not Swedish or English.' },
    voice: { type: 'string', enum: voices.map(v => v.name), description: 'Only if the user names one.' },
    over_video: { type: 'boolean', description: 'Put it over the newest video in this chat (about 2 words per second of it).' },
  }, required: ['text'] } } });

module.exports = { makeSpeech, clean, pieces, readWav, writeWav, oddLength, looksSwedish, DEF: toolDef(), FILES, ENGINES, BUILD, LANGS };
