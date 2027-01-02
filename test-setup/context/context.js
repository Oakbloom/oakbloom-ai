// The context sizes of Setup → Model with a real model, on a Windows or Linux computer with Oakbloom installed: loading, reading a text that nearly fills the
// context (and finding five facts in it), writing at the end of it, memory, and a long job in the real app whose early results are needed at the end.
// The size is changed through Setup's own route, so that is tried too. The installed engine program and model files are used a second time, with settings, chats
// and files of their own in OUT. Starts nothing when a model is loaded; ends when one comes, when memory runs low, when the graphics driver reports a fault
// (Linux), or when the file OUT/stop is there.
//   node context.js --out OUT --model ID --ini models.ini --hub HUGGINGFACE_HUB --llama LLAMA [--arcangel FOLDER] [--sizes 65536,131072] [--stages load,read,job] [--fill 0.7] [--threads 8] [--keep 4]
// --ini and --arcangel are copied, never written to. --engine URL: an engine that runs already (to try the script).
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn, execFileSync } = require('node:child_process');
const REPO = path.resolve(__dirname, '../..'), WIN = process.platform === 'win32', shop = require('./workshop');
const opt = (n, d = '') => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const OUT = path.resolve(opt('out')), MODEL = opt('model'), ROOT = path.join(OUT, 'app'), DATA = path.join(ROOT, 'data'), DOCS = path.join(ROOT, 'docs'), HOME = path.join(ROOT, 'home');
const PORT = 9940, CORE = 3191, KEY = 'c'.repeat(64), SHARE = 'oak-test', KEEP = Number(opt('keep', '4')) * 1024 ** 3, FILL = Number(opt('fill', '0.7')), ARC = opt('arcangel'), stages = opt('stages', 'load,read,job').split(',');
const base = opt('engine') || `http://127.0.0.1:${PORT}`, LOG = path.join(ROOT, 'logs', 'engine.log'), sleep = ms => new Promise(r => setTimeout(r, ms)), GB = n => +(n / 1024 ** 3).toFixed(1);
let engine = null, core = null, ended = false;
for (const d of [DATA, DOCS, HOME, path.join(ROOT, 'logs')]) fs.mkdirSync(d, { recursive: true }); fs.rmSync(path.join(OUT, 'stop'), { force: true });
const say = t => { const l = `${new Date().toISOString().slice(11, 19)} ${t}`; console.log(l); fs.appendFileSync(path.join(OUT, 'run.log'), l + '\n'); };
const result = { model: MODEL, arcangel: !!ARC, sizes: {} }, keep = () => fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));

const gone = c => !c || c.exitCode !== null || c.signalCode !== null;
function killTree(c) { if (gone(c)) return; try { if (WIN) execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }
async function end(why, code = 0) {
  if (ended) return; ended = true; say(`ending: ${why}`); keep();
  if (!gone(core)) { await api('POST', '/api/setup/context', { id: MODEL, size: 65536 }).catch(() => {}); if (!WIN) core.kill('SIGTERM'); for (let i = 0; i < 60 && !WIN && !gone(core); i++) await sleep(200); }   // puts the model away first
  killTree(core); killTree(engine);
  try { const p = Number(fs.readFileSync(path.join(ROOT, 'arcangel.pid'), 'utf8')); if (p && fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(ROOT)) process.kill(p, 'SIGTERM'); } catch { /* gone */ }
  await sleep(2500); say('the card is free'); process.exit(code);
}
process.on('SIGINT', () => end('Ctrl+C', 1)); process.on('SIGTERM', () => end('asked to', 1));

// ---------- safety and memory ----------
const smi = () => { try { const [used, watt, temp] = execFileSync('nvidia-smi', ['--query-gpu=memory.used,power.draw,temperature.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')[0].split(',').map(Number); return { used, watt, temp }; } catch { return null; } };
function xe() {                                          // Intel on Linux: what our own programs hold of the card (MB)
  let n = 0; const seen = new Set(); try { for (const p of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) { let cmd = ''; try { cmd = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8'); } catch { continue; } if (!/llama|arcangel/.test(cmd)) continue;
    for (const f of fs.readdirSync(`/proc/${p}/fdinfo`)) { let t = ''; try { t = fs.readFileSync(`/proc/${p}/fdinfo/${f}`, 'utf8'); } catch { continue; } const id = (/drm-client-id:\s*(\d+)/.exec(t) || [])[1]; if (!id || seen.has(id)) continue; seen.add(id); for (const m of t.matchAll(/^drm-resident-vram\d+:\s*(\d+)\s*(KiB|MiB)?/gm)) n += m[1] * (m[2] === 'MiB' ? 1 : m[2] ? 1 / 1024 : 1 / 1048576); } } } catch { /* not there */ } return Math.round(n); }
const NV = !!smi(), free = () => { try { return Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1]) * 1024; } catch { return os.freemem(); } };
let peak; const fresh = () => { peak = { card: 0, leastFree: free(), watt: 0 }; }; fresh();
function strangers() {
  if (opt('engine')) return [];
  const all = WIN ? [].concat(JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(llama|sd-server|sd-cli)' } | Select-Object ProcessId,ParentProcessId,WorkingSetSize,Name)"], { encoding: 'utf8', windowsHide: true, timeout: 30000 }) || '[]')).map(p => ({ pid: p.ProcessId, ppid: p.ParentProcessId, ws: Number(p.WorkingSetSize), name: p.Name }))
    : execFileSync('ps', ['-eo', 'pid,ppid,rss,args'], { encoding: 'utf8' }).split('\n').map(l => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(m => m && /^\S*(llama|sd-server|sd-cli)\b|arcangel\/serve\.py/.test(m[4]) && !m[4].includes(ROOT)).map(m => ({ pid: +m[1], ppid: +m[2], ws: m[3] * 1024, name: m[4].slice(0, 80) }));
  const own = engine ? engine.pid : -1; return all.filter(p => p.pid !== own && p.ppid !== own && p.ws > 1.5e9);
}
const began = new Date(), fault = () => { try { return (execFileSync('journalctl', ['-k', '--no-pager', '--since', `@${Math.floor(began / 1000)}`], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/.*(wedged|Timedout job|Engine reset|GPU HANG|device lost).*/i) || [])[0]; } catch { return ''; } };
function watch() {
  setInterval(() => { if (fs.existsSync(path.join(OUT, 'stop'))) end('asked to'); const f = free(), g = NV ? smi() : { used: xe() }; if (g) { peak.card = Math.max(peak.card, g.used); peak.watt = Math.max(peak.watt, g.watt || 0); } peak.leastFree = Math.min(peak.leastFree, f); if (f < KEEP) end(`only ${GB(f)} GB of memory free`, 5); }, 2000).unref();
  setInterval(() => { const s = strangers(); if (s.length) return end(`another model is being loaded: ${s[0].name}`, 4); const f = WIN ? '' : fault(); if (f) end(`the graphics driver reported: ${f}`, 7); }, 10000).unref();
}

// ---------- the engine and the test copy ----------
async function api(method, p, body, raw) { const r = await fetch(`http://127.0.0.1:${CORE}${p}`, { method, headers: { 'X-Oak-Key': KEY, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${(await r.text()).slice(0, 300)}`); return raw ? r : r.json(); }
async function start() {
  const s = strangers(); if (s.length) { say(`a model is loaded already (${s[0].name}); nothing was started`); process.exit(3); }
  const setup = require('../../app/core/lib/setup'), alt = !!setup.altOf(MODEL), ini = path.join(DATA, 'models.ini');
  if (opt('ini')) fs.copyFileSync(opt('ini'), ini); setup.setPresetKey(MODEL, 'ctx-size', '65536', ini);
  const c = setup.choiceOf(MODEL);
  let models = '';
  if (ARC) {                                             // its build is copied; the model files are links, so nothing here can touch the real ones
    const to = path.join(ROOT, 'arcangel'); if (!fs.existsSync(to)) execFileSync('cp', ['-a', '--reflink=auto', ARC, to]);
    models = path.join(ROOT, 'models'); const name = 'models--' + MODEL.split(':')[0].replace('/', '--'), from = path.join(opt('hub'), name), into = path.join(models, 'chat', name);
    const copy = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a)) { const x = path.join(a, e); if (fs.statSync(x).isDirectory()) copy(x, path.join(b, e)); else if (/\.gguf$/.test(e)) { if (!fs.existsSync(path.join(b, e))) fs.symlinkSync(fs.realpathSync(x), path.join(b, e)); } else if (fs.statSync(x).size < 1e6) fs.copyFileSync(x, path.join(b, e)); } };
    for (const d of ['snapshots', 'refs']) if (fs.existsSync(path.join(from, d))) copy(path.join(from, d), path.join(into, d));
  }
  fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ welcomed: true, webSearch: false, workspaceKind: 'light', alt: alt ? c.alt : '', ...(c.uncensored ? { uncensored: true, uncensoredAccepted: 'test' } : {}), tuneSet: [MODEL], mtpSet: [MODEL], roomSet: [MODEL], hostSet: [MODEL], cardSet: [MODEL], moeRuleDropped: true, arcRulesDropped: true,
    shareModel: true, shareKey: SHARE, arcangel: !!ARC, ...(models ? { modelsFolder: models } : {}), connectors: [{ id: 'workshop', name: 'Workshop', command: process.execPath, args: [path.join(__dirname, 'workshop.js')], ask: 'never', enabled: true }] }));
  if (!opt('engine')) {
    const log = fs.openSync(LOG, 'a'), args = ['serve', '--host', '127.0.0.1', '--port', String(PORT), '--jinja', '--sleep-idle-seconds', '1800', '--models-max', '1', '--models-memory-margin', '1024', '--models-preset', ini, ...(opt('threads') ? ['--threads', opt('threads')] : [])];
    const env = { ...process.env, HF_HUB_CACHE: opt('hub'), HF_HUB_OFFLINE: '1' }; delete env.LLAMA_API_KEY;
    engine = spawn(opt('llama'), args, { env, stdio: ['ignore', log, log], windowsHide: true, detached: !WIN }); engine.on('exit', x => end(`the engine ended (${x})`, 6));
    for (let i = 0; ; i++) { await sleep(500); try { if ((await fetch(base + '/v1/models')).ok) break; } catch { if (i > 120) throw new Error('the engine did not answer'); } }
  }
  const log = fs.openSync(path.join(OUT, 'core.log'), 'a'), env = { ...process.env, OAK_TOKEN: KEY, OAK_DATA: DATA, OAK_ROOT: ROOT, OAK_PORT: String(CORE), OAK_DOCS: DOCS, OAK_IDLE_MS: '99999999', OAK_ENGINE_URL: base, OAK_ARC_PORT: '9945', USERPROFILE: HOME, HOME };
  core = spawn(process.execPath, [path.join(REPO, 'app', 'core', 'core.js')], { env, cwd: HOME, stdio: ['ignore', log, log], windowsHide: true, detached: !WIN });
  for (let i = 0; ; i++) { await sleep(1000); const m = (await api('GET', '/api/models').catch(() => ({}))).model; if (m === MODEL) break; if (i > 60) throw new Error(`the test copy would answer with ${m}`); }
}

// ---------- the tries ----------
async function ask(messages, max) {                      // through "Let other programs use Oakbloom's model": ArcAngel answers there too
  const at = Date.now(); let first = 0, text = '', thinking = '', t = {}, use = {};
  const r = await fetch(`http://127.0.0.1:${CORE}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${SHARE}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, stream: true, stream_options: { include_usage: true }, max_tokens: max, chat_template_kwargs: { enable_thinking: false }, ...(/glimmer/i.test(MODEL) ? { reasoning_effort: 'low' } : ARC ? { reasoning_effort: 'none' } : {}) }) });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 400)}`);
  let buf = ''; const dec = new TextDecoder();
  for await (const d of r.body) { buf += dec.decode(d, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l.startsWith('data: ') || l === 'data: [DONE]') continue; const j = JSON.parse(l.slice(6)); if (j.error) throw new Error(JSON.stringify(j.error)); if (j.timings) t = j.timings; if (j.usage) use = j.usage; const q = ((j.choices || [])[0] || {}).delta || {}; if ((q.content || q.reasoning_content) && !first) first = Date.now(); text += q.content || ''; thinking += q.reasoning_content || ''; } }
  return { seconds: +((Date.now() - at) / 1000).toFixed(1), firstAfter: first ? +((first - at) / 1000).toFixed(1) : null, prompt: use.prompt_tokens, read: t.prompt_n, readSpeed: Math.round(t.prompt_per_second || 0), cached: t.cache_n, wrote: t.predicted_n, writeSpeed: +(t.predicted_per_second || 0).toFixed(1), text, thinking };
}
const WORDS = 'river stone lamp window garden engine paper winter bridge copper salt market ladder forest signal bottle harbour needle carpet thunder violin orchard pepper saddle mirror anchor candle basket wagon feather'.split(' ');
const CODES = [['Amsterdam', 4821], ['Bergen', 1937], ['Cadiz', 7302], ['Dublin', 5568], ['Essen', 9014]];
function longText(lines) { let s = 77; const o = []; for (let i = 0; i < lines; i++) { s = (s * 1103515245 + 12345) % 2147483648; o.push(`On day ${i + 1} the ${WORDS[s % 30]} stood by the ${WORDS[(s >> 5) % 30]} and ${100 + s % 900} people saw the ${WORDS[(s >> 10) % 30]}.`); } CODES.forEach(([c, n], k) => { o[Math.floor(lines * (0.03 + k * 0.235))] += ` The code of the ${c} office is ${n}.`; }); return o.join('\n'); }
async function read(size) {
  const one = await ask([{ role: 'user', content: longText(300) + '\nReply with just the word: ready' }], 300), per = one.prompt / 300, lines = Math.floor(size * FILL / per);
  const messages = [{ role: 'user', content: `${longText(lines)}\n\nIn the text above, five offices have a code. List each office with its code, then write about 300 words on what the notes are like.` }];
  say(`reading ${lines} lines, about ${Math.round(lines * per)} tokens`);
  const a = await ask(messages, 3000), right = CODES.filter(([c, n]) => new RegExp(`${c}[^\\n]{0,60}?${String(n).replace(/^(\d)/, '$1[, ]?')}`, 'i').test(a.text)).length; say(`read ${a.read} tokens at ${a.readSpeed} tok/s (first word after ${a.firstAfter} s), wrote ${a.wrote} at ${a.writeSpeed} tok/s, ${right} of 5 codes right`);
  const b = await ask([...messages, { role: 'assistant', content: a.text }, { role: 'user', content: 'Which office has the code 7302? Only its name.' }], 500); say(`next question: ${b.firstAfter} s to the first word, read ${b.read} anew, ${/cadiz/i.test(b.text) ? 'right' : 'WRONG'}`);
  return { first: { ...a, thinking: a.thinking.length }, codes: right, next: { ...b, thinking: b.thinking.length, right: /cadiz/i.test(b.text) } };
}
async function* events(r) { let b = ''; const d = new TextDecoder(); for await (const x of r.body) { b += d.decode(x, { stream: true }); let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (l.startsWith('data: ')) yield JSON.parse(l.slice(6)); } } }
async function job() {
  const chat = (await api('POST', '/api/chats', {})).id, out = [];
  for (const q of [`Use Workshop. Read the details of parts 1 to ${shop.PARTS}, one part at a time. When you have read them all, only say that you are done.`, 'What is the diameter of the main bore of every part? Give me a table with the part number and the diameter.']) {
    const at = Date.now(), statuses = []; let bad = ''; const late = setTimeout(() => api('POST', `/api/chats/${chat}/stop`, {}).catch(() => {}), 25 * 60000);
    for await (const e of events(await api('POST', `/api/chats/${chat}/messages`, { content: q, files: [], images: [], webSearch: false, research: false, computer: false, talk: false }, true))) { if (e.type === 'approve') await api('POST', `/api/chats/${chat}/approve`, { call: e.id, choice: 'once' }); else if (e.type === 'status' && e.text) statuses.push(e.text); else if (e.type === 'error' || e.type === 'stopped') bad = `${e.type}: ${e.message || ''}`; }
    clearTimeout(late); const all = (await api('GET', `/api/chats/${chat}`)).messages, last = all.map(m => m.role).lastIndexOf('user'), now = all.slice(last + 1);
    out.push({ seconds: +((Date.now() - at) / 1000).toFixed(1), steps: now.filter(m => m.role === 'tool').map(m => `${m.data.name} ${JSON.stringify(m.data.args || {})}`), answer: now.filter(m => m.role === 'assistant').map(m => m.content).filter(Boolean).join('\n'), statuses: [...new Set(statuses)], bad, by: [...new Set(now.map(m => (m.data || {}).model).filter(Boolean))] });
    if (bad) break;
  }
  const t = (out[1] || {}).answer || ''; let right = 0; for (let n = 1; n <= shop.PARTS; n++) if (new RegExp(`^\\W*(part\\s*)?${n}\\b[^\\n\\d]*${String(+shop.bore(n)).replace('.', '[.,]')}0*\\b`, 'im').test(t)) right++;
  say(`job: read in ${out[0].seconds} s with ${out[0].steps.length} steps; answered in ${(out[1] || {}).seconds} s with ${((out[1] || {}).steps || []).length} more steps, ${right} of ${shop.PARTS} right ${out.map(o => o.bad).filter(Boolean).join(' ')}`);
  return { right, of: shop.PARTS, asks: out };
}
(async () => {
  await start(); watch(); const before = free(); result.freeBefore = GB(before);
  for (const size of opt('sizes', '65536,131072').split(',').map(Number)) {
    const r = result.sizes[size] = {}; fresh(); const choice = (await api('GET', '/api/setup')); const mine = [choice.model, ...choice.alts].flatMap(m => [m, m.uncensored]).find(m => m && m.id === MODEL); say(`Setup offers: ${JSON.stringify(mine && mine.context)}`);
    await api('POST', '/api/setup/context', { id: MODEL, size }); await sleep(1500);
    const a = await ask([{ role: 'user', content: 'Reply with just the word: ready' }], 300); r.loadSeconds = a.seconds; await sleep(4000); r.card = NV ? smi().used : xe(); r.free = GB(free());
    r.says = (await (await fetch(`http://127.0.0.1:${CORE}/v1/models`, { headers: { Authorization: `Bearer ${SHARE}` } })).json()).data[0].context_length;
    if (ARC) try { r.arc = (await api('GET', '/api/setup/arcangel')).arcangel; r.cache = (fs.readFileSync(path.join(ROOT, 'logs', 'arcangel.log'), 'utf8').match(/hot-expert cache.*/g) || []).pop(); } catch { /* no log */ }
    say(`${size}: loaded in ${r.loadSeconds} s ("${a.text.trim().slice(0, 20)}"), the engine says ${r.says}, card ${r.card} MB, ${r.free} GB of memory free${ARC ? `, ArcAngel ${r.arc && r.arc.running ? 'runs' : `DOES NOT RUN: ${r.arc && r.arc.failed}`}, ${r.cache}` : ''}`); keep();
    for (const [n, f] of [['read', () => read(size)], ['job', job]]) if (stages.includes(n) && !ended) { try { r[n] = await f(); } catch (e) { r[n] = { error: e.message }; say(`${n} FAILED: ${e.message}`); } keep(); }
    try { r.counted = JSON.parse(fs.readFileSync(path.join(DATA, 'model-ctx.json'), 'utf8'))[MODEL]; say(`characters for each token, as the app counted them: ${r.counted.cpt}`); } catch { /* none yet */ }
    r.peak = { ...peak, leastFree: GB(peak.leastFree) }; if (ARC) r.arcAfter = (await api('GET', '/api/setup/arcangel').catch(() => ({}))).arcangel; say(`${size}: at most ${peak.card} MB of the card, at least ${GB(peak.leastFree)} GB of memory free${ARC ? `, ArcAngel failed: ${(r.arcAfter || {}).failed || 'no'}` : ''}`); keep();
  }
  await end('done');
})().catch(e => { say(`ERROR ${e.stack}`); end('an error', 1); });
