// Oakbloom Core - ArcAngel, a second engine for Qwen 4 on Intel Arc cards under Linux (2.170).
// https://github.com/itstxl/arcangel (MIT, SYCL on Intel's Level Zero). Tested on one PC (Fedora 45, Arc B580, 2026-12-26):
// writes 72-77 tok/s where llama.cpp writes 23-37, reads 30,000 tokens in 31 s instead of 148.
//
// The rest of Oakbloom does not know about it. llama.cpp stays: it runs as before, lists the models, and answers for every
// other model. This file sits between the Core and it (install() wraps fetch, for the engine's address only): a chat request
// for Qwen 4 goes to ArcAngel, in ArcAngel's words, and its answer comes back in llama.cpp's. Only one of the two has a model
// on the graphics card at a time. When ArcAngel does not start, stops or gives an error, llama.cpp takes the same request,
// and every one after it until the user presses "Try again" or Oakbloom starts anew.
// On any computer where it is not installed and chosen, install()'s wrapper hands every call on untouched.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const platform = require('./platform');

// The version that was tested. "1.3.0" is also what the stable one calls itself, which invents an answer about a picture
// instead of reading it, so the commit counts. The checksum is of the unpacked tar: GitHub may pack the same files anew.
const COMMIT = 'b3ac902d2b0a0acee145f3ec5a75f0be99d77233';
// Another version: change both, and RUN if it wants other settings. Who has an older one keeps it in use while the new one
// is built, and goes back to it when the new one fails (2.171).
const SOURCE = { url: `https://codeload.github.com/itstxl/arcangel/tar.gz/${COMMIT}`, sha256: '9c8369474308f1761008c520eea4a309a85e66c005998d0922e8a3dca2b95479' };
const PORT = Number(process.env.OAK_ARC_PORT) || 9935;
const URL_ = `http://127.0.0.1:${PORT}`;
const ONEAPI = process.env.OAK_ONEAPI || '/opt/intel/oneapi';
const HERE = path.join(__dirname, '..', 'arcangel');
const CTX = 65536;                                       // as today's engine (setup.BIG_CTX); the user can choose a larger one (size)
const IDLE_MS = Number(process.env.OAK_ARC_IDLE_MS) || 300000;   // as llama.cpp's --sleep-idle-seconds 300
const ALIVE_MS = Number(process.env.OAK_ARC_ALIVE_MS) || 20000;
const START_MS = Number(process.env.OAK_ARC_START_MS) || 120000; // 6-19 s on the test PC
const QUIET_MS = Number(process.env.OAK_ARC_QUIET_MS) || 45000;  // silence before the first word, on top of the time the text takes to read
const LET_GO_MS = 3000;
const PROC = process.env.OAK_ARC_PROC || '/proc';
const GiB = 1024 ** 3;
// So much of the card in other programs' hands is too much for ArcAngel; a desktop and a browser stay well below it. It
// starts on a full card too, with no room for the model's experts ("hot-expert cache 0 of 256"; 59 is normal), and then its
// first job for the card died and it stayed silent, without an error (the test PC, 2026-12-27).
const CROWD = 4 * GiB, FEW = 16;
// Or so much more than when ArcAngel started: the two then share the card, and the driver ends a job of one of them ("device
// lost"), at once or a minute later (the test PC, 4 of 6 starts at the same moment).
const GREW = 1.5 * GiB, WATCH_MS = Number(process.env.OAK_ARC_WATCH_MS) || 3000;
// How long the first word may take: 41,000 tokens were read in 42 s, so 400 a second is slow. A picture is up to 1,024 tokens.
const patience = b => { let n = JSON.stringify(b.tools || '').length, p = 0; for (const m of b.messages || []) for (const c of Array.isArray(m.content) ? m.content : [{ text: m.content }]) if (c.type === 'image_url') p++; else n += String(c.text || '').length; return QUIET_MS + n + p * 5000; };   // 2.5 letters a token: 1 ms a letter

// Battlemage cards by PCI id (Linux, include/drm/intel/pciids.h) and the chip ArcAngel's GPU code is compiled for. Only the
// B580 (e20b) was tested by Oakbloom. The B570 (10 GB) is left out by the memory it needs.
const CHIPS = { bmg_g21: ['e202', 'e209', 'e20b', 'e20c', 'e20d', 'e210', 'e211', 'e212', 'e216'], bmg_g31: ['e220', 'e221', 'e222', 'e223'] };
const chipOf = gpu => Object.keys(CHIPS).find(c => CHIPS[c].includes(String((gpu && gpu.device) || '').replace(/^0x/, '').toLowerCase())) || '';
// 11 GiB on the card (a B580 has 11.9) and 48 GB of memory: the model's experts stay there, about 20 GB that cannot be moved
// out, next to a table of 11.5 GB that is read all the time.
const supported = h => platform.LINUX && process.arch === 'x64' && !!(h && h.gpu && h.gpu.vendor === 'intel' && chipOf(h.gpu) && h.gpu.vram >= 11 * GiB && h.ram >= 46 * GiB);

// What the model's makers and llama.cpp use. ArcAngel does not read them from the model file, and without min_p a rare
// answer was nonsense (3 of 469; with these values 0 of 826).
const SAMPLING = { temperature: 1.0, top_p: 0.95, top_k: 20, min_p: 0.05 };
// How a version is started. Kept with each build (oakbloom.json), so that an older one still gets the settings it knows.
// 16-bit chat memory, as llama.cpp's. ArcAngel refuses --kv-bits 16 for Qwen 4 but takes it from Q4_KV; its start line
// still says 8. Q4_CPU_IQ: 8 layers of Q4_K_M are in a format (IQ4_XS) it else reads over the bus: half the speed.
// Chunk 4096: its own choice was 512 once, and reading half as fast.
const FIRST_RUN = { args: ['--kv-bits', '8', '--chunk', '4096', '--spec-copy', '--no-spec-dflash2', '--reasoning-effort', 'high'], env: { Q4_KV: '16', Q4_CPU_IQ: '1' } };   // 2.170, which did not write it down
// 2.205: ArcAngel leaves 832 MB of the card free instead of its own 320, so what other programs do there does not have to be moved
// at once. It keeps about 6 of 70 experts a layer fewer on the card: about 3 % slower writing, reading as before (test PC, 2026-12-29).
const RUN = { args: FIRST_RUN.args, env: { ...FIRST_RUN.env, Q4_MARGIN_MB: '832' } };
const PROVEN = 20;                                       // so many good answers, and the older version is deleted
const LEVELS = ['none', 'low', 'high', 'xhigh'];         // the thinking levels it takes: those of the model's own template

// How much of the graphics card's memory (slot: its PCI address) other programs hold: what the driver says of each open
// card file, of this user's programs. mine: processes that do not count, with all they started. { card, all }: all has also what
// the driver moved off the card. While ArcAngel holds the card, that is where another program's memory first shows.
function othersOnCard(slot, mine) {
  const num = n => /^\d+$/.test(n), list = d => { try { return fs.readdirSync(d); } catch { return []; } }, read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const all = list(PROC).filter(num), parent = new Map(all.map(p => [p, (/^\d+ \(.*\) \S (\d+)/s.exec(read(`${PROC}/${p}/stat`)) || [])[1]]));
  const own = p => { for (let i = 0; p && p !== '0' && i < 50; i++) { if (mine.includes(Number(p))) return true; p = parent.get(p); } return false; };
  const held = new Map();                                // by client number: one opened file may be in several processes
  for (const p of all) {
    let counts = null;
    for (const fd of list(`${PROC}/${p}/fd`)) {
      let to = ''; try { to = fs.readlinkSync(`${PROC}/${p}/fd/${fd}`); } catch { continue; }
      if (!to.startsWith('/dev/dri/')) continue;
      if (counts === null) counts = !own(p);
      if (!counts) break;
      const t = read(`${PROC}/${p}/fdinfo/${fd}`), field = k => (new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(t) || [])[1] || '';
      if (slot && field('drm-pdev') && field('drm-pdev') !== slot) continue;
      const sum = re => { let n = 0; for (const m of t.matchAll(re)) n += m[1] * (m[2] === 'MiB' ? 1048576 : m[2] ? 1024 : 1); return n; };
      held.set(field('drm-client-id') || `${p}/${fd}`, [sum(/^drm-resident-vram\d+:\s*(\d+)\s*(KiB|MiB)?/gm), sum(/^drm-total-(?:vram\d+|gtt|system):\s*(\d+)\s*(KiB|MiB)?/gm)]);
    }
  }
  const add = i => [...held.values()].reduce((a, b) => a + b[i], 0); return { card: add(0), all: add(1) };
}

const words = e => String((e && e.message) || e).replace(/\s+/g, ' ').trim();
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const wait = ms => new Promise(r => setTimeout(r, ms));
const set = v => v !== undefined && v !== null && v !== 0;

// What ArcAngel takes no notice of, so llama.cpp has to do it. Penalties: Oakbloom sends one to end a loop.
// strict: a request of another program (Setup > Tools & programs), which must get what it asked for. Oakbloom's own requests may
// also ask for "some tool now" (tool_choice required); that is a nudge, and ArcAngel answers it as a free choice.
function beyond(b, strict) {
  if (['presence_penalty', 'frequency_penalty'].some(k => set(b[k])) || (set(b.repeat_penalty) && b.repeat_penalty !== 1)) return true;
  if (b.response_format && b.response_format.type !== 'text') return true;
  if (['grammar', 'json_schema', 'logit_bias', 'logprobs', 'stop'].some(k => set(b[k]) && b[k] !== false && !(Array.isArray(b[k]) && !b[k].length)) || b.n > 1) return true;
  if ((b.messages || []).some(m => Array.isArray(m.content) && m.content.some(p => !['text', 'image_url'].includes(p.type)))) return true;
  return !!strict && ((b.tool_choice && !['auto', 'none'].includes(b.tool_choice)) || endsInAnswer(b));
}
const endsInAnswer = b => { const l = (b.messages || [])[((b.messages || []).length) - 1]; return !!l && l.role === 'assistant'; };
const hasPictures = b => (b.messages || []).some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));

function requestFor(body, size = CTX) {
  const b = { ...body };
  delete b.model; delete b.return_progress;
  for (const [k, v] of Object.entries(SAMPLING)) if (b[k] === undefined || b[k] === null) b[k] = v;
  if (!b.max_tokens && !b.max_completion_tokens) b.max_tokens = size;   // its own limit is 32,768; llama.cpp writes until the context is full
  return b;
}

// ArcAngel's numbers under llama.cpp's names.
function timingsOf(t) {
  if (!t || !t.completion_tokens) return undefined;
  const per = (n, s) => (s > 0 ? +(n / s).toFixed(2) : 0);
  return { cache_n: t.prompt_tokens - t.prompt_processed, prompt_n: t.prompt_processed, prompt_ms: t.prompt_s * 1000, prompt_per_second: per(t.prompt_processed, t.prompt_s),
    predicted_n: t.completion_tokens, predicted_ms: t.gen_s * 1000, predicted_per_second: t.gen_tok_s,
    ...(t.spec_drafted ? { draft_n: t.spec_drafted, draft_n_accepted: t.spec_accepted || 0 } : {}) };
}
// "prompt of 70000 tokens does not fit the 65536-token context", as llama.cpp says it (ctx.js learns from the numbers).
function overflowOf(message) {
  const m = /prompt of (\d+) tokens does not fit the (\d+)-token context/.exec(String(message));
  return m && json(400, { error: { code: 400, type: 'exceed_context_size_error', message: `request (${m[1]} tokens) exceeds the available context size (${m[2]} tokens)`, n_prompt_tokens: +m[1], n_ctx: +m[2] } });
}

// root: Oakbloom's folder. files(id): { model, mmproj } of a Qwen 4 that ArcAngel can run and that is on this computer, or null.
// on(): the user chose ArcAngel. hw(): the hardware as last seen. taken(): Oakbloom itself uses the card for something else (a
// picture, a video, speech). size(id): the context the user chose for the model (2.225).
function make({ root, logDir, files, on, hw, taken = () => false, size = () => CTX, log = () => {}, base }) {
  const dir = path.join(root, 'arcangel'), NEW = COMMIT.slice(0, 12), home = path.join(dir, NEW);
  const libOf = h => path.join(h, 'build', 'libinkling.so'), pythonOf = h => path.join(h, 'server', '.venv', 'bin', 'python'), pidFile = path.join(root, 'arcangel.pid');
  const key = crypto.randomBytes(32).toString('hex'), auth = { Authorization: `Bearer ${key}` };
  let plain = null;                                      // fetch as it was before install()
  let child = null, ready = false, starting = null, idle = null, failed = null, model = '', reads = false, room = CTX;   // room: the context it was started with
  const told = new Set();
  const using = { arc: 0, llama: 0 };                    // chat requests now with each engine

  // ---------- the versions on this computer: this Oakbloom's own (NEW), and an older one until NEW has proven itself ----------
  const note = (n, change) => { const f = path.join(dir, n, 'oakbloom.json'); try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); if (change) { Object.assign(o, change); fs.writeFileSync(`${f}.part`, JSON.stringify(o)); fs.renameSync(`${f}.part`, f); } return o; } catch { return null; } };
  function versions() {
    let names = []; try { names = fs.readdirSync(dir).filter(n => /^[0-9a-f]{12}$/.test(n)); } catch { return []; }
    return names.map(name => ({ name, home: path.join(dir, name), ...(note(name) || {}) })).filter(v => v.chip && fs.existsSync(libOf(v.home)) && fs.existsSync(pythonOf(v.home)))
      .sort((a, b) => (b.name === NEW) - (a.name === NEW) || String(b.at).localeCompare(String(a.at)));
  }
  const usable = () => { const chip = chipOf((hw() || {}).gpu), all = versions(); return all.filter(v => v.chip === chip && !v.bad); };
  const installed = () => versions().some(v => !v.bad);
  const takes = id => !!(plain && !failed && on() && supported(hw()) && usable().length && files(id));
  let running = '', backAt = 0;                          // the version that was started last; when an older one was taken again
  // The new version failed before it had proven itself: true when there is an older one to go on with.
  function back(why) {
    if (running !== NEW || (note(NEW) || {}).proven || !usable().some(v => v.name !== NEW)) return false;
    if (!note(NEW, { bad: words(why).slice(0, 300) })) return false;
    backAt = Date.now(); log(`[arcangel] the new version ${NEW.slice(0, 7)} failed: ${words(why)}; the earlier one is used again`);
    for (const f of told) try { f(words(why), true); } catch { /* the window is gone */ }
    return true;
  }
  // A good answer by the new version. After enough of them the older version goes.
  function good() {
    const all = versions(), n = running === NEW && all.length > 1 && all.find(v => v.name === NEW && !v.proven);
    if (!n) return;
    if ((n.good || 0) + 1 < PROVEN) { note(NEW, { good: (n.good || 0) + 1 }); return; }
    note(NEW, { proven: true });
    for (const v of all) if (v.name !== NEW) fs.rmSync(v.home, { recursive: true, force: true });
    log(`[arcangel] version ${NEW.slice(0, 7)} has given ${PROVEN} good answers; the earlier one is deleted`);
  }

  function fail(why) {
    if (failed) return;
    failed = { at: Date.now(), why: words(why).slice(0, 300) };
    log(`[arcangel] ${failed.why}; the normal engine takes over`);
    for (const f of told) try { f(failed.why); } catch { /* the window is gone */ }
  }

  // Another program fills the card: no fault of ArcAngel. llama.cpp takes this question (it makes do with what is left), and
  // the next one is looked at anew.
  let busyAt = 0, fullUntil = 0, shared = '', watch = null;   // shared: another program came onto the card while this ArcAngel ran
  function others() {
    let engine = 0; try { engine = parseInt(fs.readFileSync(path.join(root, 'engine.pid'), 'utf8'), 10) || 0; } catch { /* not started here */ }
    return othersOnCard(((hw() || {}).gpu || {}).slot, [engine, child && child.pid].filter(Boolean));
  }
  const holding = n => `another program holds ${(n / GiB).toFixed(1)} GB of the graphics card`;
  // While ArcAngel runs. It makes way at once, also in the middle of an answer (llama.cpp then writes it): two programs that
  // fill the card together can take the whole graphics driver down. It starts anew with a later question.
  let before = 0;                                        // what others held when ArcAngel started
  function came() {
    if (!shared && child) { const n = others(), grew = n.all - before; if (n.card > CROWD || grew > GREW) { shared = n.card > CROWD ? holding(n.card) : `another program took ${(grew / GiB).toFixed(1)} GB of graphics memory`; log(`[arcangel] ${shared}`); } }
    return shared && Object.assign(new Error(shared), { crowded: true });
  }
  function watchCard() {
    clearInterval(watch); shared = '';
    watch = setInterval(() => {
      if (!child) return clearInterval(watch);
      if (came() && ready) { if (using.arc) trouble('ArcAngel makes way'); stop('another program needs the graphics card'); }
    }, WATCH_MS); watch.unref();
  }
  // What to do about an ArcAngel that failed: nothing against it when it had to share the card (llama.cpp answers now, and it
  // starts anew after a minute); else the earlier version, or llama.cpp for good.
  function trouble(why) {
    if (shared) { fullUntil = Date.now() + 60000; makeWay(`${words(why)} (${shared})`); } else if (!back(why)) fail(why);
  }
  function crowded() {
    if (Date.now() < fullUntil) return Object.assign(new Error('the graphics card is full'), { crowded: true });
    const n = others().card; return n > CROWD && Object.assign(new Error(holding(n)), { crowded: true });
  }
  function makeWay(why) {
    busyAt = Date.now(); log(`[arcangel] ${words(why)}; the normal engine takes this question`);
    for (const f of told) try { f(words(why), 'busy'); } catch { /* the window is gone */ }
  }

  // ---------- the process ----------
  const logFile = path.join(logDir, 'arcangel.log');
  const lastRun = () => { const text = fs.readFileSync(logFile, 'utf8').slice(-6000); return text.slice(text.lastIndexOf('==== ') + 1); };
  // Its last words: ArcAngel says why it cannot start on its last line ("engine: only 9.1 GiB of VRAM free ...").
  // It ran and then went: only a line about an error is the reason, the last line may be about anything.
  function lastWords(ran) {
    try {
      const lines = lastRun().split('\n').map(l => l.trim()).filter(l => l && !/^(==|Traceback|File |\^|~)/.test(l));
      return (lines.reverse().find(l => (ran ? /error|failed|lost|abort|exception|out of memory/i : /error|fail|not |no /i).test(l)) || (!ran && lines[0]) || '').replace(/^\w*(Error|Exception):\s*/, '').slice(0, 240);
    } catch { return ''; }
  }
  async function killStray() {
    let pid = 0; try { pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10); } catch { return; }
    // A process number is used again after a restart of the computer: only a process that is ArcAngel is ended.
    let cmd = ''; try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { /* gone */ }
    if (cmd.includes('arcangel')) { await platform.killTree(pid); for (let i = 0; i < 50 && platform.alive(pid); i++) await wait(100); }
    fs.rmSync(pidFile, { force: true });
  }
  let ending = Promise.resolve();
  const calls = new Set();                               // the questions ArcAngel is answering: their AbortControllers
  function stop(why = '') {
    clearTimeout(idle);
    const c = child; child = null; ready = false;
    ending = ending.then(async () => {
      if (!c) return killStray();
      // 2.205: not in the middle of a job on the card: the driver wrote errors each time that was done (the test PC, 2026-12-29).
      // Its open answers are let go of; it notices that within 16 words, but not while it reads a text, so not longer than this.
      for (const a of calls) a.abort(new Error('ArcAngel was stopped'));
      for (const until = Date.now() + LET_GO_MS; Date.now() < until && c.exitCode === null && c.signalCode === null;) { const s = await stats(); if (!s || !s.busy) break; await wait(50); }
      await platform.killTree(c.pid);
      for (let i = 0; i < 100 && c.exitCode === null && c.signalCode === null; i++) await wait(50);   // the card's memory is free once it is gone
      fs.rmSync(pidFile, { force: true });
      if (why) log(`[arcangel] stopped (${why})`);
    });
    return ending;
  }
  function restIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => { if (!using.arc) stop('nothing asked for 5 minutes'); }, IDLE_MS); idle.unref();
  }
  // Takes llama.cpp's model off the graphics card. When that does not work, ArcAngel must not start beside it.
  async function emptyLlama() {
    const loaded = async () => ((await (await plain(`${base}/models`, { signal: AbortSignal.timeout(5000) })).json()).data || []).filter(m => m.status && ['loaded', 'loading', 'sleeping'].includes(m.status.value)).map(m => m.id);
    const no = () => Object.assign(new Error('the normal engine still holds the graphics card'), { crowded: true });
    let list = []; try { list = await loaded(); } catch (e) { if (e.cause && e.cause.code === 'ECONNREFUSED') return; throw no(); }
    for (const id of list) await plain(`${base}/models/unload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id }), signal: AbortSignal.timeout(15000) }).catch(() => {});
    for (let i = 0; list.length && i < 60; i++) { try { if (!(await loaded()).length) return; } catch { /* asked again */ } await wait(250); }
    if (list.length) throw no();
  }
  async function start(id) {
    const f = files(id), v = usable()[0];
    if (!v) throw new Error('ArcAngel is not installed for this graphics card');
    if (!f) throw new Error('the files of the model are gone');
    await ending; await killStray();
    let full = crowded(); if (full) throw full;
    before = others().all;
    await emptyLlama();
    const ours = () => taken() && Object.assign(new Error('Oakbloom uses the graphics card for a picture, a video or speech'), { crowded: true });
    full = ours(); if (full) throw full;
    fs.mkdirSync(logDir, { recursive: true });
    try { if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, logFile.replace(/\.log$/, '.old.log')); } catch { /* none yet */ }
    const out = fs.openSync(logFile, 'a');
    const how = v.name === NEW ? RUN : v.run || FIRST_RUN;   // this Oakbloom's own version gets what this Oakbloom knows, also when it was built earlier
    const args = [path.join(HERE, 'env.sh'), ONEAPI, pythonOf(v.home), '-u', path.join(HERE, 'serve.py'), path.join(v.home, 'server'), '--model', f.model, ...(f.mmproj ? ['--mmproj', f.mmproj] : []),
      '--n-ctx', String(room = size(id)), ...how.args, '--host', '127.0.0.1', '--port', String(PORT)];
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ARCANGEL|INK|Q4)_|^OAK_TOKEN$/.test(k)));
    Object.assign(env, how.env, { OAK_ARC_KEY: key, XDG_CACHE_HOME: path.join(dir, 'cache'), PYTHONDONTWRITEBYTECODE: '1' });
    fs.writeSync(out, `\n==== ${new Date().toISOString()} starting ArcAngel ${v.name.slice(0, 7)}: ${args.slice(6).join(' ')}\n`);
    const t0 = Date.now(), c = spawn('bash', args, platform.bgOptions({ cwd: v.home, env, stdio: ['ignore', out, out] }));
    fs.closeSync(out);
    running = v.name; child = c; model = id; reads = !!f.mmproj;
    watchCard();
    let gone = '';
    c.on('error', e => { gone = `ArcAngel could not start: ${e.message}`; if (child === c) child = null; });
    c.on('exit', (code, sig) => {
      if (child !== c) return;                           // Oakbloom stopped it
      gone = gone || `ArcAngel ${ready ? 'stopped by itself' : 'did not start'} (${sig || `code ${code}`})`;
      const was = ready; child = null; ready = false;
      fs.rmSync(pidFile, { force: true });
      if (was) { const l = lastWords(true); trouble(`${gone}${l ? `: ${l}` : ''}`); }
    });
    if (c.pid) fs.writeFileSync(pidFile, String(c.pid));
    for (let i = 1; Date.now() - t0 < START_MS; i++) {
      await wait(250);
      if (gone) { const l = lastWords(); throw new Error(`${gone}${l ? `: ${l}` : ''}`); }
      if (child !== c) throw Object.assign(new Error('ArcAngel was stopped while it started'), { stopped: true });
      if ((full = ours() || (i % 2 === 0 && came()))) { await stop(); throw full; }   // it came while ArcAngel was loading
      let there = false; try { there = (await plain(`${URL_}/stats`, { headers: auth, signal: AbortSignal.timeout(2000) })).ok; } catch { /* still loading */ }
      if (!there) continue;
      const slots = /hot-expert cache (\d+) of/.exec(lastRun());
      if (slots && slots[1] < FEW) { fullUntil = Date.now() + 120000; full = crowded(); await stop(); throw full; }
      await firstQuestion(v);
      if (child !== c) continue;                         // it ended, or Oakbloom stopped it, meanwhile
      ready = true; log(`[arcangel] version ${v.name.slice(0, 7)} running on ${URL_} (process ${c.pid}, ${((Date.now() - t0) / 1000).toFixed(1)} s)`); restIdle(); return;
    }
    await stop();
    throw Object.assign(new Error(`ArcAngel was not ready after ${Math.round(START_MS / 1000)} seconds`), { slow: true });
  }
  // A new version next to an older one has to answer one easy question before it gets the user's.
  async function firstQuestion(v) {
    if (v.name !== NEW || v.proven || v.good || !usable().some(o => o.name !== NEW)) return;
    let said = '';
    try {
      const r = await plain(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120000),
        body: JSON.stringify(requestFor({ messages: [{ role: 'user', content: 'Reply with just the word: ready' }], reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false }, max_tokens: 200, stream: false })) });
      const j = await r.json(); said = r.ok ? ((((j.choices || [])[0] || {}).message || {}).content || '') : `HTTP ${r.status}`;
    } catch (e) { said = words(e); }
    if (/ready/i.test(said)) return;
    if (child) { await stop(); throw new Error(`it answered "${words(said).slice(0, 60)}" when asked for one word`); }
  }
  const up = id => {
    if (ready && child && model === id && room === size(id)) return Promise.resolve();
    if (!starting) starting = (child ? stop(model === id ? 'another context size' : 'another version of the model') : Promise.resolve()).then(() => start(id)).finally(() => { starting = null; });
    return starting;
  };
  const stats = async () => { try { const r = await plain(`${URL_}/stats`, { headers: auth, signal: AbortSignal.timeout(2000) }); return r.ok ? await r.json() : null; } catch { return null; } };

  // ---------- whose turn it is ----------
  // An engine only gives up the graphics card when it has no request left (another program may be using it too).
  let line = Promise.resolve();
  function turn(who, signal, prepare) {
    const mine = line.then(async () => {
      const other = who === 'arc' ? 'llama' : 'arc';
      while (using[other] || taken()) { if (signal && signal.aborted) throw signal.reason; await wait(50); }
      if (signal && signal.aborted) throw signal.reason;
      using[who]++;                                      // counted before the start, so nobody takes the card meanwhile
      try { await prepare(); } catch (e) { using[who]--; throw e; }
    });
    line = mine.catch(() => {});
    let open = true;
    const done = () => { if (open) { open = false; using[who]--; if (who === 'arc') restIdle(); } };
    // Stop is heard at once, also while the engine is still starting; the start goes on and serves the next question.
    return new Promise((ok, no) => {
      const off = () => { no(signal.reason); mine.then(done, () => {}); };
      if (signal) signal.addEventListener('abort', off, { once: true });
      mine.then(() => { if (signal) signal.removeEventListener('abort', off); if (!(signal && signal.aborted)) ok(done); }, e => { if (signal) signal.removeEventListener('abort', off); no(e); });
    });
  }

  // A response whose body tells when it is done with (read to the end, failed, or let go).
  function follow(r, source, done) {
    const it = source[Symbol.asyncIterator]();
    const body = new ReadableStream({
      async pull(c) { try { const n = await it.next(); if (n.done) { done(); c.close(); } else c.enqueue(n.value); } catch (e) { done(); c.error(e); } },
      async cancel() { done(); try { await it.return(); } catch { /* ended */ } },
    });
    return new Response(body, { status: r.status, headers: { 'Content-Type': r.headers.get('content-type') || 'application/json' } });
  }

  async function byLlama(input, init) {
    const release = await turn('llama', init.signal, async () => { if (starting) await starting.catch(() => {}); if (child) await stop('the normal engine needs the graphics card'); });
    let r;
    try {
      r = await plain(input, init);
      if (!r.ok || !r.body) { const text = await r.text(); release(); return new Response(text, { status: r.status, headers: { 'Content-Type': r.headers.get('content-type') || 'application/json' } }); }
    } catch (e) { release(); throw e; }
    return follow(r, r.body, release);
  }

  // Stopped by the user or by Oakbloom: ArcAngel looks every 16 words whether someone still listens, and not while it reads.
  // Still busy after a minute and a half: it hangs (a driver that stopped, for example).
  async function watchStop() {
    const c = child;
    for (let i = 0; i < 45; i++) { await wait(2000); if (child !== c || using.arc) return; const s = await stats(); if (s && !s.busy) return; }
    if (child === c && !using.arc) { trouble('ArcAngel stopped answering'); await stop(); }
  }

  async function byArc(input, init, body) {
    let release, c = null; const t0 = Date.now(), earlier = () => backAt >= t0 && takes(body.model);
    // llama.cpp takes the request over. Not a failure when Oakbloom itself stopped ArcAngel meanwhile (its exit comes a
    // moment after the connection breaks, and brings the better reason).
    const again = async why => { if (!shared) await wait(300); if (child === c) { trouble(why); await stop(); } return earlier() ? byArc(input, init, body) : byLlama(input, init); };
    try { release = await turn('arc', init.signal, () => up(body.model)); }
    catch (e) {
      if (init.signal && init.signal.aborted) throw e;
      if (e && e.crowded) { makeWay(e); return byLlama(input, init); }
      if (!(e && e.stopped) && backAt < t0 && fullUntil < t0) trouble(e);   // stopped: by Oakbloom, while it started. backAt: another question has seen to it
      return !(e && e.slow) && earlier() ? byArc(input, init, body) : byLlama(input, init);
    }
    c = child;
    const signal = init.signal;
    const letGo = () => { calls.delete(ctl); release(); if (signal && signal.aborted) watchStop(); };
    // Looked at once more before each question: its first job for the card is what died when another program had come (the test PC).
    let r, first = [], it, full = using.arc === 1 ? came() : null;
    if (full) { release(); trouble('ArcAngel makes way'); await stop(); return byLlama(input, init); }
    // A job that died on the card: ArcAngel keeps the connection and says nothing. It does not tell how far it has read, but
    // its count of words grows as soon as it writes (a long tool call comes in one piece at its end).
    const ctl = new AbortController(), limit = patience(body); calls.add(ctl); let since = Date.now(), may = limit, count;
    const look = setInterval(async () => {
      if (using.arc > 1) { since = Date.now(); return; }  // it answers one after the other: this one may be waiting
      const s = await stats(); if (s && count !== undefined && s.ctx_used !== count) { since = Date.now(); may = QUIET_MS; } if (s) count = s.ctx_used;
      if (Date.now() - since > may && child === c) { full = crowded(); ctl.abort(new Error(`no word for ${Math.round((Date.now() - since) / 1000)} seconds`)); }
    }, Math.min(3000, QUIET_MS / 4)); look.unref();
    try {
      r = await plain(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(requestFor(body, room)), signal: signal ? AbortSignal.any([signal, ctl.signal]) : ctl.signal });
      if (!body.stream || !r.ok) {
        const text = await r.text();
        let j = null; try { j = JSON.parse(text); } catch { /* no JSON */ }
        const said = (j && j.error && j.error.message) || '';
        letGo();
        if (!r.ok) return overflowOf(said) || (r.status === 400 && hasPictures(body) ? json(400, j || { error: { message: text } }) : await again(`ArcAngel gave an error: ${said || `HTTP ${r.status}`}`));
        good();
        return json(200, { ...j, model: body.model, timings: timingsOf(j.timings) });
      }
      // It opens the stream at once and only then reads the text. Nothing is passed on before the first word (or error), so
      // that an error can still be answered as llama.cpp does, or by llama.cpp.
      it = events(r.body);
      for (;;) {
        const n = await it.next();
        if (n.done) throw new Error('it ended without a word');
        first.push(n.value);
        if (n.value.error) { const e = n.value.error.message || 'unknown'; await it.return(); letGo(); return overflowOf(e) || await again(`ArcAngel gave an error: ${e}`); }
        const w = (n.value.choices || [])[0];
        if (w && (w.finish_reason || Object.keys(w.delta || {}).some(k => k !== 'role' && w.delta[k]))) break;
      }
    } catch (e) {
      letGo();
      if (signal && signal.aborted) throw e;
      if (full) { makeWay(full); if (child === c) await stop(); return byLlama(input, init); }
      return again(`ArcAngel did not answer: ${words(e)}`);
    } finally { clearInterval(look); }
    const enc = new TextEncoder();
    const out = async function* () {
      let ended = false;
      try {
        for (;;) {
          let v = first.shift();
          if (!v) {
            // A tool call comes in one piece when it is finished, a long file after minutes of silence, and Oakbloom takes
            // 90 seconds of silence for a hang. So as long as its count of words grows, it is said that it is alive.
            const next = it.next(); let n, seen = -1;
            for (;;) {
              let t; n = await Promise.race([next, new Promise(ok => { t = setTimeout(ok, ALIVE_MS); })]); clearTimeout(t);
              if (n) break;
              const s = await stats();
              if (s && s.ctx_used !== seen) { seen = s.ctx_used; yield enc.encode('data: {"choices":[]}\n\n'); }
            }
            if (n.done) break;
            v = n.value;
          }
          if (v === '[DONE]') { ended = true; good(); yield enc.encode('data: [DONE]\n\n'); continue; }
          if (v.error) throw new Error(v.error.message || 'unknown');
          const w = (v.choices || [])[0];
          if (w && w.finish_reason) {                    // the numbers of this answer, unless another one has ended since
            const s = await stats(), l = s && s.last;
            if (l && (!v.usage || (l.prompt_tokens === v.usage.prompt_tokens && l.completion_tokens === v.usage.completion_tokens))) v.timings = timingsOf(l);
          }
          yield enc.encode(`data: ${JSON.stringify({ ...v, model: body.model })}\n\n`);
        }
        if (!ended) throw new Error('it stopped in the middle of the answer');
      } catch (e) {
        if (signal && signal.aborted) throw e;
        await wait(300);
        if (child === c) { trouble(`ArcAngel stopped in the middle of an answer: ${words(e)}`); await stop(); }
        throw new Error('The engine stopped in the middle of the answer (connection terminated).');
      } finally { await it.return().catch(() => {}); }
    };
    return follow(r, out(), letGo);
  }
  async function* events(stream) {
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of stream) {
      buf += dec.decode(chunk, { stream: true });
      for (let nl; (nl = buf.indexOf('\n')) >= 0;) {
        const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!l.startsWith('data:')) continue;
        const d = l.slice(5).trim();
        if (d === '[DONE]') yield d; else if (d) yield JSON.parse(d);
      }
    }
  }

  // ---------- the calls Oakbloom makes to its engine ----------
  async function route(input, init, url) {
    const p = url.pathname, q = url.searchParams, method = String(init.method || 'GET').toUpperCase();
    if (method === 'POST' && /^\/v1\/(chat\/)?completions$/.test(p)) {
      let b = null; try { b = JSON.parse(init.body); } catch { /* the engine says so */ }
      const strict = !!(init.headers && init.headers['X-Oak-Strict']);
      if (!b || p === '/v1/completions' || !takes(b.model) || beyond(b, strict) || (hasPictures(b) && !files(b.model).mmproj)) return byLlama(input, init);
      // Writing on inside a stopped answer: it would begin a new one. The agent then asks with a message (noGoOn).
      if (endsInAnswer(b)) return json(400, { error: { code: 400, type: 'invalid_request_error', message: 'ArcAngel cannot write on inside an answer' } });
      return byArc(input, init, b);
    }
    if (method === 'GET' && (p === '/v1/models' || p === '/models') && !q.has('reload') && child) {
      const r = await plain(input, init); if (!r.ok) return r;
      const j = await r.json();
      for (const m of j.data || []) if (m.id === model) m.status = { ...(m.status || {}), value: ready ? 'loaded' : 'loading' };
      return json(200, j);
    }
    if (method === 'GET' && child && q.get('model') === model) {
      if (p === '/props') {
        if (!ready) return json(400, { error: { message: 'model is not loaded' } });
        return json(200, { default_generation_settings: { n_ctx: room }, modalities: { vision: reads, audio: false }, chat_template: template(),
          chat_template_caps: { supports_reasoning_effort: true, reasoning_effort_levels: LEVELS } });
      }
      if (p === '/slots') { restIdle(); const s = await stats(); return json(200, s ? [{ id: 0, is_processing: !!s.busy }] : []); }
    }
    // Asking about the model ArcAngel runs would load it in llama.cpp too, on the same card.
    if (method === 'GET' && p === '/slots' && takes(q.get('model'))) return json(200, []);
    if (method === 'POST' && p === '/models/unload' && child) {
      let b = {}; try { b = JSON.parse(init.body); } catch { /* the engine says so */ }
      if (b.model === model) { await stop('the graphics card is needed'); return json(200, { success: true }); }
    }
    return plain(input, init);
  }
  // The chat template ArcAngel took out of the model file (thinking.js looks in it for the way to switch thinking off).
  function template() {
    try { const c = path.join(dir, 'cache', 'arcangel'); return fs.readFileSync(path.join(c, fs.readdirSync(c).find(d => d.startsWith('qwen4-')), 'chat_template.jinja'), 'utf8'); } catch { return '{{ enable_thinking }}'; }
  }
  function install() {
    plain = globalThis.fetch;
    globalThis.fetch = (input, init = {}) => {
      if (typeof input !== 'string' || !input.startsWith(base + '/') || (!child && !on())) return plain(input, init);
      return route(input, init, new URL(input));
    };
  }

  // ---------- putting it on the computer ----------
  const has = (...p) => p.some(x => fs.existsSync(x));
  const onPath = n => String(process.env.PATH || '').split(':').some(d => d && fs.existsSync(path.join(d, n)));
  const libHere = n => ['/usr/lib64', '/usr/lib', '/usr/local/lib64', '/usr/local/lib', '/usr/lib/x86_64-linux-gnu'].some(d => { try { return fs.readdirSync(d).some(f => f.startsWith(n)); } catch { return false; } });
  function missing() {
    if (process.env.OAK_ARC_MISSING !== undefined) return process.env.OAK_ARC_MISSING.split(',').filter(Boolean);   // tests
    let mkl = false; try { mkl = fs.readdirSync(path.join(ONEAPI, 'mkl')).some(v => has(path.join(ONEAPI, 'mkl', v, 'lib', 'libmkl_sycl_blas.so'))); } catch { /* not there */ }
    return [has(path.join(ONEAPI, 'setvars.sh')) && has(path.join(ONEAPI, 'compiler/latest/bin/icpx')) || 'intel-oneapi-compiler-dpcpp-cpp', mkl || 'intel-oneapi-mkl-sycl-devel',
      libHere('libze_intel_gpu.so') || 'intel-compute-runtime', libHere('libze_loader.so') || 'oneapi-level-zero', onPath('ocloc') || 'intel-ocloc',
      onPath('cmake') || 'cmake', onPath('ninja') || 'ninja-build', onPath('python3') || 'python3'].filter(x => x !== true);
  }
  const fedora = () => { try { return /^ID(_LIKE)?=.*\bfedora\b/m.test(fs.readFileSync('/etc/os-release', 'utf8')); } catch { return false; } };

  // Runs a program and hands its lines on. Rejects with its last lines.
  const run = (cmd, args, { signal, onLine = () => {}, codes = {}, ...o } = {}) => new Promise((ok, no) => {
    const c = spawn(cmd, args, platform.bgOptions({ ...o, stdio: ['ignore', 'pipe', 'pipe'] }));
    let tail = '', buf = '';
    const end = () => platform.killTree(c.pid);
    if (signal) { if (signal.aborted) end(); signal.addEventListener('abort', end, { once: true }); }
    const take = d => { tail = (tail + d).slice(-6000); buf += d; for (let nl; (nl = buf.search(/[\r\n]/)) >= 0;) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (l) onLine(l); } };
    c.stdout.setEncoding('utf8').on('data', take); c.stderr.setEncoding('utf8').on('data', take);
    c.on('error', e => no(new Error(e.code === 'ENOENT' ? `${cmd} is not on this computer` : e.message)));
    c.on('close', code => {
      if (signal) signal.removeEventListener('abort', end);
      if (signal && signal.aborted) return no(new Error('Cancelled.'));
      if (code === 0) return ok();
      log(`[arcangel] ${path.basename(cmd)} ended with code ${code}:\n${tail.trim()}`);
      const l = tail.trim().split('\n').map(x => x.trim()).filter(Boolean);
      no(new Error(codes[code] || l.reverse().find(x => /error|failed|cannot|no space/i.test(x)) || l[0] || `${path.basename(cmd)} ended with code ${code}`));
    });
  });

  async function put({ send, signal }) {
    const say = text => send({ type: 'status', text });
    const chip = chipOf((hw() || {}).gpu);
    if (!supported(hw())) throw new Error('ArcAngel needs Linux, an Intel Arc B580 or a larger card of that family, and 48 GB of memory.');
    if (missing().length) {
      if (!fedora()) throw new Error(`These packages are missing: ${missing().join(', ')}. Oakbloom installs them by itself on Fedora only. On other systems follow github.com/itstxl/arcangel, then try again.`);
      say('Installing Intel\'s packages (about 6 GB on the disk). Type your password in the window that opens…');
      const script = fs.readFileSync(path.join(HERE, 'packages.sh'), 'utf8');
      await run(process.env.OAK_PKEXEC || 'pkexec', ['/bin/sh', '-c', script], { signal,
        codes: { 126: 'The password window was closed, so nothing was installed.', 127: 'The password was not accepted, so nothing was installed.' },
        onLine: l => { const m = /^\[\s*(\d+)\/(\d+)\]/.exec(l); if (m) say(`Installing Intel's packages: step ${m[1]} of ${m[2]}…`); } });
      const left = missing(); if (left.length) throw new Error(`Still missing after installing: ${left.join(', ')}.`);
    }
    const mine = versions().find(v => v.name === NEW);
    if (!mine || mine.chip !== chip) {
      const fresh = `${home}.new`, tar = path.join(dir, 'source.tar');
      fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true });
      try {
        say('Downloading ArcAngel…');
        const r = await plain(process.env.OAK_ARC_SOURCE || SOURCE.url, { signal, headers: { 'User-Agent': 'Oakbloom' } });
        if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status}.`);
        const data = zlib.gunzipSync(Buffer.from(await r.arrayBuffer()), { maxOutputLength: 64 * 1024 * 1024 });
        if (crypto.createHash('sha256').update(data).digest('hex') !== SOURCE.sha256) throw new Error('What GitHub sent is not the version that was tested, so it was not used.');
        fs.writeFileSync(tar, data);
        await run('tar', ['-xf', tar, '--strip-components=1', '-C', fresh], { signal });
        say('Setting up its Python…');
        const venv = path.join(fresh, 'server', '.venv');
        await run('python3', ['-m', 'venv', venv], { signal });
        await run(path.join(venv, 'bin', 'python'), ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '--only-binary', ':all:', '-r', path.join(fresh, 'server', 'requirements.txt')], { signal });
        say('Building ArcAngel for this graphics card (about 5 minutes)…');
        const work = path.join(fresh, 'work'), env = path.join(HERE, 'env.sh');
        await run('bash', [env, ONEAPI, 'cmake', '-S', fresh, '-B', work, '-G', 'Ninja', '-DCMAKE_CXX_COMPILER=icpx', '-DCMAKE_BUILD_TYPE=Release', `-DINK_AOT_TARGETS=${chip}`], { signal });
        await run('bash', [env, ONEAPI, 'nice', 'cmake', '--build', work, '--target', 'inkling'], { signal,
          onLine: l => { const m = /^\[(\d+)\/(\d+)\]/.exec(l); if (m) say(m[1] === m[2] || +m[1] + 1 >= +m[2] ? 'Building ArcAngel: the last step takes a few minutes…' : `Building ArcAngel: ${m[1]} of ${m[2]}…`); } });
        fs.mkdirSync(path.join(fresh, 'build'), { recursive: true });
        fs.renameSync(path.join(work, 'libinkling.so'), path.join(fresh, 'build', 'libinkling.so'));
        fs.rmSync(work, { recursive: true, force: true });
        fs.writeFileSync(path.join(fresh, 'oakbloom.json'), JSON.stringify({ commit: COMMIT, chip, at: new Date().toISOString(), run: RUN }));
        // The version in use until now stays (and runs on); everything else goes.
        const keep = (usable().find(v => v.name !== NEW) || {}).name;
        if (running === NEW) await stop();
        for (const d of fs.readdirSync(dir)) if (path.join(dir, d) !== fresh && d !== 'cache' && d !== keep) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
        fs.renameSync(fresh, home);
      } catch (e) { fs.rmSync(fresh, { recursive: true, force: true }); fs.rmSync(tar, { force: true }); throw e; }
    } else if (mine.bad) note(NEW, { bad: undefined, good: 0 });   // the user wants to try it again
    failed = null; notDone = '';
  }

  // ---------- a new version for who has an older one ----------
  let work = null, notDone = '';                         // the build in the background; why it could not be done (tried once per start)
  const outdated = () => { const all = versions(); return all.length > 0 && !all.some(v => v.name === NEW); };
  async function refresh() {
    if (work || notDone || !plain || !on() || !supported(hw()) || !outdated() || missing().length) return;
    const ctl = new AbortController(), w = work = { ctl, text: '' };
    log(`[arcangel] a new version (${NEW.slice(0, 7)}) is made ready; the earlier one is used meanwhile`);
    w.done = put({ send: e => { w.text = e.text || w.text; }, signal: ctl.signal }).then(() => log(`[arcangel] the new version ${NEW.slice(0, 7)} is ready; it is used from the next start of the engine`),
      e => { if (!ctl.signal.aborted) { notDone = words(e).slice(0, 300); log(`[arcangel] the new version is not ready: ${notDone}`); } }).finally(() => { work = null; });
    await w.done;
  }
  const quit = async () => { if (work) { const w = work; w.ctl.abort(); await w.done; } };
  // For Setup, after the user asked for the new version: the next question starts it. Not while an answer is written.
  const renew = async () => { if (running !== NEW && !using.arc) await stop('the new version takes over'); };
  function news() {
    const all = versions(), n = all.find(v => v.name === NEW);
    if (!all.some(v => v.name !== NEW)) return null;
    if (work) return { state: 'building', text: work.text };
    if (n && n.bad) return { state: 'failed', why: n.bad };
    if (!n) return { state: 'waiting', why: notDone, password: missing().length > 0 };
    return n.proven || running === NEW ? null : { state: 'ready' };
  }
  async function remove() { await quit(); await stop(); failed = null; running = ''; fs.rmSync(dir, { recursive: true, force: true }); }

  return { install, installed, missing, put, remove, stop, refresh, quit, renew, building: () => !!work, takes, supported: () => supported(hw()), retry: () => { failed = null; },
    onFail: f => { told.add(f); return () => told.delete(f); }, failedSince: t => (!!failed && failed.at >= t) || backAt >= t || busyAt >= t, busySince: t => busyAt >= t,
    status: () => ({ installed: installed(), on: on(), running: !!child && ready, starting: !!child && !ready, failed: failed && failed.why, version: (usable()[0] || { name: NEW }).name.slice(0, 7), news: news() }) };
}

module.exports = { make, othersOnCard, PROVEN, supported, chipOf, beyond, requestFor, timingsOf, overflowOf, COMMIT, SOURCE, PORT, SAMPLING };
