// Oakbloom Core - the engine: the official llama.cpp build (llama.exe, signed by Hugging Face), run by
// Oakbloom itself, hidden, with its own settings file. No separate app, no tray icon, no panel.
// The same build the Llama app uses; installed with the official script from llama.app.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const platform = require('./platform');

const PORT = 9932;                         // the Llama app (if installed) uses 9931, so they never collide
// OAK_ENGINE_URL points Oakbloom at an engine someone else runs (for tests); then nothing is started here.
const EXTERNAL = (process.env.OAK_ENGINE_URL || '').replace(/\/+$/, '');
const URL_ = EXTERNAL || `http://127.0.0.1:${PORT}`;
const LLAMA_APP_URL = 'http://127.0.0.1:9931';
const SIGNER = 'CN=Hugging Face';
const SCRIPT_URL = platform.WIN ? 'https://llama.app/install.ps1' : 'https://llama.app/install.sh';
const PINNED = 'b12970';                   // tested on an Intel Arc B580; newer versions can be chosen later
// 2.103: builds Oakbloom also installs when a model needs them (setup.GLIMMER: its pictures need b13489+). llama.app's
// newest signed build on 2026-12-21 is b13499 (it has no b13465 or b13565). A test round 2026-12-21 ran GitHub's b13565,
// where Qwen 4 was as fast as on b12970 (35.7-37.7 tok/s writing, 237 reading).
const TESTED = [PINNED, 'b13499'];
const WINDOWS_APPS = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'WindowsApps');
let chatModels = require('./modelhome').HUB;   // 2.163: or the folder chosen in Setup (setModels)

// Linux (2.75): the same official build, from llama.app's install.sh, which puts it in ~/.local/bin/llama. Linux has no
// signature to check, so Oakbloom checks its build number and keeps its SHA-256 from the install (see verify).
const state = {
  exe: process.env.OAK_LLAMA_BIN || (platform.WIN ? path.join(WINDOWS_APPS, 'llama.exe') : path.join(os.homedir(), '.local', 'bin', 'llama')),
  child: null, starting: null, wanted: false, restarts: 0, lastExit: null, version: null, verified: null,
  presets: null, logDir: null, pidFile: null,
};

// away(): the folder is on a disk that is not connected: the engine then runs without its models, and nothing is made there.
let modelsAway = () => false;
function setModels(dir, away) { chatModels = dir; modelsAway = away; }

function configure({ presetsFile, logDir, pidFile }) {
  state.presets = presetsFile; state.logDir = logDir; state.pidFile = pidFile;
  fs.mkdirSync(path.dirname(presetsFile), { recursive: true });
  if (!fs.existsSync(presetsFile)) fs.writeFileSync(presetsFile, '; Oakbloom engine settings (llama.cpp models preset file)\r\n');
  useKey(path.join(path.dirname(presetsFile), 'engine.key'));
}

// 2.66: a key between the Core and the engine, so other programs on the computer cannot use the engine (port 9932).
// It goes to the engine as LLAMA_API_KEY in its environment, never as --api-key: checked on the test PC (b12970, round 265b),
// the router starts each model as its own process on a random local port, and only the environment reaches that process
// (with --api-key the model's own port answered with no key at all). With a key only /health answers without it.
// The key is kept in the data folder, so an engine that is still running and a Core that started again agree; an engine
// with another key answers 401, is taken as down, and is started again. Every request of the Core to the engine (all
// of them use fetch) gets the header; nothing else does. Not for an engine someone else runs (OAK_ENGINE_URL, tests).
function useKey(file) {
  if (EXTERNAL || state.key) return;
  try { state.key = fs.readFileSync(file, 'utf8').trim(); } catch {}
  if (!/^[0-9a-f]{64}$/.test(state.key || '')) { state.key = require('crypto').randomBytes(32).toString('hex'); try { fs.writeFileSync(file, state.key); } catch {} }
  const plain = globalThis.fetch, auth = `Bearer ${state.key}`;
  state.plainFetch = plain;
  globalThis.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input && input.url) || '';
    if (url !== URL_ && !url.startsWith(URL_ + '/')) return plain(input, init);
    return plain(input, { ...init, headers: { ...(init.headers || {}), Authorization: auth } });
  };
}

function ps(script, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from('$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"; ' + script, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, out, errOut) => {
        if (err) return reject(new Error((String(errOut || '').trim().split(/\r?\n/).filter(Boolean).pop()) || err.message));
        resolve(String(out || '').trim());
      });
  });
}

const exists = () => (platform.WIN || platform.LINUX) && fs.existsSync(state.exe);

// Logs are appended to; past 5 MB the old part moves to <name>.old.log (one old copy is kept).
function openLog(name) {
  const file = path.join(state.logDir, name);
  try { if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file.replace(/\.log$/, '.old.log')); } catch {}
  return fs.openSync(file, 'a');
}
// Environment variables as Windows has them now (Machine + User), not as they were when Oakbloom started:
// a CUDA Toolkit installed after that adds CUDA_PATH and its bin folder to PATH.
async function freshEnv() {
  const env = { ...process.env };
  if (process.platform !== 'win32') return env;
  try {
    const r = JSON.parse(await ps(`[pscustomobject]@{ m = [Environment]::GetEnvironmentVariable('Path','Machine'); u = [Environment]::GetEnvironmentVariable('Path','User'); c = [Environment]::GetEnvironmentVariable('CUDA_PATH','Machine') } | ConvertTo-Json -Compress`, 20000));
    const key = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'Path';
    const parts = [r.m, r.u, env[key]].filter(Boolean).join(';').split(';').filter(Boolean);
    env[key] = [...new Set(parts)].join(';');
    if (r.c) env.CUDA_PATH = r.c;
  } catch (e) { console.log(`[engine] could not read the system PATH: ${e.message}`); }
  return env;
}

// Nvidia's CUDA Toolkit: the installer only picks the fast CUDA build when it is there.
const CUDA_DIR = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA GPU Computing Toolkit', 'CUDA');
// CUDA counts as installed only when its runtime library is there: removing CUDA by hand can leave an
// empty v13.x folder behind, and then the fast engine was never installed (2026-12-12).
// The library is in bin (CUDA 12) or bin\x64 (CUDA 13).
function cudaInstalled() {
  if (!platform.WIN) return false;           // Linux: install.sh picks the CUDA build itself when the Nvidia driver is there
  let vers = [];
  try { vers = fs.readdirSync(CUDA_DIR).filter(d => /^v\d+/.test(d)); } catch { return false; }
  for (const v of vers) for (const sub of ['bin', path.join('bin', 'x64')]) {
    try { if (fs.readdirSync(path.join(CUDA_DIR, v, sub)).some(f => /^cudart64_\d+\.dll$/i.test(f))) return true; } catch { /* not there */ }
  }
  return false;
}

// Installs the toolkit with winget (about 3 GB; Windows asks for administrator permission once).
// winget prints its download progress ("1.20 GB / 3.05 GB") and its steps; both are passed on, so the
// window can show a real bar and say when Windows' permission prompt is coming.
const UNIT = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
function parseWingetProgress(text) {
  const all = [...text.matchAll(/([\d.,]+)\s*(B|KB|MB|GB)\s*\/\s*([\d.,]+)\s*(B|KB|MB|GB)/gi)];
  const m = all[all.length - 1];
  if (!m) return null;
  const n = (v, u) => parseFloat(v.replace(',', '.')) * UNIT[u.toUpperCase()];
  const done = n(m[1], m[2]), total = n(m[3], m[4]);
  return total > 0 && done <= total * 1.01 ? { done, total } : null;
}
function installCuda(onStatus = () => {}, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    onStatus('Getting Nvidia CUDA ready for the fast engine (about 3 GB)…');
    const child = spawn('winget.exe', ['install', '--id', 'Nvidia.CUDA', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '', phase = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 60 * 60000);
    const setPhase = (p, text) => { if (phase !== p) { phase = p; onStatus(text); } };
    const onData = buf => {
      const t = buf.toString('utf8');
      log = (log + t).slice(-20000);
      if (/Downloading\s+http/i.test(t)) setPhase('download', 'Downloading Nvidia CUDA (about 3 GB)…');
      const pr = parseWingetProgress(t);
      if (pr && phase !== 'install') { if (phase !== 'download') setPhase('download', 'Downloading Nvidia CUDA (about 3 GB)…'); onProgress(pr.done, pr.total); }
      if (/Starting package install|Startar installation|installer hash/i.test(t))
        setPhase('install', 'Installing Nvidia CUDA. Windows asks for permission: click Yes (if you see no prompt, look for a flashing shield on the taskbar). This takes a few minutes…');
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.on('error', e => { clearTimeout(timer); reject(new Error(e.code === 'ENOENT' ? 'winget is missing on this PC' : e.message)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (cudaInstalled()) return resolve(true);
      // The usual reasons, in words (2.20.5). winget answers in the language of Windows.
      if (/already installed|No available upgrade|No newer package|redan installerat|Ingen tillgänglig uppgradering|Inga nyare paketversioner/i.test(log))
        return reject(new Error('Windows still lists Nvidia CUDA as installed, but its files are missing (left over from an earlier removal). ' +
          'Remove the "NVIDIA CUDA" entries under Windows Settings → Apps → Installed apps, then click this button again'));
      if (/\b(1602|1223)\b|cancel+ed by the user|avbröts av användaren|åtgärden avbröts/i.test(log))
        return reject(new Error('the Windows permission prompt was declined or closed. Click the button again and choose Yes'));
      const tail = log.replace(/[\r\b]/g, '\n').split('\n').map(l => l.trim()).filter(l => l && !/^[-\\|/ ]+$|█|▒/.test(l)).slice(-3).join(' ');
      reject(new Error(tail || `winget stopped (code ${code})`));
    });
  });
}

// Linux (2.218): is this the build for Nvidia cards? The installer picks it only when Nvidia's driver is there, so an engine from before the driver
// stays the slow one until it is installed again. Looked at once per file.
let buildOf = { key: '', is: null };
function cudaBuild() {
  let key = ''; try { const st = fs.statSync(state.exe); key = `${st.size}:${st.mtimeMs}`; } catch { return null; }
  if (buildOf.key !== key) buildOf = { key, is: require('./nvidia').isCudaBuild(state.exe) };
  return buildOf.is;
}

// What the engine ran on last time, from its log: "CUDA", "Vulkan" or "CPU" (null if no model was loaded yet).
function backend() {
  let text = '';
  try {
    const file = path.join(state.logDir, 'engine.log');
    const size = fs.statSync(file).size, len = Math.min(size, 512 * 1024);
    const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch { return null; }
  const start = text.lastIndexOf('==== ');                        // only the current engine run counts
  const run = start >= 0 ? text.slice(start) : text;
  const re = /needs on (CUDA|Vulkan|ROCm|SYCL|CPU)\d*|using device (CUDA|Vulkan|ROCm)\d|ggml_(cuda|vulkan)_init|load_backend: loaded (CUDA|Vulkan|ROCm) backend/gi;
  let m, last = null;
  while ((m = re.exec(run))) last = (m[1] || m[2] || m[3] || m[4]);
  if (!last) return null;
  const b = last.toLowerCase();
  return b === 'cuda' ? 'CUDA' : b === 'vulkan' ? 'Vulkan' : b === 'rocm' ? 'ROCm' : b.toUpperCase();
}

// Only a llama.exe with a valid Hugging Face signature is ever started. Cached per file version.
async function verify() {
  if (!exists()) return { ok: false, reason: 'not installed' };
  const st = fs.statSync(state.exe);
  const key = `${st.size}:${st.mtimeMs}`;
  if (state.verified && state.verified.key === key) return state.verified;
  if (!platform.WIN) return (state.verified = await verifyLinux(key));
  const q = state.exe.replace(/'/g, "''");
  let r;
  try {
    r = JSON.parse(await ps(`$s = Get-AuthenticodeSignature -LiteralPath '${q}'; [pscustomobject]@{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress`, 30000));
  } catch (e) { return { ok: false, reason: `could not check the signature (${e.message})` }; }
  const ok = r.status === 'Valid' && String(r.subject).startsWith(SIGNER);
  state.verified = { key, ok, status: r.status, subject: r.subject, reason: ok ? null : `signature ${r.status}${r.subject ? `, signed by ${r.subject}` : ''}` };
  return state.verified;
}

// Linux: no signatures there, so the file must be the one Oakbloom installed: the right build number (as llama.app's
// own installer checks) and the SHA-256 Oakbloom wrote down right after installing it (engine.sha256 in the data
// folder). A llama installed some other way is taken once, if its build is the pinned one, and written down then.
const sumFile = () => path.join(path.dirname(state.presets || path.join(os.homedir(), '.oakbloom2', 'x')), 'engine.sha256');
function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = require('node:crypto').createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}
async function verifyLinux(key) {
  let sum;
  try { sum = await sha256(state.exe); } catch (e) { return { key, ok: false, reason: `could not read the engine (${e.message})` }; }
  let saved = null; try { saved = JSON.parse(fs.readFileSync(sumFile(), 'utf8')); } catch {}
  const subject = 'llama.app build (SHA-256 kept by Oakbloom)';
  if (saved && saved.sha256 === sum) return { key, ok: true, status: 'Valid', subject, sha256: sum };
  state.version = null;
  const v = await version();
  if (saved && saved.sha256 !== sum)
    return { key, ok: false, status: 'Changed', subject: null, reason: `the engine file changed since Oakbloom installed it (now ${v || 'unknown'}). Install the engine again in Setup` };
  if (!TESTED.includes(v)) return { key, ok: false, status: 'Other build', subject: null, reason: `the engine is build ${v || 'unknown'}, Oakbloom uses ${PINNED}. Install the engine again in Setup` };
  try { fs.writeFileSync(sumFile(), JSON.stringify({ sha256: sum, version: v, at: new Date().toISOString() })); } catch {}
  return { key, ok: true, status: 'Valid', subject, sha256: sum };
}

// What the engine program says about itself. 2.217: right after Nvidia CUDA was installed, Oakbloom's own PATH does not have CUDA's folder yet and
// the CUDA build cannot even start (it needs cublas64_*.dll from there): then it is asked again with the PATH as Windows has it now.
async function say(args, timeout) {
  const once = env => new Promise(resolve => execFile(state.exe, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024, ...(env ? { env } : {}) },
    (err, out, errOut) => resolve(`${out || ''}\n${errOut || ''}`)));
  const text = await once();
  return text.trim() || !platform.WIN ? text : once(await freshEnv());
}
function version() {
  return new Promise(resolve => {
    if (!exists()) return resolve(null);
    say([platform.WIN ? '--version' : 'version'], 15000).then(text => {
      // e.g. "version: 1.1.0-dev (build 12970, commit 2d4f84836)" or "version: 12970 (2d4f84836)"
      const m = /\bbuild\s+(\d+)/i.exec(text) || /version:\s*(\d{4,})\b/i.exec(text) || /\bb(\d{4,})\b/.exec(text);
      resolve(m ? `b${m[1]}` : (text.replace(/^\s*version:\s*/i, '').trim().split(/\r?\n/)[0] || null));
    });
  });
}

// Which options this llama.exe knows, read once from its own help text (per exe file): an option the engine
// does not know would stop it from starting, so Oakbloom only writes the ones it lists (2.28).
const OPTIONS = { fitCtx: '--fit-ctx', ngramMod: 'ngram-mod', draftMtp: 'draft-mtp', fitTarget: '--fit-target', hostOps: '--no-op-offload', cacheRam: '--cache-ram', savedPoints: '--ctx-checkpoints' };
// 2.107.1: only builds newer than this take card memory that their own fit leaves out (see setup.FIT_TARGET).
const FIT_COUNTS_ALL = 12970;
async function supports() {
  const none = Object.fromEntries(Object.keys(OPTIONS).map(k => [k, false]));
  if (EXTERNAL) {   // tests: OAK_ENGINE_OPTIONS=fitCtx,ngramMod,draftMtp says what the fake engine knows
    const say = String(process.env.OAK_ENGINE_OPTIONS || '').split(',').map(x => x.trim());
    return Object.fromEntries(Object.keys(OPTIONS).map(k => [k, say.includes(k)]));
  }
  if (!exists()) return none;
  const v = await verify();
  if (!v.ok) return none;
  if (state.options && state.options.key === v.key) return state.options.sup;
  let text = await say(['serve', '--help'], 20000);
  if (!text.includes('--ctx-size')) text += await say(['--help'], 20000);
  // 2.217: no answer is not "knows no options": kept for as long as Oakbloom ran, that left Qwen 4 with 4,096 tokens of chat (the engine's own
  // smallest) and without guessing ahead. Asked again the next time.
  if (!text.includes('--ctx-size')) { console.log('[engine] did not say which options it knows; asked again at the next start'); return none; }
  const sup = Object.fromEntries(Object.entries(OPTIONS).map(([k, flag]) => [k, text.includes(flag)]));
  const build = Number((/^b(\d+)$/.exec(await version() || '') || [])[1]) || 0;
  sup.fitTarget = sup.fitTarget && build > FIT_COUNTS_ALL;
  sup.hostOps = sup.hostOps && platform.LINUX;   // 2.158: only slow there (see setup.readsOnHost)
  console.log(`[engine] options: ${Object.entries(sup).map(([k, on]) => `${k} ${on ? 'yes' : 'no'}`).join(', ')}`);
  state.options = { key: v.key, sup };
  return sup;
}

async function isUp() {
  try { return (await fetch(`${URL_}/v1/models`, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; }
}

// Kills a stray engine from an earlier run (its process id is kept in a file).
function killStray() {
  // The whole tree: also the per-model child processes the router started.
  return platform.killKept(state.pidFile, path.basename(state.exe));
}

// 2.204: loading a model uses the files that are there and never fetches a newer version by itself (lib/hubcache.js).
const tidyModels = () => { if (!EXTERNAL && !modelsAway()) require('./hubcache').usable(chatModels, t => console.log(t)); };
function noSurprises() {
  try { require('./setup').ensureGlobal({ offline: 1 }, state.presets); } catch (e) { console.log(`[engine] models.ini: ${e.message}`); }
}

async function start(onStatus = () => {}) {
  state.wanted = true;
  if (state.starting) return state.starting;
  state.starting = (async () => {
    if (await isUp()) {
      // 2.66: an engine started before the key (an older Oakbloom) answers without it too: start it again with the key.
      const open = state.key && state.plainFetch && await state.plainFetch(`${URL_}/v1/models`, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false);
      if (!open) return { ok: true, already: true };
      console.log('[engine] running without the key; starting it again with the key');
    }
    if (EXTERNAL) return { ok: false, error: `The engine at ${EXTERNAL} does not answer.` };
    const v = await verify();
    if (!v.ok) return { ok: false, notInstalled: v.reason === 'not installed', error: v.reason === 'not installed' ? 'The engine is not installed yet. Open "Setup" to install it.' : `The engine was not started: ${v.reason}.` };
    await killStray();
    await stopOldVoice();
    onStatus('Starting the engine…');
    // One model at a time: a second model next to Qwen4 does not fit on a 12 GB card, so switching
    // models unloads the previous one first.
    const args = ['serve', '--host', '127.0.0.1', '--port', String(PORT), '--jinja',
      '--sleep-idle-seconds', '300', '--models-max', '1', '--models-memory-margin', '1024', '--models-preset', state.presets, ...(ownThreads() ? [] : await args_(chatThreads))];
    const env = await freshEnv();
    if (!state.wanted) return { ok: false, error: 'The engine was stopped.' };   // 2.180.1: while it was getting ready
    if (!modelsAway()) { fs.mkdirSync(chatModels, { recursive: true }); tidyModels(); }
    noSurprises();
    env.HF_HUB_CACHE = chatModels;                                   // by default the same model folder the Llama app uses
    if (state.key) env.LLAMA_API_KEY = state.key;                    // 2.66: see useKey (the model processes inherit it)
    fs.mkdirSync(state.logDir, { recursive: true });
    const log = openLog('engine.log');
    fs.writeSync(log, `\n==== ${new Date().toISOString()} starting ${state.exe} ${args.join(' ')}\n`);
    const child = spawn(state.exe, args, platform.bgOptions({ cwd: path.dirname(state.exe), env, stdio: ['ignore', log, log] }));
    platform.fullSpeed();
    state.child = child;
    const startedAt = Date.now();
    try { fs.writeFileSync(state.pidFile, String(child.pid)); } catch {}
    child.on('exit', (code, sig) => {
      fs.closeSync(log);
      if (state.child === child) state.child = null;
      state.lastExit = { code, sig, at: Date.now() };
      console.log(`[engine] exited (code ${code}${sig ? `, ${sig}` : ''})`);
      // Came down by itself while wanted: start it again (at most 3 quick crashes in a row).
      if (Date.now() - startedAt > 60000) state.restarts = 0;
      if (state.wanted && state.restarts < 3) { state.restarts++; setTimeout(() => { if (state.wanted) start().catch(() => {}); }, 2000); }
    });
    child.on('error', e => { console.log(`[engine] could not start: ${e.message}`); if (state.child === child && !child.pid) state.child = null; });
    for (let i = 0; i < 120; i++) {                                   // up to 60 s
      await new Promise(r => setTimeout(r, 500));
      if (await isUp()) { console.log(`[engine] running on ${URL_} (process ${child.pid})`); return { ok: true }; }
      if (state.child !== child) break;
    }
    return { ok: false, error: 'The engine did not start. See logs\\engine.log.' };
  })().finally(() => { state.starting = null; });
  return state.starting;
}

// 2.170: what runs next to the engine and ends with it (ArcAngel, lib/arcangel.js).
let others = async () => {};
const alsoStop = f => { others = f; };
function stop() {
  state.wanted = false;
  const quiet = Promise.all([stopVoice(), others()]);
  if (EXTERNAL) return Promise.resolve();
  return quiet.then(() => new Promise(resolve => {
    const c = state.child; state.child = null;
    if (!c) return killStray().then(resolve);
    platform.killTree(c.pid).then(() => {
      try { fs.rmSync(state.pidFile, { force: true }); } catch {}
      setTimeout(resolve, 800);
    });
  }));
}

async function restart(onStatus) { await stop(); if (state.starting) await state.starting.catch(() => {}); state.restarts = 0; return start(onStatus); }

// (2.81: the listener is no longer an engine of its own here: speech is written down by whisper.cpp, lib/listen.js.)

// ---------- the voice: a second small engine on the processor that reads answers aloud (2.16) ----------
// LFM3-Audio-2B from Liquid AI speaks Swedish and English (voices "female" and "male") through the engine's
// /tts endpoint, about 1.5x faster than real time on an i9-9900K (2026-12-12). Like the listener (lib/listen.js) it
// runs on the processor only, so the chat model keeps the graphics card. Core stops it after 10 idle minutes.
const VOICE_MODEL = 'LiquidAI/LFM3-Audio-2B-GGUF:Q4_K_M';
const VOICE_PORT = 9934;
const VOICE_URL = (process.env.OAK_VOICE_URL || '').replace(/\/+$/, '') || (EXTERNAL ? EXTERNAL : `http://127.0.0.1:${VOICE_PORT}`);
const voice = { child: null, starting: null, pidFile: null };
async function voiceUp() {
  try { const r = await fetch(`${VOICE_URL}/health`, { signal: AbortSignal.timeout(1500) }); if (!r.ok) return false; const j = await r.json().catch(() => ({})); return !j.status || j.status === 'ok'; } catch { return false; }
}
// 2.209: how many threads work on the processor. On Linux the engine counts the fast cores itself; on Windows it takes every core, and as soon as a
// slow one takes part the fast ones wait for it. Measured on 8 fast + 16 slow cores: the voice 24 s for 2.7 s of speech, 2.2 s with 8 threads;
// Qwen 4 partly on the processor 11.4 tokens a second with 24 or 12 threads, 15.0 with 8. So: the fast cores and no more.
// fast is Windows' own count (setup.js); without it only the fast cores do two things at once, where any do. 0: left to the engine.
const fastCores = hw => { const c = (hw && hw.cores) || 0, l = (hw && hw.logical) || 0, f = (hw && hw.fast) || 0; return f > 0 && f <= c ? f : l > c && l < 2 * c ? l - c : c; };
const voiceThreads = (hw, platform_ = process.platform) => (platform_ === 'win32' ? Math.min(8, fastCores(hw)) : 0);
// The chat's model: only where there are slow cores too. On a processor with many equal ones the engine's own choice stays (not measured).
const chatThreads = (hw, platform_ = process.platform) => { const f = fastCores(hw); return platform_ === 'win32' && f >= 4 && f < hw.cores ? f : 0; };
const args_ = async count => { const n = count(await require('./setup').hardware().catch(() => null)); return n ? ['--threads', String(n)] : []; };
const threadArgs = () => args_(voiceThreads);
const ownThreads = () => { let t = ''; try { t = fs.readFileSync(state.presets, 'utf8'); } catch { /* none yet */ } return !!process.env.LLAMA_ARG_THREADS || /^\s*(?:threads|t|LLAMA_ARG_THREADS)\s*=/m.test(t); };      // the user has set it: what stands on the command line would win
function startVoice() {
  if (voice.starting) return voice.starting;
  voice.starting = (async () => {
    if (await voiceUp()) return { ok: true };
    if (EXTERNAL || process.env.OAK_VOICE_URL) return { ok: false, error: 'no voice engine in test mode' };
    const v = await verify();
    if (!v.ok) return { ok: false, error: 'The engine is not installed.' };
    voice.pidFile = path.join(path.dirname(state.pidFile), 'voice.pid');
    await platform.killKept(voice.pidFile, path.basename(state.exe));
    const args = ['serve', '-hf', VOICE_MODEL, '--offline', '--host', '127.0.0.1', '--port', String(VOICE_PORT),
      '--n-gpu-layers', '0', '--device', 'none', '--ctx-size', '4096', ...await threadArgs()];
    const env = await freshEnv();
    env.HF_HUB_CACHE = chatModels;
    env.CUDA_VISIBLE_DEVICES = '-1';
    const log = openLog('voice.log');
    fs.writeSync(log, `\n==== ${new Date().toISOString()} starting voice ${args.join(' ')}\n`);
    const child = spawn(state.exe, args, platform.bgOptions({ cwd: path.dirname(state.exe), env, stdio: ['ignore', log, log] }));
    platform.fullSpeed();
    voice.child = child;
    try { fs.writeFileSync(voice.pidFile, String(child.pid)); } catch {}
    child.on('exit', () => { try { fs.closeSync(log); } catch {} if (voice.child === child) voice.child = null; });
    child.on('error', e => { console.log(`[voice] could not start: ${e.message}`); if (voice.child === child && !child.pid) voice.child = null; });
    for (let i = 0; i < 240; i++) {                      // up to 2 minutes (first load from disk)
      await new Promise(r => setTimeout(r, 500));
      if (await voiceUp()) return { ok: true };
      if (voice.child !== child) break;
    }
    return { ok: false, error: 'The voice did not start. See logs\\voice.log.' };
  })().finally(() => { voice.starting = null; });
  return voice.starting;
}
// 2.135: a voice engine left by an earlier start (Oakbloom was ended from outside) was used but never stopped.
async function stopOldVoice() {
  if (EXTERNAL || process.env.OAK_VOICE_URL || !state.pidFile || voice.starting) return;
  const file = path.join(path.dirname(state.pidFile), 'voice.pid');
  await platform.killKept(file, path.basename(state.exe));
}
function stopVoice() {
  const c = voice.child; voice.child = null;
  if (!c) return stopOldVoice();
  return platform.killTree(c.pid).then(() => { try { fs.rmSync(voice.pidFile, { force: true }); } catch {} });
}

// 2.218: llama.app's script tries the builds in turn (CUDA, ROCm, Vulkan, the processor) and takes a download that did not get through for "not
// for this computer". So one refusal of Hugging Face in that second gave a computer with an Nvidia card the slow engine, with no word of it, or no
// engine at all. Now it is tried again a few times; the last result counts (a card can also be one that has no build of its own).
const LOST = /Failed to download/i;
const NOT_THROUGH = 'The engine could not be downloaded. Hugging Face, where it is, may be busy, or your network blocks it. Try again in a few minutes.';
async function steady(onStatus, working, once, waits = [15, 45, 90]) {
  for (let i = 0; ; i++) {
    let text = '', error = null;
    try { text = await once(i > 0); } catch (e) { error = e; text = e.text || ''; }
    if (LOST.test(text) && i < waits.length) {
      console.log(`[engine] part of the download did not get through (try ${i + 1})`);
      onStatus(`Part of the engine did not get through. Oakbloom tries again by itself in ${waits[i]} seconds…`);
      await new Promise(r => setTimeout(r, waits[i] * 1000)); onStatus(working); continue;
    }
    if (error) throw error;
    return;
  }
}

// Installs llama.exe with the official script from llama.app (the same way the Llama app does), pinned to
// a tested version, then checks the signature before anything runs.
async function install(onStatus = () => {}, { nvidia = false, force = false, onProgress = () => {}, build = PINNED } = {}) {
  if (!platform.WIN && !platform.LINUX) throw new Error('The engine needs Windows or Linux.');
  if (!TESTED.includes(build)) build = PINNED;
  if (!platform.WIN) return installLinux(onStatus, { force, build });
  let cudaNote = null;
  if (nvidia && !cudaInstalled()) {
    try { await installCuda(onStatus, onProgress); onStatus('Nvidia CUDA is installed.'); force = true; }
    catch (e) { cudaNote = e.message; onStatus(`Nvidia CUDA was not installed (${e.message}). Using the Vulkan engine instead; it works, but reads text more slowly.`); }
  }
  if (state.child || await isUp()) { onStatus('Stopping the engine for the update…'); await stop(); }
  onStatus('Downloading the official installer from llama.app…');
  const r = await fetch(SCRIPT_URL, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
  if (r.status !== 200) throw new Error(`llama.app answered HTTP ${r.status}.`);
  const script = await r.text();
  if (!script || script.length > 1024 * 1024) throw new Error('The installer script looks wrong.');
  const working = 'Installing the engine (the right build for this graphics card is chosen automatically)…';
  onStatus(working);
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const installEnv = await freshEnv();
  await steady(onStatus, working, again => new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 20 * 60000, env: { ...installEnv, LLAMA_VERSION: build, ...(force || again ? { FORCE_UPDATE: '1' } : {}) }, maxBuffer: 16 * 1024 * 1024 }, (err, out, errOut) => {
        const text = `${out || ''}\n${errOut || ''}`, tail = text.trim().split(/\r?\n/).slice(-4).join(' ');
        if (err) reject(Object.assign(new Error(LOST.test(text) ? NOT_THROUGH : `The installer failed: ${tail || err.message}`), { text })); else resolve(text);
      });
  }));
  state.verified = null; state.version = null;
  const v = await verify();
  if (!v.ok) throw new Error(`The installed engine did not pass the signature check (${v.reason}).`);
  onStatus('Engine installed and verified (signed by Hugging Face).');
  return { cudaNote };
}

// Linux (2.75): llama.app's install.sh, pinned to the tested build; it picks CUDA, ROCm, Vulkan or the processor by
// itself. Then the new file's SHA-256 is written down, and only that file is started from then on.
async function installLinux(onStatus, { force, build = PINNED }) {
  if (state.child || await isUp()) { onStatus('Stopping the engine for the update…'); await stop(); }
  onStatus('Downloading the official installer from llama.app…');
  const r = await fetch(SCRIPT_URL, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
  if (r.status !== 200) throw new Error(`llama.app answered HTTP ${r.status}.`);
  const script = await r.text();
  if (!script || script.length > 1024 * 1024 || !/\bLLAMA_VERSION\b/.test(script)) throw new Error('The installer script looks wrong.');
  const working = 'Installing the engine (the right build for this graphics card is chosen automatically)…';
  onStatus(working);
  await steady(onStatus, working, () => new Promise((resolve, reject) => {
    const child = spawn('sh', ['-s'], { cwd: os.homedir(), env: { ...process.env, LLAMA_VERSION: build, FORCE_UPDATE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let text = '';
    const take = d => { text = (text + d.toString('utf8')).slice(-8000); const last = text.trim().split(/\r?\n/).pop(); if (/^(Found|Downloading|Probing)/.test(last || '')) onStatus(`Installing the engine: ${last}`); };
    child.stdout.on('data', take); child.stderr.on('data', take);
    const timer = setTimeout(() => child.kill('SIGKILL'), 20 * 60000);
    child.on('error', e => { clearTimeout(timer); reject(new Error(`The installer could not start: ${e.message}`)); });
    child.on('close', code => { clearTimeout(timer); if (code === 0) return resolve(text);
      // llama.app's script says "no prebuilt binary" also when a download was blocked: name the likelier cause too.
      const said = text.trim().split(/\r?\n/).slice(-3).join(' ') || `code ${code}`;
      reject(Object.assign(new Error(LOST.test(text) ? NOT_THROUGH : `The installer failed: ${said}`), { text })); });
    child.stdin.on('error', () => {});
    child.stdin.end(script);
  }));
  try { fs.rmSync(sumFile(), { force: true }); } catch {}
  state.verified = null; state.version = null;
  const v = await verify();
  if (!v.ok) throw new Error(`The installed engine did not pass the check (${v.reason}).`);
  onStatus(`Engine installed and checked (build ${build}).`);
  return { cudaNote: null };
}

// The Llama app's own engine, if it is open, can hold a model in memory next to Oakbloom's.
async function llamaAppRunning() {
  if (EXTERNAL) return false;
  try { return (await fetch(`${LLAMA_APP_URL}/v1/models`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
}

async function status() {
  if (EXTERNAL) return { installed: true, external: true, path: EXTERNAL, verified: true, signer: null, problem: null, version: null, running: await isUp(), port: PORT, pinned: PINNED, llamaApp: false };
  const installed = exists();
  const v = installed ? await verify() : { ok: false, reason: 'not installed' };
  if (installed && !state.version) state.version = await version();
  return { installed, path: state.exe, verified: v.ok, signer: v.subject || null, problem: v.ok ? null : v.reason,
    version: state.version, running: await isUp(), port: PORT, pinned: PINNED, llamaApp: await llamaAppRunning(),
    backend: backend(), cuda: cudaInstalled(), cudaBuild: installed && !platform.WIN ? cudaBuild() : null };
}

module.exports = { steady, tidyModels, PINNED, TESTED, supports, VOICE_MODEL, VOICE_URL, startVoice, voiceThreads, chatThreads, threadArgs, stopVoice, voiceUp, alsoStop, EXTERNAL, backend, cudaInstalled, configure, start, stop, restart, install, status, verify, isUp, URL: URL_, PORT, setModels, get HF_CACHE() { return chatModels; }, state };
