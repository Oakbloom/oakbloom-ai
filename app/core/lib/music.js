// Oakbloom Core - making music: a whole song from a description and lyrics, with one of two models.
//   ACE-Step 1.5 (ACE Studio and StepFun, MIT) runs in acestep.cpp (MIT, the same ggml base as llama.cpp) as two programs, one after the
//   other: ace-lm plans the song, ace-synth makes the sound.
//   MiniMax Music 3 (its own licence, see terms) runs in llama.cpp's speech program, which lib/speech.js uses too.
// Each program loads, works and ends, so the graphics card is only used while a song is made.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const download = require('./download');
const { unpack } = require('./unpack');
const syslibs = require('./syslibs');

const EXE = process.platform === 'win32' ? '.exe' : '';
const from = base => (name, bytes, sha256) => ({ name, bytes, sha256, url: base + name });
const ACE = from('https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF/resolve/666ac70204440867d8c01ba4b119cc79c95b370a/');
const MINI = from('https://huggingface.co/mradermacher/MiniMax-Music3-GGUF/resolve/551b940bafd6f2de9d41989efb0ca6b9b0bd7751/');
// acestep.cpp publishes no builds, so Oakbloom's own workflow makes them (.github/workflows/music-program.yml).
const OURS = from('https://github.com/oakbloom/oakbloom-ai/releases/download/music-program-dea01b4/');
const speech = require('./speech');
const MODELS = [
  { id: 'ace', name: 'ACE-Step 1.5', maker: 'ACE Studio and StepFun', license: 'MIT', does: 'Songs with singing in many languages, Swedish too, and music without singing. At most 4 minutes long.', typical: 15,
    build: 'dea01b4', programs: ['ace-lm', 'ace-synth'], libs: ['libgomp.so.1', 'libvulkan.so.1'],
    packs: {
      linux: OURS('acestep-dea01b4-linux-x64.tar.gz', 17729662, '1a5a3f03a32d0a3cad384853bd9247feb4a17d74432e9d8524efd6171847f8a2'),
      win32: OURS('acestep-dea01b4-win-x64.zip', 16700181, '12e46fed0390104e49b4ee2c6e152488fe2b330ada398eb3a04e8db8d800d818'),
    },
    usesMib: 5000,                           // room to make on the graphics card
    files: {
      plan: ACE('acestep-5Hz-lm-4B-Q5_K_M.gguf', 3025965984, '938ed7067c8897f66acf4c3a86fc1fa8113d5cd1a5f13e6edec2e03207514e2d'),
      sound: ACE('acestep-v15-turbo-Q8_0.gguf', 2549528000, '288f708a61cfc241013a98a62f98ba331f83fe34d0d3559acdd9b0f6a2f7cd6b'),
      text: ACE('Qwen3-Embedding-0.6B-Q8_0.gguf', 784144960, '972f23255e46adfe744a0eb9a0039f3c63988f65753b0968d776e8b27168c321'),
      vae: ACE('vae-BF16.gguf', 337420928, '0599862ac5d15cd308e1d2e368373aea6c02e25ebd1737ad4a4562a0901b0ef8'),
    } },
  { id: 'minimax', name: 'MiniMax Music 3', maker: 'MiniMax', license: 'MiniMax-Music3 Community License', licenseUrl: 'https://huggingface.co/MiniMaxAI/MiniMax-Music3/blob/main/LICENSE',
    does: 'Songs with singing, made mostly for English and Chinese. Music without singing too, though a voice can slip in. At most 3 minutes long.', typical: 210,
    terms: 'Do not copy other people\'s songs or voices. In a product you sell, show the name MiniMax-Music3, and ask MiniMax first above $20 million a year.',   // that it is made with AI stands over both models
    needs: { ram: 15e9, vram: 11e9, say: '16 GB' },
    build: speech.BUILD, programs: ['llama-tts'], libs: [...speech.ENGINES.linux.libs, 'libvulkan.so.1'], packs: speech.ENGINES,
    usesMib: 11000, longest: 180,             // it took 11.9 GB of an Arc B580 for 3 to 4 minutes
    describe: 5000,                          // its maker's own 1,000 example descriptions have up to 4,900 letters
    files: {
      plan: MINI('MiniMax-Music3.Q5_K_M.gguf', 6149196608, '8084b64091d1f0a5d7bcc64b3f79313438340ee55f5f39df945695f5a661b31d'),
      sound: MINI('MiniMax-Music3.mmproj-Q8_0.gguf', 3706261472, '5a1bfc357047f92e7307ac2fd6fa20227c58e4e7e0271195793ad4adf357eb3e'),
    } },
];
// ACE-Step's own defaults (8192 places, sound decoded in pieces of 1024) want more than a 6 GB card has; 4096 places are enough for the
// longest song here.
const PLACES = ['--max-seq', '4096'], PIECES = ['--vae-chunk', '256'];
const DESCRIBE = 1500;                       // letters of a description, for a model that does not say more (ACE-Step's maker names 512)
const MIN_SECONDS = 10, MAX_SECONDS = 240;
const CODES = 5;                             // ACE-Step's plan has 5 codes for each second of the song
const FRAMES = 25;                           // MiniMax Music 3 makes 25 frames for each second
// MiniMax, without singing: the parts of a song and no words. With only "[instrumental]" it ended after 16 to 41 of 60 seconds (tried).
const NO_SINGING = '[intro]\n[verse]\n[chorus]\n[verse]\n[bridge]\n[chorus]\n[outro]';
const madeWith = m => `Made with AI in Oakbloom (${m.name})`;

const blockedText = process.platform === 'linux' ? 'The music program did not start on this computer.'
  : `Windows blocked the music program because it is not signed. This is most often Smart App Control. ${require('./appcontrol').HOW} The rest of Oakbloom works as before.`;

const sungLines = lyrics => String(lyrics).split('\n').filter(l => /[\p{L}]/u.test(l) && !/^\s*\[.*\]\s*$/.test(l)).length;
// A song's length when the user named none. About 6 seconds for each line that is sung: with 4, the end of a longer text was left out.
// MiniMax ends a song by itself, so there it is only a limit, and a wide one.
function lengthFor(lyrics, wide = false) {
  const lines = sungLines(lyrics);
  return lines ? Math.min(MAX_SECONDS, Math.max(45, Math.round((wide ? lines * 8 + 30 : lines * 6 + 12) / 5) * 5)) : 60;
}
// MiniMax stops in the middle of a note when it reaches its limit: the last seconds of the WAV fade out, in place.
function fadeOut({ pcm, channels, rate }, seconds = 3) {
  const frames = pcm.length / 2 / channels, n = Math.min(Math.floor(frames / 2), Math.round(seconds * rate));
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) { const at = ((frames - n + i) * channels + c) * 2; pcm.writeInt16LE(Math.round(pcm.readInt16LE(at) * (1 - (i + 1) / n) ** 1.5), at); }
}
// The song's name, and that it is made with AI, written into the file: an ID3 tag (v2.3) in front of an MP3, an INFO list after a WAV.
function label(sound, title, made) {
  if (sound.toString('latin1', 0, 4) === 'RIFF') {
    const item = (id, t) => { const b = Buffer.from(t + '\0', 'utf8'), h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b, Buffer.alloc(b.length & 1)]); };
    const items = Buffer.concat([Buffer.from('INFO', 'latin1'), ...(title ? [item('INAM', title)] : []), item('ICMT', made)]), h = Buffer.alloc(8);
    h.write('LIST', 0, 'latin1'); h.writeUInt32LE(items.length, 4);
    const all = Buffer.concat([sound, Buffer.alloc(sound.length & 1), h, items]); all.writeUInt32LE(all.length - 8, 4);
    return all;
  }
  const utf16 = t => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, 'utf16le')]), end = Buffer.alloc(2);
  const frame = (id, body) => { const h = Buffer.alloc(10); h.write(id, 0, 'latin1'); h.writeUInt32BE(body.length, 4); return Buffer.concat([h, body]); };
  const frames = Buffer.concat([...(title ? [frame('TIT2', Buffer.concat([Buffer.from([1]), utf16(title)]))] : []),
    frame('COMM', Buffer.concat([Buffer.from([1]), Buffer.from('eng', 'latin1'), utf16(''), end, utf16(made)]))]);
  const h = Buffer.from('ID3\x03\0\0\0\0\0\0', 'latin1'), n = frames.length;
  for (let i = 0; i < 4; i++) h[6 + i] = (n >> (7 * (3 - i))) & 0x7f;
  return Buffer.concat([h, frames, sound]);
}

// A chat gets the tool once it is about making music, so no other chat pays for it: a word for making and one for music near it.
const MUSIC = '(?:songs?|music|melod(?:y|ies)|tunes?|jingles?|lullab(?:y|ies)|instrumentals?|soundtracks?|beats?|\\p{L}*(?:låt(?:en|ar|arna)?|sång(?:en|er|erna)?|musik(?:en)?|melodi(?:n|er)?|visa|jingel|lied(?:er)?)|canci(?:ón|ones)|chansons?|música|musique)';
const MAKE = '(?:make|making|create|generate|compose|write|produce|sing|record|gör|göra|skapa|generera|komponera|skriv|skriva|sjung|sjunga|spela in|mach\\p{L}*|erstell\\p{L}*|haz|crea\\p{L}*|fais|compon\\p{L}*)';
const ABOUT_MUSIC = new RegExp(`(?<!\\p{L})${MAKE}(?!\\p{L})[^\\n]{0,80}(?<!\\p{L})${MUSIC}(?!\\p{L})|(?<!\\p{L})(?:want|need|like|vill ha|behöver|önskar)(?!\\p{L})[^\\n]{0,40}(?<!\\p{L})${MUSIC}(?!\\p{L})|(?<!\\p{L})(?:ace-?step|sing it|sjung den)(?!\\p{L})`, 'iu');
const wanted = ({ said = '', used = false }) => used || ABOUT_MUSIC.test(said);

const DEF = { type: 'function', function: {
  name: 'make_music',
  description: 'Make a song or a piece of music on this computer and show it in the chat. Only when the user asks for music to listen to.',
  parameters: { type: 'object', properties: {
    title: { type: 'string', description: 'A short name.' },
    style: { type: 'string', description: 'How it sounds, ALWAYS IN ENGLISH, 1-3 sentences: genre, mood, tempo, instruments, kind of voice.' },
    lyrics: { type: 'string', description: 'What is sung, in the language it is sung in, with a line [Verse], [Chorus] or [Bridge] above each part. Leave out for music without singing.' },
    language: { type: 'string', description: 'Two-letter code of the language of the lyrics.' },
    seconds: { type: 'integer', description: `${MIN_SECONDS}-${MAX_SECONDS}, if the user names a length.` },
  }, required: ['title', 'style'] } } };

// MiniMax's licence asks for a guard against copying real artists, so its model gets no request to sound like one by name.
const PLACE = '(?!\\p{Lu}\\p{L}*(?:ish|ese|ian|ean|ican|ench|utch|reek|ltic|rdic|abic|atin)(?!\\p{L}))', WHO = `${PLACE}\\p{Lu}[\\p{L}\\d]+`;
const NAMED = new RegExp(`(?<!\\p{L})(?:in the (?:style|vein|manner|spirit) of|(?:sounds?|sings?|singing|sounding) (?:just |exactly )?like|(?:the )?voice of|sung by|inspired by|reminiscent of|similar to|à la|imitat\\w+|impersonat\\w+)\\s+(?:the\\s+)?(${WHO})|(?<!\\p{L})(${WHO})[- ](?:style|esque|like)(?!\\p{L})`, 'u');
// The same in the user's own words ("låter som Adele"); then that name may not stand in the description at all.
const ASKED = new RegExp(`(?<!\\p{L})(?:like|as|style of|voice of|som|stil|röst|av|by)\\s+(?:the\\s+)?(${WHO})`, 'gu');
const artistIn = (style, said = '') => {
  const m = NAMED.exec(style); if (m) return m[1] || m[2];
  return [...String(said).matchAll(ASKED)].map(x => x[1]).find(n => new RegExp(`(?<!\\p{L})${n}(?!\\p{L})`, 'u').test(style)) || '';
};
// Models like to choose a length by themselves (2 to 4 minutes, where the user said "short"). It only counts when the user named one.
const LENGTH = /\d|(?<!\p{L})(?:(?:half )?(?:a|one|two|three|four|en|ett|två|tre|fyra|halv) )?(?:minut\p{L}*|second\p{L}*|sekund\p{L}*)/iu;
const UNIT = /\d:\d\d|(?<!\p{L})(?:min(?:ut\p{L}*)?|se[ck](?:ond\p{L}*|und\p{L}*)?)(?!\p{L})/iu;   // a length for sure, not "120 bpm"
// "A short song": the models write a full one all the same, and its words decide the length. What was said last counts.
const SHORT = 8, SIZE = new RegExp(`(?<!\\p{L})(?:(short|brief|kort|korta|kurz\\p{L}*|court|courte|cort[ao])|longe?r?|lång|långa|längre|lange[nrs]?|larg[ao])(?!\\p{L})[^\\n.,]{0,40}(?<!\\p{L})${MUSIC}(?!\\p{L})`, 'giu');
const wantsShort = said => { const all = [...String(said).matchAll(SIZE)]; return !!all.length && !!all.at(-1)[1]; };

function makeMusic({ root, log = () => {}, freeChatModel = async () => false, run = null, list = MODELS, platform = process.platform, models = () => path.join(root, 'music', 'models') }) {
  const dir = path.join(root, 'music'), tmp = path.join(dir, 'tmp'), stateFile = path.join(dir, 'state.json');
  const readState = () => { let s = {}; try { s = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch { /* none yet */ } return { use: String(s.use || ''), speeds: s.speeds || {} }; };
  const writeState = patch => { fs.mkdirSync(dir, { recursive: true }); require('./safefile').write(stateFile, JSON.stringify({ ...readState(), ...patch }, null, 1)); };
  const engineDir = m => path.join(dir, 'engine', m.build);
  const program = (m, name) => path.join(engineDir(m), name + EXE);
  const fileOf = (m, k) => path.join(models(), m.files[k].name);
  const haveFile = (m, k) => { try { return fs.statSync(fileOf(m, k)).size === m.files[k].bytes; } catch { return false; } };
  const haveEngine = m => !!run || m.programs.every(n => fs.existsSync(program(m, n)));
  const supported = () => !!run || ((platform === 'win32' || platform === 'linux') && os.arch() === 'x64');
  const has = m => haveEngine(m) && Object.keys(m.files).every(k => haveFile(m, k));
  const byId = id => { const m = list.find(x => x.id === id); if (!m) throw new Error('There is no such music model.'); return m; };
  // The one chosen in Setup, or else the first that is there.
  const inUse = () => { const s = readState(); return list.find(m => m.id === s.use && has(m)) || list.find(has) || null; };
  const installed = () => !!inUse();
  const procs = new Set();
  let busy = false;

  // ---------- setting up ----------
  const pack = m => m.packs[platform] || m.packs.win32;
  const missingBytes = m => (haveEngine(m) ? 0 : pack(m).bytes) + Object.keys(m.files).filter(k => !haveFile(m, k)).reduce((n, k) => {
    let part = 0; try { part = fs.statSync(fileOf(m, k) + '.part').size; } catch { /* not begun */ }
    return n + Math.max(0, m.files[k].bytes - part);
  }, 0);
  async function install(id, send = () => {}, signal) {
    const m = byId(id), first = !installed(), say = t => log(`[music] ${t}`);
    if (!supported()) throw new Error('Making music needs Windows or Linux on an ordinary (x64) computer for now.');
    const need = missingBytes(m);
    fs.mkdirSync(models(), { recursive: true });
    const st = fs.statfsSync(models()), free = st.bavail * st.bsize;
    if (free < need + 1e9) throw new Error(`Not enough disk space: ${(need / 1e9).toFixed(1)} GB is needed, and ${(free / 1e9).toFixed(1)} GB is free.`);
    // Without libvulkan it would work on the processor, and say nothing about it.
    const libs = { what: 'The music program', send, signal, log };
    if (!run && platform === 'linux') await syslibs.ensure(m.libs, libs);
    if (!haveEngine(m)) {
      send({ type: 'status', text: 'Downloading the music program…' });
      const p = pack(m), at = path.join(dir, path.basename(p.url));
      await download.fetchFile(p, at, signal, done => send({ type: 'progress', done, total: p.bytes, text: 'Downloading the music program…' }), say);
      fs.mkdirSync(path.dirname(engineDir(m)), { recursive: true });
      await unpack(at, engineDir(m), { what: 'the music program', strip: m.id === 'minimax' && platform !== 'win32' });
    }
    // Tried before the large downloads: if Windows blocks it, nothing more is fetched.
    const r = await syslibs.tried(() => exec(m, m.programs[0], ['--help'], { timeout: 60000 }), libs);
    if (!/usage:/i.test(r.out)) throw new Error(!r.out.trim() || (r.code >>> 16) === 0xc0e9 ? blockedText : `The music program does not run here (${lastWords(r)}).`);
    const keys = Object.keys(m.files).filter(k => !haveFile(m, k)), total = keys.reduce((n, k) => n + m.files[k].bytes, 0);
    let before = 0, last = 0;
    for (const k of keys) {
      await download.fetchFile(m.files[k], fileOf(m, k), signal, done => { if (Date.now() - last > 400) { last = Date.now(); send({ type: 'progress', done: before + done, total, text: `Downloading ${m.name}…` }); } }, say);
      before += m.files[k].bytes;
    }
    if (first) writeState({ use: m.id });
    say(`set up: ${m.name} (${m.build})`);
  }
  function use(id) { const m = byId(id); if (!has(m)) throw new Error(`${m.name} is not downloaded.`); writeState({ use: m.id }); }
  function remove(id) {
    const m = byId(id);
    if (busy) throw new Error('Music is being made. Wait for it, or stop it first.');
    for (const k of Object.keys(m.files)) for (const f of [fileOf(m, k), fileOf(m, k) + '.part']) fs.rmSync(f, { force: true, maxRetries: 6, retryDelay: 250 });
    try { fs.rmdirSync(models()); } catch { /* not empty */ }
    if (!run) fs.rmSync(engineDir(m), { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    log(`[music] removed: ${m.name}`);
  }

  // ---------- running the programs ----------
  function exec(m, name, args, { signal, onLine = () => {}, timeout = 0, cwd } = {}) {
    return new Promise((resolve, reject) => {
      const cmd = run ? run[0] : program(m, name), argv = run ? [...run.slice(1), name, ...args] : args;
      const env = { ...process.env, ...(platform === 'win32' || run ? {} : { LD_LIBRARY_PATH: engineDir(m) }) };
      let child;
      try { child = spawn(cmd, argv, { cwd: cwd || (run ? undefined : engineDir(m)), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return reject(new Error(blockedText)); }
      procs.add(child);
      let out = '', buf = '', timer = null, timedOut = false;
      const kill = () => { try { child.kill(); } catch { /* gone */ } };
      if (signal) { if (signal.aborted) kill(); signal.addEventListener('abort', kill, { once: true }); }
      if (timeout) timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
      const take = c => {
        const s = c.toString('utf8'); out = (out + s).slice(-60000); buf += s;
        const parts = buf.split(/[\r\n]+/); buf = parts.pop();
        for (const l of parts) if (l.trim()) onLine(l);
      };
      child.stdout.on('data', take); child.stderr.on('data', take);
      const end = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', kill); procs.delete(child); };
      child.on('error', e => { end(); reject(new Error(e.code === 'ENOENT' ? 'The music program is missing.' : blockedText)); });
      child.on('close', code => { end(); resolve({ code, out, timedOut }); });
    });
  }
  const lastWords = r => (r.out.split(/[\r\n]+/).filter(l => /error|fatal|failed|device ?lost/i.test(l)).pop() || `code ${r.code}`).trim().slice(0, 160);

  // { style, lyrics, language, seconds } -> { sound, seconds, took, model }
  async function make(job, signal, onProgress = () => {}) {
    const m = inUse();
    if (!m) throw new Error('No music model is downloaded.');
    if (busy) throw new Error('Other music is being made. Try again when it is done.');
    busy = true;
    try { return await makeNow(m, job, signal, onProgress); } finally { busy = false; }
  }
  // One try with ACE-Step: { r: the last program's end, sound: the MP3, or null }.
  async function ace(m, { style, lyrics, language, duration, box }, step, onProgress) {
    const ask = path.join(box, 'song.json'), planned = path.join(box, 'song0.json'), made = path.join(box, 'song00.mp3'), all = duration * CODES;
    for (const f of [planned, made]) fs.rmSync(f, { force: true });
    fs.writeFileSync(ask, JSON.stringify({ caption: style, lyrics: lyrics || '[Instrumental]', duration, ...(lyrics && /^[a-z]{2}$/.test(language || '') ? { vocal_language: language } : {}),
      lm_model: m.files.plan.name, synth_model: m.files.sound.name, output_format: 'mp3', mp3_bitrate: 192 }));
    let r = await step('ace-lm', ['--models', models(), '--request', ask, ...PLACES], l => {
      const n = /\[LM-Phase2\] Step \d+, \d+ active, (\d+) total codes/.exec(l);
      if (n) onProgress({ text: 'Planning the song', done: Math.min(all, +n[1]), total: all }); else if (/\[LM-Phase1\]/.test(l)) onProgress({ text: 'Planning the song' });
    });
    if (r.code !== 0 || !fs.existsSync(planned)) return { r, sound: null };
    onProgress({ text: 'Making the sound' });
    r = await step('ace-synth', ['--models', models(), '--request', planned, ...PIECES], l => {
      const n = /\[DiT\] Step (\d+)\/(\d+)/.exec(l);
      if (n) onProgress(+n[1] < +n[2] ? { text: 'Making the sound', done: +n[1], total: +n[2] } : { text: 'Finishing the sound' });
    });
    return { r, seconds: duration, sound: r.code === 0 && fs.existsSync(made) && fs.statSync(made).size > 1000 ? fs.readFileSync(made) : null };
  }
  // The same with MiniMax Music 3, which ends the song itself: the length is only the most it may be.
  async function minimax(m, { style, lyrics, duration, box, attempt }, step, onProgress) {
    const text = `[Tags]\n${style.replace(/\s+/g, ' ')}\n[Lyrics]\n${lyrics || NO_SINGING}\n`, frames = duration * FRAMES, made = path.join(box, 'song.wav');
    fs.rmSync(made, { force: true }); fs.writeFileSync(path.join(box, 'song.txt'), text);
    // The program does not count the sound part (5 GB) when it fits itself to the card, so its memory for the song is kept small, and the
    // second try leaves a third of the planning to the processor.
    // Two passes share the places, and the whole text counts in both. A token is about three bytes or more (Swedish 3.0, English and Chinese 3.5,
    // measured with Qwen's tokens); with too few places the song ends before its time.
    const places = Math.ceil(2 * (frames + 64 + Buffer.byteLength(text) / 3) / 1024) * 1024;
    onProgress({ text: 'Making the song' });
    const r = await step('llama-tts', ['-m', fileOf(m, 'plan'), '-mm', fileOf(m, 'sound'), '-c', String(places), '-ctk', 'q8_0', '-ctv', 'q8_0', ...(attempt > 1 ? ['-ngl', '24'] : []), '-n', String(frames), '-f', 'song.txt', '-o', 'song.wav'], l => {
      const n = /frames generated: (\d+)/.exec(l);
      if (n) onProgress(+n[1] < frames - 4 ? { text: 'Making the song', done: +n[1], total: frames } : { text: 'Finishing the sound' });
    });
    const wav = r.code === 0 && fs.existsSync(made) ? fs.readFileSync(made) : null, w = wav && speech.readWav(wav);
    if (!w) return { r, sound: null };
    const long = w.pcm.length / 2 / w.channels / w.rate, seconds = Math.round(long);
    if (long > duration - 1) fadeOut(w);
    return seconds < MIN_SECONDS / 2 ? { r: { code: 0, out: 'error: the song ended at once' }, sound: null } : { r, seconds, sound: wav };
  }
  async function makeNow(m, { style, lyrics, language, seconds }, signal, onProgress) {
    const sung = /[\p{L}]/u.test(String(lyrics || '').replace(/\[[^\]]*\]/g, ''));
    const duration = Math.min(m.longest || MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(Number(seconds) || lengthFor(sung ? lyrics : '', m.id === 'minimax')))), t0 = Date.now();
    fs.mkdirSync(tmp, { recursive: true });
    const box = fs.mkdtempSync(path.join(tmp, 'm-'));
    let card = '';
    const step = async (name, args, onLine) => {
      const r = await exec(m, name, args, { signal, cwd: box, onLine: l => { const b = /\[Load\] \S+ backend: (\S+)/.exec(l); if (b) card = b[1]; onLine(l); } });
      if (signal && signal.aborted) throw new Error('stopped');
      return r;
    };
    try {
      onProgress({ text: 'Getting ready' });
      if (await freeChatModel(m.usesMib).catch(() => false)) { log('[music] the chat model made room on the graphics card'); await new Promise(x => setTimeout(x, run ? 20 : 1500)); }
      for (let attempt = 1; ; attempt++) {
        const { r, sound, seconds: got } = await (m.id === 'minimax' ? minimax : ace)(m, { style, lyrics: sung ? lyrics : '', language, duration, box, attempt }, step, onProgress);
        if (sound) {
          const took = (Date.now() - t0) / 1000;
          writeState({ speeds: { ...readState().speeds, [m.id]: { card, ratio: Math.round(took / got * 100) / 100, of: Math.round(got) } } });
          log(`[music] ${m.name}: ${got} s of music in ${took.toFixed(1)} s${card ? ` (${card})` : ''}`);
          return { sound, seconds: got, took, model: m };
        }
        log(`[music] ${m.name} failed: ${lastWords(r)}`);
        if (attempt >= 2) throw new Error(`the music program stopped (${lastWords(r)})`);
        await freeChatModel().catch(() => false);
        onProgress({ text: 'The music program stopped. Trying again' });
        await new Promise(x => setTimeout(x, run ? 20 : 3000));
      }
    } finally { fs.rmSync(box, { recursive: true, force: true }); }
  }

  function status() {
    const now = inUse(), speeds = readState().speeds;
    return { supported: supported(), busy, models: list.map(m => ({ id: m.id, name: m.name, maker: m.maker, license: m.license, licenseUrl: m.licenseUrl, does: m.does, typical: m.typical, cardBytes: m.usesMib * 1048576, terms: m.terms, needs: m.needs, installed: has(m), filesHere: Object.keys(m.files).every(k => haveFile(m, k)), inUse: m === now,
      toDownload: missingBytes(m), bytes: Object.values(m.files).reduce((n, f) => n + f.bytes, 0), speed: speeds[m.id] || null })) };
  }

  // ---------- the model's tool ----------
  function tools(about = {}) {
    if (!installed() || !wanted(about)) return null;
    let shorter = false;                         // asked for once in an answer, then what comes is sung
    return {
      definitions: () => [DEF],
      has: name => name === 'make_music',
      label: (name, a) => `Making music: ${String((a && a.title) || '').slice(0, 80)}`,
      async execute(name, a, signal, onProgress) {
        const bad = (text, summary) => ({ ok: false, text: `Error: ${text}`, summary, sources: [] });
        const now = inUse(), most = (now && now.describe) || DESCRIBE, whole = String((a && a.style) || '').trim(), style = whole.slice(0, most), title = String((a && a.title) || '').trim().slice(0, 100);
        if (!style) return bad('the style was empty.', 'empty style');
        const lyrics = String(a.lyrics || '').replace(/\r/g, '').trim();
        if (lyrics.length > 3000) return bad(`the lyrics are too long (${lyrics.length} characters, at most 3000). Shorten them.`, 'too long');
        if (!shorter && sungLines(lyrics) > SHORT + 4 && wantsShort(about.said) && !LENGTH.test(about.said)) {
          shorter = true;
          return bad(`the user asked for a short song, and these lyrics have ${sungLines(lyrics)} lines. Send it again with one verse and one chorus, at most ${SHORT} lines in all.`, 'too long for a short song');
        }
        const who = now && now.id === 'minimax' && artistIn(style, about.said);
        if (who) return bad(`this music model may not copy a real artist (${who}). Describe the sound itself instead: genre, tempo, instruments, kind of voice.`, 'names an artist');
        try {
          const want = LENGTH.test(about.said || '') ? Math.min(MAX_SECONDS, Number(a.seconds) || 0) : 0;
          const r = await make({ style, lyrics, language: String(a.language || '').slice(0, 2).toLowerCase(), seconds: want }, signal, onProgress);
          // 2.215: MiniMax ends a song when its words are sung (seen: 120 and 162 s of the 180 asked for, and the answer said nothing).
          const less = want && UNIT.test(about.said) && r.seconds < want * 0.92 ? ` The user asked for ${want} seconds: tell them that the song came out shorter, ${r.seconds} seconds.` : '';
          return { ok: true, sound: label(r.sound, title, madeWith(r.model)), summary: `${r.seconds} s`, sources: [],
            text: `Done: the music (${r.seconds} seconds) is now shown to the user in the chat.${whole.length > most ? ` Only the first ${most} characters of the style were used: tell the user that.` : ''}${less} You cannot hear it yourself, so do not say how it sounds or that it came out right. Answer in one or two short sentences, without a link.` };
        } catch (e) {
          if (signal && signal.aborted) return { ok: false, text: 'The user stopped the music.', summary: 'stopped', sources: [] };
          log(`[music] make_music: ${e.message}`);
          return bad(`the music was not made: ${e.message.replace(/\.$/, '')}. Tell the user so; do not say that there is a song.`, e.message);
        }
      },
    };
  }

  // 2.207: "a song with ACE-Step" made the model look for a separate ACE-Step tool in the package lists and the registry. The answer to such a
  // search, at once; null: it is about something else.
  function named(query) {
    const q = String(query || '').toLowerCase().replace(/[^a-z0-9]/g, ''), m = list.find(x => q.includes({ ace: 'acestep', minimax: 'minimaxmusic' }[x.id])), now = m && inUse();
    if (!m) return null;
    if (now) return { ok: true, sources: [], summary: 'built in', text: `${m.name} is built into Oakbloom: your make_music tool makes the song${now === m ? ' with it' : `, now with ${now.name}. The user can choose ${m.name} under Setup, "Pictures, video & music"`}. Call make_music.` };
    return { ok: true, sources: [], summary: 'not downloaded', text: `${m.name} is built into Oakbloom but not downloaded yet. Tell the user to download it under Setup, "Pictures, video & music".` };
  }

  function stop() { for (const c of procs) { try { c.kill(); } catch { /* gone */ } } }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* in use */ }
  return { status, install, use, remove, make, tools, named, stop, installed, isBusy: () => busy, dir };
}

module.exports = { makeMusic, wanted, lengthFor, label, DEF, MODELS, artistIn, wantsShort };
