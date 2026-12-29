// The engine for a test round on a computer with Oakbloom installed: the installed engine programs and models, started a second
// time for the round, with settings and logs of their own. Oakbloom itself may be open, but with no model
// loaded: two on one card can crash it, so this ends at once when another one comes. The jobs reach it on one port, as they would llama.cpp.
//   node engine.js FOLDER [--arcangel]        FOLDER: for settings and logs. Ends with Ctrl+C, or when the file FOLDER/stop is there.
'use strict';
const fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), { spawn, execFileSync } = require('node:child_process');
const FOLDER = path.resolve(process.argv[2] || 'engine-files'), ARC = process.argv.includes('--arcangel'), PORT = 9940, INNER = 9941;
process.env.OAK_ARC_PORT = '9945';
const HERE = process.env.OAK_ROOT || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'oakbloom');
const setup = require('../../app/core/lib/setup'), modelhome = require('../../app/core/lib/modelhome');
const say = t => console.log(`${new Date().toISOString().slice(11, 19)} ${t}`);
const mine = [];
// Models that others have loaded: llama.cpp's model processes, ArcAngel, pictures. An engine that is on without a model takes no room.
const MODEL = /\bllama(\.exe)? serve(-child)?\b(?!.*--models-preset)|arcangel\/serve\.py|sd-server/;   // the one with --models-preset only starts the others
function loaded() {
  const all = execFileSync('ps', ['-eo', 'pid,ppid,args'], { encoding: 'utf8' }).split('\n').map(l => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map(m => ({ pid: +m[1], ppid: +m[2], args: m[3] }));
  return all.filter(p => MODEL.test(p.args) && !mine.includes(p.ppid) && !p.args.includes(FOLDER) && !/^\S*\b((ba)?sh|p?grep|pkill) /.test(p.args)).map(p => p.args.slice(0, 160));
}
(async () => {
  const theirs = loaded();
  if (theirs.length) { say(`A model is loaded already, so nothing was started:\n${theirs.join('\n')}`); process.exit(3); }
  fs.mkdirSync(path.join(FOLDER, 'logs'), { recursive: true }); fs.rmSync(path.join(FOLDER, 'stop'), { force: true });
  const settings = JSON.parse(fs.readFileSync(path.join(HERE, 'data', 'settings.json'), 'utf8')), model = process.env.OAK_MODEL || setup.MODEL.id;      // what run.py asks for, not what the owner has chosen
  const places = modelhome.places(settings.modelsFolder || '', { root: HERE, dataDir: path.join(HERE, 'data') });
  fs.copyFileSync(path.join(HERE, 'data', 'models.ini'), path.join(FOLDER, 'models.ini'));
  setup.ensureGlobal({ offline: 1 }, path.join(FOLDER, 'models.ini'));   // never a download
  const log = fs.openSync(path.join(FOLDER, 'logs', 'engine.log'), 'a'), exe = process.env.OAK_LLAMA_BIN || path.join(os.homedir(), '.local', 'bin', 'llama');
  const llama = spawn(exe, ['serve', '--host', '127.0.0.1', '--port', String(INNER), '--jinja', '--sleep-idle-seconds', '300', '--models-max', '1', '--models-memory-margin', '1024', '--models-preset', path.join(FOLDER, 'models.ini')],
    { env: { ...process.env, HF_HUB_CACHE: places.chat }, stdio: ['ignore', log, log] });
  mine.push(llama.pid); const base = `http://127.0.0.1:${INNER}`;
  // Who answered: ArcAngel hands what it cannot do to llama.cpp, and a round must say so. GET /who, and run.py puts it in the report.
  const who = { engine: ARC ? 'ArcAngel' : 'llama.cpp', chats: 0, llama: 0, last: '' }, real = globalThis.fetch;
  globalThis.fetch = (u, o) => { if (String(u).startsWith(base) && /chat\/completions/.test(u)) who.llama++; return real(u, o); };
  let arc = null;
  if (ARC) {
    // A copy of the installed build: ArcAngel's notes and cache are written there, not in Oakbloom's own folder.
    const to = path.join(FOLDER, 'arcangel'); if (!fs.existsSync(to)) execFileSync('cp', ['-a', '--reflink=auto', path.join(HERE, 'arcangel'), to]);
    // How much of the card ArcAngel leaves free (its own choice: 320 MB). Written into this copy's settings only; given in the environment, arcangel.js would drop it.
    for (const v of fs.readdirSync(to)) { const f = path.join(to, v, 'oakbloom.json'); if (!fs.existsSync(f)) continue; const o = JSON.parse(fs.readFileSync(f, 'utf8')), run = o.run || require('../../app/core/lib/arcangel').RUN, env = { ...run.env }; delete env.Q4_MARGIN_MB; if (process.env.OAK_MARGIN) env.Q4_MARGIN_MB = process.env.OAK_MARGIN; fs.writeFileSync(f, JSON.stringify({ ...o, run: { ...run, env } })); }
    const hw = await setup.hardware(), first = (dir, re) => { for (const e of fs.readdirSync(dir, { recursive: true })) if (re.test(e)) return path.join(dir, e); return ''; };
    const [repo, quant] = model.split(':'), snap = path.join(places.chat, `models--${repo.replace('/', '--')}`, 'snapshots');
    const files = id => (id !== model ? null : { model: first(snap, new RegExp(`${quant.replace(/^UD-/, '')}[^/]*-00001-of-\\d+\\.gguf$|${quant.replace(/^UD-/, '')}\\.gguf$`, 'i')), mmproj: first(snap, /mmproj.*bf16.*\.gguf$/i) || first(snap, /mmproj.*\.gguf$/i) });
    const other = process.env.OAK_GGUF, plainFiles = files(model);
    if (other && !(fs.existsSync(other) && fs.existsSync(other.replace('-00001-of-', '-00002-of-')))) { say(`not there: ${other} and its second part`); process.exit(4); }
    const use = id => (id !== model ? null : { ...plainFiles, ...(other ? { model: other } : {}) });
    say(`model files: ${JSON.stringify(use(model))}`);
    arc = require('../../app/core/lib/arcangel').make({ root: FOLDER, logDir: path.join(FOLDER, 'logs'), base, files: use, on: () => true, hw: () => hw, log: t => { who.last = t; say(t); } });
    arc.install(); arc.onFail((why, how) => say(`ArcAngel: ${why} (${how || 'failed'})`));
  }
  let busy = 0, asked = 0;                              // answers being written now; when the end was asked for
  const server = http.createServer(async (q, r) => {
    if (asked) { r.writeHead(503); r.end('the round is ending'); return; }
    const ctl = new AbortController(); r.on('close', () => { if (!r.writableFinished) ctl.abort(); });
    if (q.url === '/who') { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(who)); return; }
    if (/chat\/completions/.test(q.url)) { who.chats++; busy++; r.on('close', () => busy--); }
    try {
      let body = Buffer.alloc(0); for await (const d of q) body = Buffer.concat([body, d]);
      const a = await fetch(base + q.url, { method: q.method, headers: { 'Content-Type': 'application/json', ...(q.headers['x-oak-strict'] ? { 'X-Oak-Strict': '1' } : {}) }, body: /GET|HEAD/.test(q.method) ? undefined : body.toString('utf8'), signal: ctl.signal });
      r.writeHead(a.status, { 'Content-Type': a.headers.get('content-type') || 'application/json' });
      const n = { at: new Date().toISOString(), think: 0, text: 0, tool: 0, end: '', timings: null }, dec = new TextDecoder(), chat = /chat\/completions/.test(q.url), t0 = Date.now(); let buf = '';
      const count = j => { const w = (j.choices || [])[0]; if (w) { const m = w.delta || w.message || {}; n.think += (m.reasoning_content || '').length; n.text += (m.content || '').length; for (const c of m.tool_calls || []) n.tool += ((c.function || {}).arguments || '').length; if (w.finish_reason) n.end = w.finish_reason; } if (j.timings) n.timings = j.timings; };
      if (a.body) for await (const d of a.body) { r.write(d); if (chat) { buf += dec.decode(d, { stream: true }); for (let i; (i = buf.indexOf('\n')) >= 0;) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (/^data: *\{/.test(l)) try { count(JSON.parse(l.slice(5))); } catch { /* not whole */ } } } }
      if (chat) { if (buf.trim().startsWith('{')) try { count(JSON.parse(buf)); } catch { /* no JSON */ } n.secs = (Date.now() - t0) / 1000; fs.appendFileSync(path.join(FOLDER, 'calls.jsonl'), JSON.stringify(n) + '\n'); }
      r.end();
    } catch (e) { if (!r.headersSent) r.writeHead(502, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ error: { message: `the engine did not answer: ${e.message}` } })); }
  }).listen(PORT, '127.0.0.1');
  let ending = false;
  const end = async why => { if (ending) return; ending = true; say(`ending: ${why}`); server.close(); if (arc) { await arc.quit().catch(() => {}); await arc.stop('the round is over').catch(e => say(e.message)); } llama.kill(); setTimeout(() => { say('the card is free'); process.exit(0); }, 3000); };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => end(s));
  llama.on('exit', c => end(`llama.cpp ended (${c})`));
  // The answer being written is finished first (3 minutes at most): ended in the middle of one, the card's driver wrote errors in its log.
  setInterval(() => { if (!asked && fs.existsSync(path.join(FOLDER, 'stop'))) { asked = Date.now(); if (busy) say('asked to end: after this answer'); } if (asked && (!busy || Date.now() - asked > 180000)) end('asked to'); }, 1000);
  // Oakbloom opened by its owner in the meantime and asked something: they go first, this gives the card back.
  setInterval(() => { const o = loaded(); if (o.length) end(`another model is being loaded: ${o[0]}`); }, 2000);
  say(`ready on ${PORT}: ${model}${ARC ? ', with ArcAngel' : ''}`);
})().catch(e => { say(e.stack); process.exit(1); });
