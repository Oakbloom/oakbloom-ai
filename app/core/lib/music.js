// Oakbloom Core - making music (test version, not released). ACE-Step 1.5 (ACE Studio and StepFun, MIT) makes a whole song from a
// description and lyrics. It runs in acestep.cpp (MIT, the same ggml base as llama.cpp) as two programs, one after the other: ace-lm plans
// the song, ace-synth makes the sound. Each loads, works and ends, so the graphics card is only used while a song is made.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const download = require('./download');

// acestep.cpp has no ready Linux build to download, so the test version brings its own, built from this commit: music/engine/<BUILD>
// in Oakbloom's folder.
const BUILD = 'dea01b4';
const EXE = process.platform === 'win32' ? '.exe' : '';
const HF = 'https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF/resolve/666ac70204440867d8c01ba4b119cc79c95b370a/';
const file = (name, bytes, sha256) => ({ name, bytes, sha256, url: HF + name });
const FILES = {
  plan: file('acestep-5Hz-lm-4B-Q5_K_M.gguf', 3025965984, '938ed7067c8897f66acf4c3a86fc1fa8113d5cd1a5f13e6edec2e03207514e2d'),
  sound: file('acestep-v15-turbo-Q8_0.gguf', 2549528000, '288f708a61cfc241013a98a62f98ba331f83fe34d0d3559acdd9b0f6a2f7cd6b'),
  text: file('Qwen3-Embedding-0.6B-Q8_0.gguf', 784144960, '972f23255e46adfe744a0eb9a0039f3c63988f65753b0968d776e8b27168c321'),
  vae: file('vae-BF16.gguf', 337420928, '0599862ac5d15cd308e1d2e368373aea6c02e25ebd1737ad4a4562a0901b0ef8'),
};
// The program loads one model at a time. Its own defaults (8192 places, sound decoded in pieces of 1024) want more than a 6 GB card has;
// 4096 places are enough for the longest song here.
const PLACES = ['--max-seq', '4096'], PIECES = ['--vae-chunk', '256'];
const USES_MIB = 5000;                       // room to make on the graphics card: an estimate (the plan's 2.9 GB and its memory), not measured
const MIN_SECONDS = 10, MAX_SECONDS = 240;
const CODES = 5;                             // the plan has 5 codes for each second of the song
const MADE_WITH = 'Made with AI in Oakbloom (ACE-Step 1.5)';

const blockedText = process.platform === 'linux' ? 'The music program did not start on this computer.'
  : `Windows blocked the music program because it is not signed. This is most often Smart App Control. ${require('./appcontrol').HOW} The rest of Oakbloom works as before.`;

// A song's length when the user named none: about 4 seconds for each line that is sung, and room for an intro and an ending.
function lengthFor(lyrics) {
  const lines = String(lyrics).split('\n').filter(l => /[\p{L}]/u.test(l) && !/^\s*\[.*\]\s*$/.test(l)).length;
  return lines ? Math.min(MAX_SECONDS, Math.max(45, Math.round((lines * 4 + 25) / 5) * 5)) : 60;
}
// An ID3 tag (v2.3) in front of an MP3: the song's name, and that it is made with AI.
function label(mp3, title) {
  const utf16 = t => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, 'utf16le')]), end = Buffer.alloc(2);
  const frame = (id, body) => { const h = Buffer.alloc(10); h.write(id, 0, 'latin1'); h.writeUInt32BE(body.length, 4); return Buffer.concat([h, body]); };
  const frames = Buffer.concat([...(title ? [frame('TIT2', Buffer.concat([Buffer.from([1]), utf16(title)]))] : []),
    frame('COMM', Buffer.concat([Buffer.from([1]), Buffer.from('eng', 'latin1'), utf16(''), end, utf16(MADE_WITH)]))]);
  const h = Buffer.from('ID3\x03\0\0\0\0\0\0', 'latin1'), n = frames.length;
  for (let i = 0; i < 4; i++) h[6 + i] = (n >> (7 * (3 - i))) & 0x7f;
  return Buffer.concat([h, frames, mp3]);
}

// A chat gets the tool once it is about making music, so no other chat pays for it: a word for making and one for music near it.
const MUSIC = '(?:songs?|music|melod(?:y|ies)|tunes?|jingles?|lullab(?:y|ies)|instrumentals?|soundtracks?|beats?|\\p{L}*(?:låt(?:en|ar|arna)?|sång(?:en|er|erna)?|musik(?:en)?|melodi(?:n|er)?|visa|jingel|lied(?:er)?)|canci(?:ón|ones)|chansons?|música|musique)';
const MAKE = '(?:make|making|create|generate|compose|write|produce|sing|record|gör|göra|skapa|generera|komponera|skriv|skriva|sjung|sjunga|spela in|mach\\p{L}*|erstell\\p{L}*|haz|crea\\p{L}*|fais|compon\\p{L}*)';
const ABOUT_MUSIC = new RegExp(`(?<!\\p{L})${MAKE}(?!\\p{L})[^\\n]{0,80}(?<!\\p{L})${MUSIC}(?!\\p{L})|(?<!\\p{L})(?:want|need|like|vill ha|behöver|önskar)(?!\\p{L})[^\\n]{0,40}(?<!\\p{L})${MUSIC}(?!\\p{L})|(?<!\\p{L})(?:ace-?step|sing it|sjung den)(?!\\p{L})`, 'iu');
const wanted = ({ said = '', used = false }) => used || ABOUT_MUSIC.test(said);

const DEF = { type: 'function', function: {
  name: 'make_music',
  description: 'Make a song or a piece of music on this computer and show it to the user in the chat as a sound file. Only when the user asks for music to listen to.',
  parameters: { type: 'object', properties: {
    title: { type: 'string', description: 'A short name for it.' },
    style: { type: 'string', description: 'How it sounds, ALWAYS IN ENGLISH, 1-3 sentences: genre, mood, tempo, instruments, kind of voice.' },
    lyrics: { type: 'string', description: 'What is sung, in the language it is sung in, with a line [Verse], [Chorus] or [Bridge] above each part. Leave out for music without singing.' },
    language: { type: 'string', description: 'Two-letter code of the language of the lyrics.' },
    seconds: { type: 'integer', description: `${MIN_SECONDS}-${MAX_SECONDS}. Only if the user names a length.` },
  }, required: ['title', 'style'] } } };

function makeMusic({ root, log = () => {}, freeChatModel = async () => false, run = null, files = FILES, platform = process.platform, models = () => path.join(root, 'music', 'models') }) {
  const dir = path.join(root, 'music'), engineDir = path.join(dir, 'engine', BUILD), tmp = path.join(dir, 'tmp'), stateFile = path.join(dir, 'state.json');
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch { return {}; } };
  const writeState = patch => { fs.mkdirSync(dir, { recursive: true }); require('./safefile').write(stateFile, JSON.stringify({ ...readState(), ...patch }, null, 1)); };
  const program = name => path.join(engineDir, name + EXE);
  const fileOf = k => path.join(models(), files[k].name);
  const haveFile = k => { try { return fs.statSync(fileOf(k)).size === files[k].bytes; } catch { return false; } };
  const haveEngine = () => !!run || ['ace-lm', 'ace-synth'].every(n => fs.existsSync(program(n)));
  const supported = () => !!run || ((platform === 'win32' || platform === 'linux') && os.arch() === 'x64');
  const installed = () => haveEngine() && Object.keys(files).every(haveFile);
  const procs = new Set();
  let busy = false;

  // ---------- setting up ----------
  const missingBytes = () => Object.keys(files).filter(k => !haveFile(k)).reduce((n, k) => {
    let part = 0; try { part = fs.statSync(fileOf(k) + '.part').size; } catch { /* not begun */ }
    return n + Math.max(0, files[k].bytes - part);
  }, 0);
  async function install(send = () => {}, signal) {
    if (!supported()) throw new Error('Making music needs Windows or Linux on an ordinary (x64) computer for now.');
    if (!haveEngine()) throw new Error('This copy of Oakbloom came without the music program.');
    const need = missingBytes();
    fs.mkdirSync(models(), { recursive: true });
    const st = fs.statfsSync(models()), free = st.bavail * st.bsize;
    if (free < need + 1e9) throw new Error(`Not enough disk space: ${(need / 1e9).toFixed(1)} GB is needed, and ${(free / 1e9).toFixed(1)} GB is free.`);
    // Without libvulkan it would work on the processor, and say nothing about it.
    if (!run && platform === 'linux') await require('./syslibs').ensure(['libgomp.so.1', 'libvulkan.so.1'], { what: 'The music program', send, signal, log });
    // Tried before the large downloads. Without a job it only says how it is used.
    const r = await exec('ace-lm', [], { timeout: 60000 });
    if (!/Usage:/.test(r.out)) throw new Error(!r.out.trim() || (r.code >>> 16) === 0xc0e9 ? blockedText : `The music program does not run here (${lastWords(r)}).`);
    const keys = Object.keys(files).filter(k => !haveFile(k)), total = keys.reduce((n, k) => n + files[k].bytes, 0);
    let before = 0, last = 0;
    for (const k of keys) {
      await download.fetchFile(files[k], fileOf(k), signal, done => { if (Date.now() - last > 400) { last = Date.now(); send({ type: 'progress', done: before + done, total, text: 'Downloading ACE-Step…' }); } }, t => log(`[music] ${t}`));
      before += files[k].bytes;
    }
    log(`[music] set up (${BUILD})`);
  }
  // The program stays: it came with this copy and can not be downloaded again.
  function remove() {
    if (busy) throw new Error('Music is being made. Wait for it, or stop it first.');
    for (const k of Object.keys(files)) for (const f of [fileOf(k), fileOf(k) + '.part']) fs.rmSync(f, { force: true, maxRetries: 6, retryDelay: 250 });
    try { fs.rmdirSync(models()); } catch { /* not empty */ }
    log('[music] removed');
  }

  // ---------- running the programs ----------
  function exec(name, args, { signal, onLine = () => {}, timeout = 0 } = {}) {
    return new Promise((resolve, reject) => {
      const cmd = run ? run[0] : program(name), argv = run ? [...run.slice(1), name, ...args] : args;
      const env = { ...process.env, ...(platform === 'win32' || run ? {} : { LD_LIBRARY_PATH: engineDir }) };
      let child;
      try { child = spawn(cmd, argv, { cwd: run ? undefined : engineDir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return reject(new Error(blockedText)); }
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

  // { style, lyrics, language, seconds } -> { mp3, seconds, took }
  async function make(job, signal, onProgress = () => {}) {
    if (!installed()) throw new Error('ACE-Step is not downloaded.');
    if (busy) throw new Error('Other music is being made. Try again when it is done.');
    busy = true;
    try { return await makeNow(job, signal, onProgress); } finally { busy = false; }
  }
  async function makeNow({ style, lyrics, language, seconds }, signal, onProgress) {
    const sung = /[\p{L}]/u.test(String(lyrics || '').replace(/\[[^\]]*\]/g, ''));
    const duration = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(Number(seconds) || lengthFor(sung ? lyrics : '')))), t0 = Date.now();
    fs.mkdirSync(tmp, { recursive: true });
    const box = fs.mkdtempSync(path.join(tmp, 'm-')), ask = path.join(box, 'song.json');
    let card = '';
    const step = async (name, args, onLine) => {
      const r = await exec(name, ['--models', models(), ...args], { signal, onLine: l => { const b = /\[Load\] \S+ backend: (\S+)/.exec(l); if (b) card = b[1]; onLine(l); } });
      if (signal && signal.aborted) throw new Error('stopped');
      return r;
    };
    try {
      onProgress({ text: 'Getting ready' });
      if (await freeChatModel(USES_MIB).catch(() => false)) { log('[music] the chat model made room on the graphics card'); await new Promise(x => setTimeout(x, run ? 20 : 1500)); }
      fs.writeFileSync(ask, JSON.stringify({ caption: style, lyrics: sung ? lyrics : '[Instrumental]', duration, ...(sung && /^[a-z]{2}$/.test(language || '') ? { vocal_language: language } : {}),
        lm_model: files.plan.name, synth_model: files.sound.name, output_format: 'mp3', mp3_bitrate: 192 }));
      for (let attempt = 1; ; attempt++) {
        let steps = 0;
        const all = duration * CODES;
        let r = await step('ace-lm', ['--request', ask, ...PLACES], l => {
          const m = /\[LM-Phase2\] Step \d+, \d+ active, (\d+) total codes/.exec(l);
          if (m) onProgress({ text: 'Planning the song', done: Math.min(all, +m[1]), total: all }); else if (/\[LM-Phase1\]/.test(l)) onProgress({ text: 'Planning the song' });
        });
        const planned = path.join(box, 'song0.json'), made = path.join(box, 'song00.mp3');
        if (r.code === 0 && fs.existsSync(planned)) {
          onProgress({ text: 'Making the sound' });
          r = await step('ace-synth', ['--request', planned, ...PIECES], l => {
            const m = /\[DiT\] Step (\d+)\/(\d+)/.exec(l);
            if (m) { steps = +m[2]; onProgress(+m[1] < steps ? { text: 'Making the sound', done: +m[1], total: steps } : { text: 'Finishing the sound' }); }
          });
          if (r.code === 0 && fs.existsSync(made) && fs.statSync(made).size > 1000) {
            const took = (Date.now() - t0) / 1000;
            writeState({ speed: { card, ratio: Math.round(took / duration * 100) / 100 } });
            log(`[music] ${duration} s of music in ${took.toFixed(1)} s (${card || 'unknown device'})`);
            return { mp3: fs.readFileSync(made), seconds: duration, took };
          }
        }
        log(`[music] failed: ${lastWords(r)}`);
        if (attempt >= 2) throw new Error(`the music program stopped (${lastWords(r)})`);
        for (const f of [planned, made]) fs.rmSync(f, { force: true });
        await freeChatModel().catch(() => false);
        onProgress({ text: 'The music program stopped. Trying again' });
        await new Promise(x => setTimeout(x, run ? 20 : 3000));
      }
    } finally { fs.rmSync(box, { recursive: true, force: true }); }
  }

  const status = () => ({ supported: supported(), engine: haveEngine(), installed: installed(), toDownload: missingBytes(), bytes: Object.values(files).reduce((n, f) => n + f.bytes, 0), busy, speed: readState().speed || null });

  // ---------- the model's tool ----------
  function tools(about = {}) {
    if (!installed() || !wanted(about)) return null;
    return {
      definitions: () => [DEF],
      has: name => name === 'make_music',
      label: (name, a) => `Making music: ${String((a && a.title) || '').slice(0, 80)}`,
      async execute(name, a, signal, onProgress) {
        const bad = (text, summary) => ({ ok: false, text: `Error: ${text}`, summary, sources: [] });
        const style = String((a && a.style) || '').trim().slice(0, 1500), title = String((a && a.title) || '').trim().slice(0, 100);
        if (!style) return bad('the style was empty.', 'empty style');
        const lyrics = String(a.lyrics || '').replace(/\r/g, '').trim();
        if (lyrics.length > 3000) return bad(`the lyrics are too long (${lyrics.length} characters, at most 3000). Shorten them.`, 'too long');
        try {
          const r = await make({ style, lyrics, language: String(a.language || '').slice(0, 2).toLowerCase(), seconds: a.seconds }, signal, onProgress);
          return { ok: true, sound: label(r.mp3, title), summary: `${r.seconds} s`, sources: [],
            text: `Done: the music (${r.seconds} seconds) is now shown to the user in the chat. You cannot hear it yourself, so do not say how it sounds or that it came out right. Answer in one or two short sentences, without a link.` };
        } catch (e) {
          if (signal && signal.aborted) return { ok: false, text: 'The user stopped the music.', summary: 'stopped', sources: [] };
          log(`[music] make_music: ${e.message}`);
          return bad(`the music was not made: ${e.message.replace(/\.$/, '')}. Tell the user so; do not say that there is a song.`, e.message);
        }
      },
    };
  }

  function stop() { for (const c of procs) { try { c.kill(); } catch { /* gone */ } } }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* in use */ }
  return { status, install, remove, make, tools, stop, installed, isBusy: () => busy, dir };
}

module.exports = { makeMusic, wanted, lengthFor, label, DEF, FILES, BUILD };
