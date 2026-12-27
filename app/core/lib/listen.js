// Oakbloom Core - 2.81: listening (speech to text) with whisper.cpp instead of Gemma 4 E2B.
// Qwen 4 cannot hear, so a recording is written down first, on the processor, and the text goes into the chat as if
// it was typed (no extra tokens for the chat model). Test 2026-12-18 on 40 Swedish + 40 English FLEURS sentences
// (/oakbloom/voice-test/results.md): KB-Whisper small 9.5 % word errors in Swedish, Whisper small 7.4 % in English,
// Gemma 4 E2B 24 % and 33 % (it translated 9 of the 40 English sentences into Swedish). About 400 MB instead of 4.1 GB.
//
// What runs: core/listen/oak_listen.py, a small local web server in a Python that Oakbloom's uv sets up (like
// CadQuery), with pywhispercpp from PyPI (whisper.cpp built in; uv checks PyPI's hashes). The four model files come
// from Hugging Face at a fixed revision and are checked against the SHA-256 below before they are used.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { fetchFile } = require('./download');
const { makeEnv } = require('./pyenv');
const { isProgram } = require('./platform');

const PORT = 9933;                              // was the Gemma listener's engine port
const PKG = 'pywhispercpp==1.5.1';              // whisper.cpp with Silero voice detection; wheels for Windows and Linux
const PYTHON = '3.12';
const HF = 'https://huggingface.co';
const FILES = [
  { name: 'kb-whisper-small-q5_0.bin', what: 'KB-Whisper small (Swedish)', bytes: 175209680, sha256: '6768836a51abc902e420c613153e6d418c90ea2774e913274d02ab23170225b7',
    url: `${HF}/KBLab/kb-whisper-small/resolve/3564d61a42fc210ceaa55a22a96dd64478959c78/ggml-model-q5_0.bin` },
  { name: 'ggml-small-q5_1.bin', what: 'Whisper small (English and other languages)', bytes: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
    url: `${HF}/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin` },
  { name: 'ggml-tiny-q5_1.bin', what: 'Whisper tiny (picks the language)', bytes: 32152673, sha256: '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7',
    url: `${HF}/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin` },
  { name: 'ggml-silero-v6.2.0.bin', what: 'Silero voice detection', bytes: 885098, sha256: '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987',
    url: `${HF}/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b/ggml-silero-v6.2.0.bin` },
];
const MODEL_BYTES = FILES.reduce((s, f) => s + f.bytes, 0);
const ENV_BYTES = 120e6;                        // Python + numpy + pywhispercpp once installed (about; Python may be shared)
const NAME = 'KB-Whisper small and Whisper small';

function make({ dataDir, logDir, toolbox, log = () => {}, platform = process.platform, script = path.join(__dirname, '..', 'listen', 'oak_listen.py'), models = () => path.join(dataDir, 'listen', 'models') }) {
  const dir = path.join(dataDir, 'listen'), envDir = path.join(dir, 'env');
  const py = platform === 'win32' ? path.join(envDir, 'Scripts', 'python.exe') : path.join(envDir, 'bin', 'python');
  const okMark = path.join(envDir, 'oakbloom-ok.txt');    // written once pywhispercpp imported fine (no slow check at every status)
  const keyFile = path.join(dir, 'key'), pidFile = path.join(dir, 'listen.pid');
  const url = (process.env.OAK_LISTEN_URL || '').replace(/\/+$/, '') || `http://127.0.0.1:${PORT}`;
  const state = { child: null, starting: null, installing: false, key: null };

  const haveFile = f => { try { return fs.statSync(path.join(models(), f.name)).size === f.bytes; } catch { return false; } };
  const envOk = () => { try { return fs.readFileSync(okMark, 'utf8').trim() === PKG && fs.existsSync(py); } catch { return false; } };
  function status() {
    if (process.env.OAK_LISTEN_URL) return { installed: true, name: NAME, bytes: 0, external: true };
    const missing = FILES.filter(f => !haveFile(f));
    const env = envOk();
    return { installed: env && !missing.length, name: NAME, installing: state.installing,
      bytes: missing.reduce((s, f) => s + f.bytes, 0) + (env ? 0 : ENV_BYTES), total: MODEL_BYTES + ENV_BYTES };
  }

  const run = (cmd, args, timeout = 600000) => new Promise(ok => execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } },
    (e, out, err) => ok({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${out || ''}\n${err || ''}${e && !out && !err ? e.message : ''}` })));
  const blocked = out => require('./appcontrol').hint('it', out);
  const lastLine = s => String(s).trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean).pop() || 'no details';

  // send({type:'status', text}) / send({type:'progress', done, total, text}) while it works.
  async function install(send = () => {}, signal) {
    if (state.installing) throw new Error('Listening is already being set up.');
    state.installing = true;
    try {
      fs.mkdirSync(models(), { recursive: true });
      if (!envOk()) {
        // Oakbloom's own uv from the tool list (added first if needed), on Linux too since 2.82 (Fedora has no uv).
        let uv = 'uv';
        if (platform === 'win32' || platform === 'linux') {
          const uvTool = toolbox.byId('uv');
          if (uvTool && !toolbox.present(uvTool)) { send({ type: 'status', text: 'Adding uv (it sets up Python)…' }); await toolbox.install('uv', {}, ev => ev.text && send({ type: 'status', text: ev.text }), signal); }
          const uvx = toolbox.uvx();
          uv = /uvx(\.exe)?$/i.test(uvx) ? uvx.replace(/uvx(\.exe)?$/i, m => m.replace('uvx', 'uv')) : 'uv';
        }
        send({ type: 'status', text: 'Setting up Python for listening…' });
        fs.rmSync(envDir, { recursive: true, force: true });
        let r = await makeEnv({ run, uv, version: PYTHON, dir: envDir, log });
        if (r.code) throw new Error(`Python could not be set up (${lastLine(r.out)}).${await blocked(r.out)}`);
        if (signal && signal.aborted) throw new Error('Cancelled.');
        send({ type: 'status', text: 'Downloading whisper.cpp for Python (a few MB)…' });
        r = await run(uv, ['pip', 'install', '--no-cache', '--python', py, PKG]);
        if (r.code) throw new Error(`whisper.cpp could not be installed (${lastLine(r.out)}).${await blocked(r.out)}`);
        r = await run(py, ['-c', 'import _pywhispercpp, pywhispercpp.model; print("ok")'], 120000);
        if (!/\bok\b/.test(r.out)) throw new Error(`whisper.cpp does not start on this computer (${lastLine(r.out)}).${await blocked(r.out)}`);
        fs.writeFileSync(okMark, PKG);
      }
      const todo = FILES.filter(f => !haveFile(f));
      const total = todo.reduce((s, f) => s + f.bytes, 0);
      let done = 0, last = 0;
      for (const f of todo) {
        if (signal && signal.aborted) throw new Error('Cancelled.');
        await fetchFile(f, path.join(models(), f.name), signal, n => {
          if (Date.now() - last > 400) { last = Date.now(); send({ type: 'progress', done: done + n, total, text: `Downloading ${f.what}…` }); }
        }, log);
        done += f.bytes;
      }
      send({ type: 'status', text: 'Listening is ready.' });
      log(`[listen] set up (${PKG}, ${FILES.length} model files)`);
    } finally { state.installing = false; }
  }

  async function up() {
    try { const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
  }
  const killPid = pid => new Promise(ok => {
    if (!pid) return ok();
    if (platform === 'win32') execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => ok());
    else { try { process.kill(pid); } catch {} ok(); }
  });
  // A listener an earlier start of Oakbloom left behind. Only when that id still is one: after a restart of the computer
  // it may be another program (2.180.1).
  async function killKept() {
    let pid = 0; try { pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10); } catch { return; }
    if (pid && await isProgram(pid, platform === 'win32' ? 'python.exe' : 'oak_listen')) await killPid(pid);
  }
  function key() {
    if (state.key && fs.existsSync(keyFile)) return state.key;
    state.key = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(keyFile, state.key);
    return state.key;
  }
  // Starts the listener if it is not running (it ends itself after 10 idle minutes). A listener left from an earlier
  // start of Oakbloom has another key: it is stopped and started again.
  function start() {
    if (state.starting) return state.starting;
    state.starting = (async () => {
      if (process.env.OAK_LISTEN_URL) return { ok: await up(), error: 'the test listener is not running' };
      if (await up() && state.child) return { ok: true };
      if (!status().installed) return { ok: false, error: 'not set up' };
      await killKept();
      const args = [script, '--port', String(PORT), '--models', models(), '--key-file', keyFile, '--idle', '600'];
      key();
      const logPath = path.join(logDir, 'listen.log');
      try { if (fs.statSync(logPath).size > 5 * 1024 * 1024) fs.renameSync(logPath, logPath.replace(/\.log$/, '.old.log')); } catch {}
      const out = fs.openSync(logPath, 'a');
      fs.writeSync(out, `\n==== ${new Date().toISOString()} starting the listener\n`);
      const child = spawn(py, args, { cwd: dir, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
      state.child = child;
      try { fs.writeFileSync(pidFile, String(child.pid)); } catch {}
      child.on('exit', code => { try { fs.closeSync(out); } catch {} if (state.child === child) state.child = null; log(`[listen] listener ended (${code})`); });
      child.on('error', e => { log(`[listen] could not start: ${e.message}`); if (state.child === child && !child.pid) state.child = null; });
      for (let i = 0; i < 120; i++) {                       // up to 60 s (first start reads about 400 MB from disk)
        await new Promise(r => setTimeout(r, 500));
        if (await up()) return { ok: true };
        if (state.child !== child) break;
      }
      return { ok: false, error: `The listener did not start. See logs\\listen.log.${await blocked()}` };
    })().finally(() => { state.starting = null; });
    return state.starting;
  }

  // wav: base64 of a 16-bit WAV (the window sends 16 kHz mono); long: it is a piece of an attached recording. Resolves { text, lang, seconds }.
  async function transcribe(wav, signal, long = false) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = await start();
      if (!s.ok) throw new Error(s.error === 'not set up' ? 'Speaking needs the listening files (about 400 MB). Set them up under Setup → Voice & speech.' : s.error);
      let r;
      try {
        r = await fetch(`${url}/transcribe`, { method: 'POST', signal: signal || AbortSignal.timeout(180000),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OAK_LISTEN_URL ? 'test' : key()}` }, body: JSON.stringify({ wav, long }) });
      } catch (e) {
        if (signal && signal.aborted) throw e;
        if (attempt) throw new Error(`The listener did not answer (${e.message}).`);
        continue;                                          // it ended (idle) just now: start it again once
      }
      if (r.status === 401 && !attempt) { await stop(); continue; }   // a listener from an earlier start, with another key
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `The listener answered HTTP ${r.status}.`);
      return { text: String(j.text || ''), lang: j.lang || '', seconds: j.seconds };
    }
    throw new Error('The listener did not answer.');
  }

  function stop() {
    const c = state.child; state.child = null;
    return (c ? killPid(c.pid) : killKept()).then(() => { try { fs.rmSync(pidFile, { force: true }); } catch {} });
  }
  // Remove: the listener stops and its Python and model files go.
  // 2.135: Windows lets go of a program's files a moment after it has ended, so deleting is tried again for a few seconds
  // (it used to delete half and still say "Installed"). The mark goes first: from then on it counts as not set up.
  async function remove() {
    if (state.installing) throw new Error('Listening is being set up. Wait for it, or cancel it first.');
    await stop();
    state.key = null;
    fs.rmSync(okMark, { force: true });
    try {
      for (const f of FILES) for (const p of [path.join(models(), f.name), path.join(models(), f.name) + '.part']) await fs.promises.rm(p, { force: true, maxRetries: 10, retryDelay: 200 });
      await fs.promises.rmdir(models()).catch(() => {});
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    catch (e) { log(`[listen] not all files could be deleted: ${e.message}`); throw new Error('Some files are still in use. Press Remove again in a moment.'); }
  }
  return { status, install, start, transcribe, stop, remove, up, dir, FILES };
}

module.exports = { make, FILES, PKG, MODEL_BYTES, PORT };
