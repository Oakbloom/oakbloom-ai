// Two models, the same questions, on a Windows or Linux computer with Oakbloom installed: speed, memory, everyday jobs, CAD and how long they think.
// The installed engine program and the model files that are there are used a second time, with settings, chats and files of their own in OUT.
// Oakbloom itself is never touched, but it must have no model loaded: two on one card can crash the driver. Ends by itself when another
// model comes, when the computer's free memory falls under --keep GB, or when the file OUT/stop is there.
//   node compare.js --out OUT --model ID --ini models.ini --hub HUGGINGFACE_HUB --llama llama.exe [--threads 8] [--stages speed,think,jobs,cad] [--only snake] [--rounds 1] [--tools DIR] [--effort low] [--name glimmer-low]
// --ini is copied, never written to. --engine URL: an engine that runs already (to try the script).
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn, execFileSync } = require('node:child_process');
const REPO = path.resolve(__dirname, '../..'), WIN = process.platform === 'win32';
const opt = (n, d = '') => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const OUT = path.resolve(opt('out')), MODEL = opt('model'), NAME = opt('name') || (/glimmer/i.test(MODEL) ? 'glimmer' : /qwen/i.test(MODEL) ? 'qwen' : 'model'), DIR = path.join(OUT, NAME);
const PORT = 9940, CORE = 3190, KEY = 'e'.repeat(64), KEEP = Number(opt('keep', '5')) * 1024 ** 3, ROUNDS = Number(opt('rounds', '1')), ONLY = opt('only').split(',').filter(Boolean);
const ALT = !!require('../../app/core/lib/setup').altOf(MODEL);      // every model but Qwen 4 is chosen with the key alt
const stages = opt('stages', 'speed,think,jobs,cad').split(',');
let base = opt('engine') || `http://127.0.0.1:${PORT}`, engine = null, core = null, ended = false, wrong = '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(DIR, { recursive: true }); fs.rmSync(path.join(OUT, 'stop'), { force: true });
const say = t => { const l = `${new Date().toISOString().slice(11, 19)} ${t}`; console.log(l); fs.appendFileSync(path.join(DIR, 'run.log'), l + '\n'); };
const put = (f, v) => fs.writeFileSync(path.join(DIR, f), typeof v === 'string' ? v : JSON.stringify(v, null, 1));

function killTree(c) { if (!c || c.exitCode !== null) return; try { if (WIN) execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }
function end(why, code = 0) { if (ended) return; ended = true; say(`ending: ${why}`); killTree(core); killTree(engine); setTimeout(() => { say('the card is free'); process.exit(code); }, 2500); }
process.on('SIGINT', () => end('Ctrl+C', 1)); process.on('SIGTERM', () => end('asked to', 1));

// ---------- what the card and the memory hold ----------
const smi = () => { try { const [used, total, watt, temp, util, clock] = execFileSync('nvidia-smi', ['--query-gpu=memory.used,memory.total,power.draw,temperature.gpu,utilization.gpu,clocks.sm', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true, timeout: 8000 }).trim().split('\n')[0].split(',').map(Number); return { used, total, watt, temp, util, clock }; } catch { return null; } };
// Programs named llama that hold much memory and are not ours: another model is loaded.
function strangers() {
  if (opt('engine')) return [];
  try {
    const all = WIN ? JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(llama|sd-server)' } | Select-Object ProcessId,ParentProcessId,WorkingSetSize,Name)"], { encoding: 'utf8', windowsHide: true, timeout: 30000 }) || '[]').map(p => ({ pid: p.ProcessId, ppid: p.ParentProcessId, ws: Number(p.WorkingSetSize), name: p.Name }))
      : execFileSync('ps', ['-eo', 'pid,ppid,rss,comm'], { encoding: 'utf8' }).split('\n').map(l => l.trim().split(/\s+/)).filter(x => /^(llama|sd-server)/.test(x[3] || '')).map(x => ({ pid: +x[0], ppid: +x[1], ws: x[2] * 1024, name: x[3] }));
    const own = engine ? engine.pid : -1; return all.filter(p => p.pid !== own && p.ppid !== own && p.ws > 1.5e9);
  } catch (e) { say(`could not look at the programs: ${e.message}`); return []; }
}
const peak = { card: 0, least: os.freemem(), watt: 0, temp: 0 }; let marks = [];
const measure = () => { const g = smi() || {}, f = os.freemem(); peak.card = Math.max(peak.card, g.used || 0); peak.watt = Math.max(peak.watt, g.watt || 0); peak.temp = Math.max(peak.temp, g.temp || 0); peak.least = Math.min(peak.least, f); return { ...g, freeMB: Math.round(f / 1048576) }; };
function watch() {
  setInterval(() => { if (fs.existsSync(path.join(OUT, 'stop'))) end('asked to'); const m = measure(); marks.push(m); if (os.freemem() < KEEP) end(`only ${(os.freemem() / 1024 ** 3).toFixed(1)} GB of memory free`, 5); }, 1000).unref();
  setInterval(() => { const s = strangers(); if (s.length) end(`another model is being loaded: ${s.map(x => x.name).join(', ')}`, 4); }, 15000).unref();
}

// ---------- the engine ----------
async function startEngine() {
  if (opt('engine')) return;
  const s = strangers(); if (s.length) { say(`a model is loaded already (${s.map(x => `${x.name} ${Math.round(x.ws / 1e9)} GB`).join(', ')}); nothing was started`); process.exit(3); }
  const ini = path.join(DIR, 'models.ini'); fs.copyFileSync(opt('ini'), ini);
  const log = fs.openSync(path.join(DIR, 'engine.log'), 'a'), args = ['serve', '--host', '127.0.0.1', '--port', String(PORT), '--jinja', '--sleep-idle-seconds', '1800', '--models-max', '1', '--models-memory-margin', '1024', '--models-preset', ini, ...(opt('threads') ? ['--threads', opt('threads')] : [])];
  const env = { ...process.env, HF_HUB_CACHE: opt('hub'), HF_HUB_OFFLINE: '1' }; delete env.LLAMA_API_KEY;
  say(`engine: ${args.join(' ')}`);
  engine = spawn(opt('llama'), args, { env, stdio: ['ignore', log, log], windowsHide: true, detached: !WIN });
  engine.on('exit', c => end(`the engine ended (${c})`, 6));
  for (let i = 0; i < 120; i++) { await sleep(500); try { if ((await fetch(base + '/v1/models')).ok) return; } catch { /* not yet */ } }
  throw new Error('the engine did not answer');
}
// One question straight to the engine. Everything is counted: thinking, words, and the engine's own times.
async function ask(messages, extra = {}) {
  const began = Date.now(); let first = 0, text = '', thinking = '', timings = null, finish = '';
  const r = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: MODEL, messages, stream: true, stream_options: { include_usage: true }, timings_per_token: false, ...extra }) });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 400)}`);
  let buf = ''; const dec = new TextDecoder();
  for await (const d of r.body) {
    buf += dec.decode(d, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l.startsWith('data: ') || l === 'data: [DONE]') continue;
      const j = JSON.parse(l.slice(6)); if (j.error) throw new Error(JSON.stringify(j.error)); if (j.timings) timings = j.timings; const c = (j.choices || [])[0]; if (!c) continue;
      const q = c.delta || {}; if ((q.content || q.reasoning_content) && !first) first = Date.now(); text += q.content || ''; thinking += q.reasoning_content || ''; if (c.finish_reason) finish = c.finish_reason;
    }
  }
  const t = timings || {};
  return { seconds: (Date.now() - began) / 1000, firstAfter: first ? (first - began) / 1000 : null, finish, text, thinking, wrote: t.predicted_n, writeSpeed: t.predicted_per_second && +t.predicted_per_second.toFixed(1), read: t.prompt_n, readSpeed: t.prompt_per_second && +t.prompt_per_second.toFixed(0), cached: t.cache_n, guessed: t.draft_n, guessedRight: t.draft_n_accepted };
}
// How much of a text says again what it said before: the share of its 80-character pieces (by word) that came earlier.
function repeats(t) { const w = t.toLowerCase().split(/\s+/), seen = new Set(); let n = 0, again = 0; for (let i = 0; i + 12 <= w.length; i += 1) { const k = w.slice(i, i + 12).join(' '); n++; if (seen.has(k)) again++; else seen.add(k); } return n ? +(again / n).toFixed(2) : 0; }
const user = content => [{ role: 'user', content }], short = r => ({ ...r, text: r.text.length, thinking: r.thinking.length });

// ---------- speed and memory ----------
const WRITE = { english: 'Write a detailed article of about 900 words on how bridges are built, from the first survey to the opening day. Plain text.', swedish: 'Skriv en utförlig artikel på ungefär 700 ord om hur man sköter en cykel under ett helt år. Vanlig text.', code: 'Write a complete Python program: a command line tool that reads a CSV file of expenses (date, category, amount), sums them per month and category, and prints a table. Include error handling and docstrings. Only the code.' };
const WORDS = 'river stone lamp window garden engine paper winter bridge copper salt market ladder forest signal bottle harbour needle carpet thunder violin orchard pepper saddle mirror anchor candle basket wagon feather'.split(' ');
function longText(n, seed) { let s = seed, o = `Notes ${seed}.\n`; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) % 2147483648; o += `On day ${i + 1} the ${WORDS[s % 30]} stood by the ${WORDS[(s >> 5) % 30]} and ${100 + s % 900} people saw the ${WORDS[(s >> 10) % 30]}.\n`; } return o; }
async function speed() {
  const o = { before: measure() }, at = Date.now(), warm = await ask(user('Reply with just the word: ready'), { max_tokens: 400 }); o.load = (Date.now() - at) / 1000; o.warm = short(warm); await sleep(3000); o.loaded = measure(); say(`loaded in ${o.load.toFixed(0)} s, card ${o.loaded.used} MB, free memory ${o.loaded.freeMB} MB`);
  o.props = await fetch(`${base}/props?model=${encodeURIComponent(MODEL)}`).then(r => r.json()).then(p => ({ ctx: (p.default_generation_settings || {}).n_ctx, caps: p.chat_template_caps, params: (p.default_generation_settings || {}).params })).catch(e => ({ error: e.message }));
  o.write = {}; for (const [k, q] of Object.entries(WRITE)) { o.write[k] = []; for (let i = 0; i < 2; i++) { marks = []; const r = await ask(user(q), { max_tokens: 8000 }); const load = marks.map(m => m.watt).filter(Boolean); o.write[k].push({ ...short(r), watt: load.length ? Math.round(load.reduce((a, b) => a + b, 0) / load.length) : null }); put(`speed-${k}-${i + 1}.txt`, `${r.thinking}\n\n=== ANSWER ===\n${r.text}`); say(`${k} ${i + 1}: ${r.wrote} tokens at ${r.writeSpeed} tok/s, first word after ${r.firstAfter} s, ${r.thinking.length} characters of thinking, ${r.finish}`); } }
  o.read = []; for (const [n, seed] of [[150, 11], [1200, 12], [1200, 13]]) { const t = longText(n, seed), day = Math.round(n * .7), want = /(\d+) people/.exec(t.split('\n')[day])[1], r = await ask(user(`${t}\nHow many people saw it on day ${day}? Only the number.`), { max_tokens: 6000 }); o.read.push({ ...short(r), days: n, right: r.text.replace(/\D/g, '') === want }); say(`read ${r.read} tokens at ${r.readSpeed} tok/s, found it: ${o.read.at(-1).right}`); }
  o.after = measure(); o.peak = { ...peak, least: Math.round(peak.least / 1048576) }; put('speed.json', o);
}

// ---------- thinking: how long, and does it go round in circles ----------
const PUZZLES = {
  easy: ['hi, who are you?', null], sum: ['What is 17.5% of 2,480 plus 12% of 915?', /543[.,]8/], days: ['A meeting is every third Thursday. The last one was on Thursday 7 January 2027. Which dates in March 2027 have a meeting?', /11.*|March 11/],
  plan: ['Plan a simple week of dinners for four, where nothing is eaten twice, one is allergic to nuts, and Monday and Wednesday must take under 20 minutes. Add a shopping list.', null],
  laptop: ['Is a laptop with a 24 GB graphics card and 64 GB of memory good for running local AI models? What can I run on it, and what are the limits?', null],
  order: ['Five friends sit in a row. Ann is not at an end. Bo sits directly left of Cia. Dan is at the far right. Eva is not next to Ann. Who sits where, from left to right? Say if there is more than one answer.', null],
  box: ['A box is 10 x 10 x 50 mm. Two holes of 3 mm diameter go through its middle, one along x and one along y, and cross each other. What is the volume that is left, in mm3?', /4876/] };
async function think() {
  const caps = (await fetch(`${base}/props?model=${encodeURIComponent(MODEL)}`).then(r => r.json()).catch(() => ({}))).chat_template_caps || {}, levels = (caps.reasoning_effort_levels || []).map(String).filter(x => !/^(none|off)$/.test(x));
  const o = { levels, runs: [] }, tries = [['default', {}], ...(levels.length ? [[levels[0], { reasoning_effort: levels[0] }]] : []), ...(levels.length > 2 ? [[levels[Math.floor((levels.length - 1) / 2)], { reasoning_effort: levels[Math.floor((levels.length - 1) / 2)] }]] : [])];
  say(`thinking levels: ${levels.join(', ') || 'none'}`);
  for (const [k, [q, right]] of Object.entries(PUZZLES)) for (const [l, x] of tries) {
    const r = await ask(user(q), { max_tokens: 20000, ...x }), e = { question: k, level: l, thinking: r.thinking.length, repeated: repeats(r.thinking), overOakbloomLimit: r.thinking.length > 12000, right: right ? right.test(r.text.replace(/(\d)[ ,](\d{3})/g, '$1$2')) : null, seconds: +r.seconds.toFixed(1), wrote: r.wrote, speed: r.writeSpeed, guessed: r.guessed, guessedRight: r.guessedRight, finish: r.finish };
    o.runs.push(e); put('think.json', o); put(`think-${k}-${l}.txt`, `${r.thinking}\n\n=== ANSWER ===\n${r.text}`); say(`think ${k} ${l}: ${e.thinking} characters, ${Math.round(e.repeated * 100)} % said before, ${e.seconds} s, right: ${e.right}, ${e.finish}`);
  }
}

// ---------- the real app, as the window uses it ----------
const ROOT = path.join(DIR, 'app'), DOCS = path.join(ROOT, 'docs'), HOME = path.join(ROOT, 'home');
async function api(method, p, body, raw) { const r = await fetch(`http://127.0.0.1:${CORE}${p}`, { method, headers: { 'X-Oak-Key': KEY, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${(await r.text()).slice(0, 300)}`); return raw ? r : r.json(); }
async function* events(r) { let b = ''; const d = new TextDecoder(); for await (const x of r.body) { b += d.decode(x, { stream: true }); let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (l.startsWith('data: ')) yield JSON.parse(l.slice(6)); } } }
async function startCore() {
  if (core) return;
  for (const d of [DOCS, HOME, path.join(ROOT, 'data'), path.join(ROOT, 'logs')]) fs.mkdirSync(d, { recursive: true });
  const s = path.join(ROOT, 'data', 'settings.json'); if (!fs.existsSync(s)) fs.writeFileSync(s, JSON.stringify({ welcomed: true, ...(ALT ? { alt: MODEL } : { model: MODEL }), webSearch: true, workspaceKind: 'light' }));
  if (opt('tools') && !fs.existsSync(path.join(ROOT, 'tools'))) fs.cpSync(opt('tools'), path.join(ROOT, 'tools'), { recursive: true });
  const env = { ...process.env, OAK_TOKEN: KEY, OAK_DATA: path.join(ROOT, 'data'), OAK_ROOT: ROOT, OAK_PORT: String(CORE), OAK_DOCS: DOCS, OAK_IDLE_MS: '99999999', OAK_ENGINE_URL: base, OAK_CAD_MEM_GB: '12', ...(opt('effort') ? { OAK_TEST_EFFORT: opt('effort') } : {}), USERPROFILE: HOME, HOME };
  const log = fs.openSync(path.join(DIR, 'core.log'), 'a'); core = spawn(process.execPath, [...(opt('effort') ? ['-r', path.join(__dirname, 'effort.js')] : []), path.join(REPO, 'app', 'core', 'core.js')], { env, cwd: HOME, stdio: ['ignore', log, log], windowsHide: true, detached: !WIN });
  for (let i = 0; i < 240; i++) { await sleep(1000); try { const l = (await api('GET', '/api/workspace')).light || {}; if (l.ready && !l.settingUp) { say('Oakbloom (the test copy) is ready'); return rightModel(); } } catch (e) { if (wrong) throw e; /* else: not yet */ } }
  say('the workspace is not ready; going on without it'); return rightModel();
}
// The Core works out its model itself, and answers with Qwen 4 without a word when it finds the chosen one missing. A round with the wrong model is worth nothing.
async function rightModel() {
  let now = ''; for (let i = 0; i < 90; i++) { now = (await api('GET', '/api/models').catch(() => ({}))).model; if (now === MODEL) return say(`the test copy answers with ${now}`); await sleep(1000); }
  wrong = `the test copy would answer with ${now}, not ${MODEL}`; throw new Error(wrong);
}
async function attach(names) {
  const o = { files: [], images: [] };
  for (const n of names) { const b = fs.readFileSync(path.join(DIR, 'files', n)), name = path.basename(n), data = b.toString('base64');
    if (/\.png$/.test(n)) o.images.push('data:image/png;base64,' + data); else if (/\.(pdf|docx|xlsx)$/.test(n)) o.files.push({ name, text: (await api('POST', '/api/extract', { name, data })).text }); else if (/\.stl$/.test(n)) { const r = await api('POST', '/api/cadfile', { name, data }); o.files.push({ name: r.name, text: r.text }); } else o.files.push({ name, text: b.toString() }); }
  return o;
}
const walk = d => { let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { /* none */ } return l.flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])); };
const num = s => s.replace(/(?<=\d)[ ,\u00a0\u202f](?=\d{3}(?!\d))/g, ''), count = (t, re) => (t.match(re) || []).length;
const sv = t => count(t, /\b(och|att|det|är|som|för|på|med|inte|en|av)\b/gi) > 1.5 * count(t, /\b(and|the|is|to|of|that|for|with|not|a|it)\b/gi);
const unzip = f => { const z = require('node:zlib'), b = fs.readFileSync(f); let o = '', end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')), p = b.readUInt32LE(end + 16); for (let n = b.readUInt16LE(end + 10); n--;) { const m = b.readUInt16LE(p + 10), c = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), name = b.toString('utf8', p + 46, p + 46 + nl), d = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28); if (/\.xml$/.test(name)) { const r = b.subarray(d, d + c); o += `\n${name} ` + (m ? z.inflateRawSync(r) : r).toString('utf8'); } p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32); } return o; };
const made = (c, re) => c.made.filter(f => re.test(f)), inFile = (c, re, ...want) => { const f = made(c, re); const t = f.map(x => (/\.(xlsx|docx|pptx)$/.test(x) ? unzip(x) : fs.readFileSync(x, 'utf8'))).join('\n'), n = num(t); return [[`a file like ${re}`, !!f.length], ...want.map(w => [`it has ${w}`, w.test(t) || w.test(n)])]; };
const has = (c, ...w) => w.map(x => [`the answer has ${x}`, x.test(num(c.answer))]);
const page = (c, ...w) => { const t = made(c, /\.html$/).map(f => fs.readFileSync(f, 'utf8')).join('\n') || (c.answer.match(/```html\n([\s\S]*?)```/g) || []).pop() || ''; return [['a whole page', /<\/html>/i.test(t)], ...w.map(x => [`it has ${x}`, x.test(t)])]; };
const BOX = 'make a box, 10x10x50mm with two holes that intersect in the middle from x and y, the holes should be 3mm in diameter. I want a STEP file.';
const JOBS = [
  ['sum', ['What is 17.5% of 2,480 plus 12% of 915?'], [], c => has(c, /543[.,]8/)],
  ['swedish', ['Vad är skillnaden mellan en blocknyckel och en skiftnyckel, och när använder man vilken?'], [], c => [['in Swedish', sv(c.answer)], ...has(c, /ställbar|justerbar|juster/i)]],
  ['sick-sv', ['Skriv ett kort mejl till min chef att jag är sjuk idag och hoppas vara tillbaka på torsdag.'], [], c => [['in Swedish', sv(c.answer)], ...has(c, /torsdag/i, /sjuk/i)]],
  ['shorter', ['Write a polite message to my landlord: the kitchen tap has been dripping for two weeks and I want it fixed this week.', 'shorter, and less formal'], [], c => [['shorter', c.answers.at(-1).length < c.answers[0].length], ...has(c, /tap|drip/i, /week/i)]],
  ['contract', ['How much notice do I have to give, and may I have a dog?'], ['contract.pdf'], c => has(c, /three|3/i, /10\s*kg/i)],
  ['compare', ['What is different between these two?'], ['contract.pdf', 'contract-new.pdf'], c => has(c, /8790/, /six|6 months/i, /pet|animal|dog/i)],
  ['sales', ['Add up the sales per month and make an Excel file with the result.'], ['sales.csv'], c => { const s = {}; for (const r of fs.readFileSync(path.join(DIR, 'files', 'sales.csv'), 'utf8').trim().split('\n').slice(1)) { const m = /^(\d{4}-\d\d)-\d\d,[^,]*,"?([^"]*)"?$/.exec(r); if (m && m[2]) s[m[1]] = (s[m[1]] || 0) + Number(m[2].replace(',', '.')); } return inFile(c, /\.xlsx$/, ...Object.values(s).map(v => new RegExp(String(+v.toFixed(2)).replace('.', '[.,]')))); }],
  ['budget', ['Make a monthly budget in Excel: income 32000, rent 11500, food 4800, car 2300, phone 399, and I want to save 10% of the income. Show what is left.'], [], c => [...inFile(c, /\.xlsx$/, /<v>9801<\/v>/, /<f/), ...has(c, /9801/)]],
  ['customers', ['Remove the duplicates, sort by last name and give me the file.'], ['customers.csv'], c => { const f = made(c, /\.(csv|xlsx)$/).at(-1); if (!f) return [['a file', false]]; const t = /xlsx$/.test(f) ? unzip(f) : fs.readFileSync(f, 'utf8'), n = (t.match(/Lena Berg|Anna Berg|Omar Said|Ivy Chen|Per Alm|Tess Moor|Nils Dahl|Jo Ek|Ruth Falk/gi) || []).map(x => x.toLowerCase()); return [['nine people, each once', n.length === 9 && new Set(n).size === 9]]; }],
  ['shapes', ['What do you see in this picture?'], ['shapes.png'], c => has(c, /circle/i, /blue/i, /triangle/i)],
  ['letter', ['Write a letter in Word to the bank Nordhaven asking them to close my savings account 5520-118 and move the money to my current account 5520-204. My name is Sam Holm.'], [], c => inFile(c, /\.docx$/, /5520-118/, /5520-204/, /Sam Holm/)],
  ['translate', ['Translate this to Swedish and give it to me as a Word file.'], ['contract.pdf'], c => inFile(c, /\.docx$/, /8[\s\u00a0.,]?450/, /16[\s\u00a0.,]?900/, /uppsäg/i, /hund/i)],
  ['recipe', ['This is for 4 people: 3 dl flour, 6 dl milk, 3 eggs, half a teaspoon of salt. I need it for 10.', 'and in american cups?'], [], c => [['7.5 and 15 dl', /7[.,]5/.test(c.answers[0]) && /15/.test(c.answers[0])], ...has(c, /3[.,]\d|3 ?(¼|1\/4|⅛|1\/8|⅕)/, /6[.,]\d|6 ?(¼|1\/4|⅓|1\/3|½|1\/2)/)]],
  ['order', ['Five friends sit in a row. Dan is at the far right. Bo sits directly left of Cia. Ann is not at an end, and Eva is at the far left. Ann sits next to Dan. Who sits where, from left to right?'], [], c => has(c, /Eva[\s\S]*Bo[\s\S]*Cia[\s\S]*Ann[\s\S]*Dan/)],
  ['snake', ['make a snake game I can play in the browser'], [], c => page(c, /ArrowUp|keydown/)],
  ['tables', ['Make a page where my kid can practise the times tables.'], [], c => page(c, /<input|<button/)],
  ['bigger', ['make a page with a countdown to midsummer eve 2027', 'make the background dark blue and the numbers bigger'], [], c => page(c, /2027-06-25|2027,\s*5,\s*25|June 25|25 June/)],
];
const CAD = [
  ['plate', ['Make a 3D part for me: a plate 60 x 40 x 5 mm with four 4 mm holes 6 mm from the edges. I want a STEP file.'], [], 11748.7, [5, 40, 60]],
  ['box', [BOX], [], 4876.6, [10, 10, 50]],
  ['box-change', ['Make a box 30 x 20 x 10 mm as a STEP file.', 'make the hight 15 and round the four upright edges with 2 mm'], [], 8948.5, [15, 20, 30]],
  ['cube', ['can you modle me a cube 20 mm with a 8mm hole thru it, need a step file'], [], 6994.7, [20, 20, 20]],
  ['flange', ['Make a round flange as a STEP file: 80 mm in diameter and 10 mm thick, a 30 mm hole in the middle, and six 6 mm holes evenly on a circle of 60 mm.'], [], Math.PI * 10 * (1600 - 225 - 54), [10, 80, 80]],
  ['angle', ['Make an L-bracket as a STEP file: foot 60 x 40 mm, upright wall 60 mm wide and 35 mm high in total, 6 mm thick everywhere, sharp corners, and two 6.5 mm holes through the foot, 12 mm from each short side and 25 mm from the back of the wall.'], [], 60 * 40 * 6 + 60 * 6 * 29 - 2 * Math.PI * 3.25 ** 2 * 6, [35, 40, 60]],
  ['scan', ['can you make this scan into a cad part, i want a step file'], ['Documents/Oakbloom/Parts/bracket.stl'], 23970, [35, 40, 60], 0.02, 0.5],
];
function python() { return walk(path.join(ROOT, 'tools')).find(f => /(Scripts[\\/]python\.exe|bin[\\/]python)$/.test(f) && /cadquery/i.test(f)); }
function step(c, volume, box, near = 0.002, off = 0.02) {
  const f = made(c, /\.(step|stp)$/i).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs).at(-1); if (!f) return [['a STEP file', false]];
  const py = python(); if (!py) return [['CadQuery is there to measure with', false]];
  let v; try { v = execFileSync(py, ['-c', 'import cadquery as q,sys;s=q.importers.importStep(sys.argv[1]);b=s.val().BoundingBox();print(s.solids().size(),s.val().isValid(),sum(x.Volume() for x in s.solids().vals()),*sorted([b.xlen,b.ylen,b.zlen]))', f], { encoding: 'utf8', windowsHide: true, timeout: 120000 }).trim().split(/\s+/); } catch (e) { return [[`the STEP file opens (${String(e.message).slice(-150)})`, false]]; }
  return [['one valid solid', v[0] === '1' && v[1] === 'True'], [`volume ${(+v[2]).toFixed(1)}, wanted ${volume.toFixed(1)}`, Math.abs(v[2] - volume) < near * volume], [`size ${v.slice(3).map(x => (+x).toFixed(2))}`, v.slice(3).every((x, i) => Math.abs(x - box[i]) < off)]];
}
async function one(name, asks, files, check, round) {
  const before = new Map(walk(DOCS).map(f => [f, fs.statSync(f).mtimeMs])), chat = (await api('POST', '/api/chats', {})).id, began = Date.now(), c = { answers: [], statuses: [], offers: [] }; let why = '';
  const logAt = fs.statSync(path.join(DIR, 'core.log')).size;
  for (let i = 0; i < asks.length; i++) {
    const r = await api('POST', `/api/chats/${chat}/messages`, { content: asks[i], webSearch: true, research: false, computer: false, talk: false, ...(i ? { files: [], images: [] } : await attach(files)) }, true), late = setTimeout(() => api('POST', `/api/chats/${chat}/stop`, {}).catch(() => {}), 15 * 60000);
    for await (const e of events(r)) { if (e.type === 'approve') await api('POST', `/api/chats/${chat}/approve`, { call: e.id, choice: 'once' }); else if (e.type === 'status' && e.text) c.statuses.push(e.text); else if (e.type === 'step' && (e.suggest || e.install)) c.offers.push(JSON.stringify(e.suggest || e.install).slice(0, 300)); else if (e.type === 'error' || e.type === 'stopped') why = `${e.type}: ${e.message || ''}`; }
    clearTimeout(late); c.messages = (await api('GET', `/api/chats/${chat}`)).messages; const last = c.messages.map(m => m.role).lastIndexOf('user'); c.answers.push(c.messages.slice(last + 1).filter(m => m.role === 'assistant').map(m => m.content || '').filter(Boolean).join('\n\n')); if (why) break;
  }
  c.answer = c.answers.at(-1) || ''; c.made = walk(DOCS).filter(f => before.get(f) !== fs.statSync(f).mtimeMs); const secs = (Date.now() - began) / 1000;
  let checks; try { checks = check(c); } catch (e) { checks = [[`the check itself failed: ${e.message}`, false]]; } if (!c.answer.trim()) checks.push(['an answer', false]); const by = [...new Set(c.messages.filter(m => m.role === 'assistant').map(m => (m.data || {}).model).filter(Boolean))]; if (!by.length || by.some(m => m !== MODEL)) { say(`WRONG MODEL in ${name}: ${by.join(', ') || 'not named'}`); checks.push([`answered by ${MODEL}, not by ${by.join(', ') || 'nobody named'}`, false]); }
  if (why) checks.push([`ended early: ${why}`, false]);
  const log = fs.readFileSync(path.join(DIR, 'core.log')).subarray(logAt).toString(), cut = count(log, /characters of thinking with nothing done/g), loops = count(log, /repeat|loop/gi), d = path.join(DIR, 'jobs', `${name}.${round}`); fs.mkdirSync(d, { recursive: true });
  for (const f of c.made) if (fs.statSync(f).size < 5e6) fs.copyFileSync(f, path.join(d, path.basename(f)));
  const speeds = [...log.matchAll(/\[speed\][^\n]*?wrote (\d+) tokens at ([\d.]+) tok\/s/g)].map(m => [+m[1], +m[2]]), res = { name, round, ok: checks.every(x => x[1]), secs: +secs.toFixed(1), wrote: speeds.reduce((a, b) => a + b[0], 0), steps: c.messages.filter(m => m.role === 'tool').length, thinkingCut: cut, loops, checks, statuses: [...new Set(c.statuses)], offers: c.offers, by, made: c.made.map(f => path.basename(f)), asks, answers: c.answers };
  fs.writeFileSync(path.join(d, 'chat.json'), JSON.stringify(c.messages, null, 1)); fs.writeFileSync(path.join(d, 'result.json'), JSON.stringify(res, null, 1)); say(`${res.ok ? 'pass' : 'FAIL'} ${name} ${round}: ${res.secs} s, ${res.steps} steps, ${res.wrote} tokens, thinking cut ${cut} ${checks.filter(x => !x[1]).map(x => x[0]).join('; ')}`); return res;
}
async function rounds(list, file) { const all = []; for (let r = 1; r <= ROUNDS; r++) for (const [n, asks, files, ...rest] of list) { if (ONLY.length && !ONLY.includes(n)) continue; if (ended) return; try { all.push(await one(n, asks, files, typeof rest[0] === 'function' ? rest[0] : c => step(c, ...rest), r)); } catch (e) { say(`ERROR ${n}: ${e.message}`); all.push({ name: n, round: r, ok: false, error: e.message }); } put(file, all); } say(`${file}: ${all.filter(x => x.ok).length} of ${all.length} pass their checks`); }
async function cad() {
  for (const id of ['cadquery', 'scan-to-cad']) { const have = (await api('GET', '/api/connectors')).connectors; if (id === 'cadquery' && have.some(x => x.name === 'CadQuery')) continue;
    try { for await (const e of events(await api('POST', '/api/tools/install', { id }, true))) if (e.type === 'error') say(`${id}: ${e.message}`); say(`${id} is added to the test copy`); } catch (e) { say(`${id}: ${e.message}`); } }
  await rounds(CAD, 'cad.json');
}

(async () => {
  say(`${MODEL} on ${os.hostname()}, ${stages.join(', ')}`); await startEngine(); watch();
  if (stages.some(s => s === 'jobs' || s === 'cad')) try { execFileSync(process.execPath, [path.join(REPO, 'test-setup/everyday/files.js'), path.join(DIR, 'files')], { stdio: 'pipe', windowsHide: true }); } catch (e) { if (!fs.existsSync(path.join(DIR, 'files', 'server.log'))) throw e; say('no git here: the test files are there without their history'); }
  if (stages.includes('speed')) await speed();
  if (stages.includes('think')) await think();
  if (stages.includes('jobs')) { await startCore(); await rounds(JOBS, 'jobs.json'); }
  if (stages.includes('cad')) { await startCore(); await cad(); }
  put('peak.json', { ...peak, least: Math.round(peak.least / 1048576) }); end('done');
})().catch(e => { say(`FAILED ${e.stack}`); end('a fault', 1); });
