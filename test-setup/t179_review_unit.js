// 2.180.1: faults found when all code was gone through: files that could be lost, letters lost in older text files, programs
// ended by mistake, and jobs that never ended after Stop.  node t179_review_unit.js
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), { spawn } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-t179-')), LINUX = process.platform === 'linux', at = (...p) => path.join(dir, ...p);
process.env.OAK_PODMAN = at('podman'); process.env.OAK_CONNECTOR_IDLE_MS = '300';
const lib = n => require(`../app/core/lib/${n}`), wait = ms => new Promise(r => setTimeout(r, ms));
const soon = (p, what, ms = 5000) => Promise.race([p, wait(ms).then(() => { throw new Error(`${what}: still waiting after ${ms} ms`); })]);
const quiet = f => { const log = console.log; console.log = () => {}; try { return f(); } finally { console.log = log; } };
const latin1 = t => Buffer.from(t, 'latin1');

function files() {
  const S = lib('safefile'), f = at('s.json');
  S.write(f, '{"a":1}'); a.deepEqual(S.readJson(f), { a: 1 }); a.deepEqual(fs.readdirSync(dir).filter(n => /^s\.json/.test(n)), ['s.json'], 'nothing left beside it');
  fs.writeFileSync(f, '{"folders":[{"na'); a.equal(quiet(() => S.readJson(f, 'none')), 'none'); a.equal(fs.readFileSync(f + '.broken', 'utf8'), '{"folders":[{"na', 'a copy of what could not be read');
  a.equal(S.readJson(at('no.json'), 7), 7); a.ok(!fs.existsSync(at('no.json.broken')));
  if (LINUX) { fs.writeFileSync(at('real.ini'), 'x'); fs.symlinkSync(at('real.ini'), at('link.ini')); S.write(at('link.ini'), 'y'); a.equal(fs.readFileSync(at('real.ini'), 'utf8'), 'y'); a.ok(fs.lstatSync(at('link.ini')).isSymbolicLink(), 'a link stays a link'); }
  const M = lib('memory'); M.configure(dir); fs.writeFileSync(at('memory.json'), '[{"text":"Has a do'); quiet(() => M.list()); a.ok(fs.existsSync(at('memory.json.broken')), 'facts that cannot be read are kept');
}

function letters() {
  const T = lib('textfile');
  for (const [buf, enc] of [[Buffer.from('Räksmörgås'), 'utf8'], [latin1('Räksmörgås'), 'windows-1252'], [Buffer.from('\ufeffRäksmörgås'), 'utf8bom'], [Buffer.from('\ufeffRäksmörgås', 'utf16le'), 'utf16le'], [Buffer.from('\ufeffRäksmörgås', 'utf16le').swap16(), 'utf16be']]) {
    const d = T.decode(buf); a.equal(d.text, 'Räksmörgås', enc); a.equal(d.encoding, enc); a.deepEqual(T.encode(d.text, enc), buf, `${enc} goes back as it was`);
  }
  a.equal(T.decode(Buffer.from('ab å').subarray(0, 4)).text, 'ab ', 'cut inside a letter: still UTF-8'); a.equal(T.encode('日', 'windows-1252').toString(), '日');
  const { decode } = lib('html2text'), { pageText } = lib('tools');
  a.equal(decode('20&deg;C &agrave; &frac12; &oslash; &aring; &constructor; &nope; &amp;lt;'), '20°C à ½ ø å &constructor; &nope; &lt;');
  a.equal(pageText('text/html; charset="iso-8859-1"', latin1('å')), 'å'); a.equal(pageText('text/html', latin1('<html><head><meta charset=iso-8859-1><title>å')).slice(-1), 'å');
  a.equal(pageText('text/html', latin1('<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">å')).slice(-1), 'å');
  a.equal(pageText('text/html', latin1('smörgås')), 'smörgås'); a.equal(pageText('text/html', Buffer.from('smörgås')), 'smörgås');
}

async function sheets() {
  const O = lib('office'), D = lib('docs');
  const text = async rows => (await D.fullText('a.xlsx', O.makeXlsx([{ name: 'S', rows }])));
  let t = await text([['Day', 'At', 'Code', 'Sum'], ['2026-12-31', '2026-12-31 14:30', '12E4', 46387]]);
  a.match(t, /\n2026-12-31,2026-12-31 14:30,12E4,46387\n/, t); a.doesNotMatch(t, /day numbers/);
  t = await text([['x'], ['2026-02-31'], ['1850-05-01']]); a.match(t, /\n2026-02-31\n1850-05-01\n/, 'no such day, and before Excel\'s calendar: text');
  await a.rejects(D.fullText('b.docx', Buffer.from('PK')), /not a valid Office file/);
}

async function folders() {
  if (!LINUX) return;
  fs.mkdirSync(at('Notes')); fs.mkdirSync(at('notes-other')); fs.mkdirSync(at('NOTES')); fs.writeFileSync(at('NOTES', 'secret.txt'), 'no'); fs.writeFileSync(at('Notes', 'old.txt'), latin1('Blåbär'));
  fs.symlinkSync(at('NOTES'), at('Notes', 'out'));
  const F = lib('folders').make(() => [{ name: 'Notes', path: at('Notes') }]);
  a.match((await F.execute('read_local_file', { path: 'Notes/old.txt' })).text, /Blåbär/);
  const r = await F.execute('read_local_file', { path: 'Notes/out/secret.txt' }).catch(e => ({ ok: false, text: e.message })); a.equal(r.ok, false, 'a link to a folder with the same name in other letters'); a.doesNotMatch(String(r.text), /\bno$/);
}

async function light() {
  const L = lib('lightws'), ws = at('ws'); fs.mkdirSync(ws); L.configure({ root: at('light'), folder: ws });
  fs.writeFileSync(path.join(ws, 'a.txt'), latin1('blå\r\ngrön')); a.match((await L.execute('read_file', { path: 'a.txt' })).text, /blå/);
  a.ok((await L.execute('edit_file', { path: 'a.txt', old_text: 'grön', new_text: 'röd' })).ok); a.deepEqual(fs.readFileSync(path.join(ws, 'a.txt')), latin1('blå\r\nröd'), 'the file keeps its own letters');
  if (!LINUX) return;
  fs.writeFileSync(at('outside.txt'), 'mine'); fs.symlinkSync(at('outside.txt'), path.join(ws, 'l.txt')); fs.symlinkSync(at('new.txt'), path.join(ws, 'n.txt'));
  for (const p of ['l.txt', 'n.txt']) a.equal((await L.execute('write_file', { path: p, content: 'x' })).ok, false, p);
  a.equal(fs.readFileSync(at('outside.txt'), 'utf8'), 'mine'); a.ok(!fs.existsSync(at('new.txt')));
}

async function full() {
  if (!LINUX) return;
  const home = at('home'), ws = path.join(home, 'Workspace'); fs.mkdirSync(ws, { recursive: true });
  // podman exec [-i] -u USER [-w DIR] NAME program args… -> the program, with the workspace's own paths.
  fs.writeFileSync(at('podman'), `#!/bin/bash\n[ "$1" = container ] && { echo true; exit 0; }\n[ "$1" = exec ] || exit 0\nshift\nwhile :; do case "$1" in -i) shift;; -u|-w) shift 2;; *) shift; break;; esac; done\ncd "${ws}"\nargs=(); for x in "$@"; do args+=("\${x//\\/home\\/oakbloom/${home}}"); done\nexec env -i HOME="${home}" PATH=/usr/bin:/bin "\${args[@]}"\n`, { mode: 0o755 });
  const W = lib('workspace'), big = `start\n${'0123456789abcde\n'.repeat(20000)}end\n`, f = path.join(ws, 'big.txt');
  fs.writeFileSync(f, big);
  const r = await W.execute('edit_file', { path: 'big.txt', old_text: 'start', new_text: 'begin' }); a.ok(r.ok, r.text);
  a.equal(fs.readFileSync(f, 'utf8'), big.replace('start', 'begin'), 'a long file keeps its middle');
  fs.writeFileSync(f, latin1('å start')); a.equal((await W.execute('edit_file', { path: 'big.txt', old_text: 'start', new_text: 'x' })).ok, false); a.deepEqual(fs.readFileSync(f), latin1('å start'));
  // Stop ends the command itself, also what it left in the background.
  const ctl = new AbortController(), run = W.execute('run_command', { command: 'echo $$ > pid; (setsid sleep 987 & echo $! > pid2); sleep 987' }, ctl.signal);
  for (let i = 0; i < 200 && !(fs.existsSync(path.join(ws, 'pid2')) && fs.readFileSync(path.join(ws, 'pid2'), 'utf8').trim()); i++) await wait(100);
  const pids = ['pid', 'pid2'].map(n => Number(fs.readFileSync(path.join(ws, n), 'utf8'))); a.ok(pids.every(p => lib('platform').alive(p)), 'they run');
  ctl.abort(); await soon(run, 'Stop', 20000); await wait(200);
  const lives = p => { try { return !/^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${p}/stat`, 'utf8')); } catch { return false; } };
  a.ok(!pids.some(lives), 'Stop ends the command and its background programs');
}

async function programs() {
  const P = lib('platform'), other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }), f = at('x.pid');
  await wait(300); fs.writeFileSync(f, String(other.pid));
  await P.killKept(f, 'llama'); await wait(200); a.ok(P.alive(other.pid), 'another program with the kept number is left alone'); a.ok(!fs.existsSync(f));
  fs.writeFileSync(f, String(other.pid)); const over = new Promise(r => other.once('exit', r)); await P.killKept(f, path.basename(process.execPath)); await soon(over, 'the program itself is ended');
  await P.killKept(at('none.pid'), 'llama');
  // A browser that cannot start is an error for that step, not the end of Oakbloom.
  process.env.OAK_BROWSER = at('no-browser'); await a.rejects(soon(lib('preview').look({ url: 'about:blank', profileDir: at('prof') }), 'look'), /could not start/); delete process.env.OAK_BROWSER;
}

// start.sh ends what an earlier run left in Oakbloom's folder (listening is a Python there), but not a terminal and nothing outside.
async function leftovers() {
  if (process.platform !== 'linux') return;
  const { execFileSync } = require('node:child_process'), sh = fs.readFileSync(path.join(__dirname, '../app/linux/start.sh'), 'utf8');
  const loop = /  for d in \/proc\/\[0-9\]\*; do\n[\s\S]*?\n  done\n/.exec(sh); a.ok(loop, 'the loop is in start.sh');
  const root = at('oak'), sleeper = f => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync('/bin/sleep', f); fs.chmodSync(f, 0o755); return spawn(f, ['60'], { stdio: 'ignore', argv0: f }); };
  const mine = sleeper(path.join(root, 'listen/env/bin/python')), terminal = sleeper(path.join(root, 'node/bin/node')), other = sleeper(at('oak-other/python'));
  const over = new Promise(r => mine.once('exit', r)); await wait(300);
  execFileSync('sh', ['-c', `set -eu\nROOT="$1"; NODE_DIR="$1/node"\n${loop[0]}`, 'x', root]);
  await soon(over, 'the listener is ended'); await wait(200); a.equal(terminal.signalCode, null); a.equal(other.signalCode, null); terminal.kill(); other.kill();
}

async function stopped() {
  const off = AbortSignal.abort();
  await a.rejects(soon(lib('tools').safeFetch('http://93.184.216.34/', { signal: off }), 'a page after Stop'), /stopped/);
  const m = lib('mcp').make({ getConnectors: () => [], log: () => {} });
  a.equal(await soon(m.waitApproval('c', 'x', 'y', off), 'a question after Stop'), 'stopped');
  const hw = lib('setup'); if (LINUX) { const h = await hw.hardware(); h.freeDisk = 1; a.ok((await hw.hardware()).freeDisk > 1, 'the free disk is looked at again'); a.equal(await hw.hardware(), h); }
}

// A program that shares the model goes away in the middle of a long answer: the Core sees it, and can end itself later.
async function shared() {
  const chunk = Buffer.from(`data: ${'x'.repeat(65000)}\n\n`); let left = 0;
  const engine = http.createServer((q, r) => {
    if (/chat\/completions/.test(q.url)) { q.resume(); r.on('close', () => { left++; }); r.writeHead(200, { 'Content-Type': 'text/event-stream' }); const more = () => { while (!r.destroyed && r.write(chunk)); if (!r.destroyed) r.once('drain', more); }; return more(); }
    r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ data: [{ id: 'm', status: { value: 'loaded' } }] }));
  });
  await new Promise(r => engine.listen(0, '127.0.0.1', r));
  const port = 30000 + process.pid % 9000, key = 'k'.repeat(64), data = at('data'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ shareModel: true, shareKey: 'oak-test' }));
  const core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { env: { ...process.env, HOME: dir, OAK_ROOT: dir, OAK_DATA: data, OAK_PORT: String(port), OAK_TOKEN: key, OAK_ENGINE_URL: `http://127.0.0.1:${engine.address().port}`, OAK_IDLE_MS: '1500', OAK_SHARE_IDLE_MS: '1500', OAK_NO_AUTO_FULL: '1' }, stdio: 'ignore' });
  const over = new Promise(r => core.once('exit', r)), base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await wait(100); } }
    await new Promise((ok, no) => {
      const q = http.request(`${base}/v1/chat/completions`, { method: 'POST', headers: { Authorization: 'Bearer oak-test', 'Content-Type': 'application/json' } }, r => { r.once('data', () => { r.pause(); setTimeout(() => { q.destroy(); ok(); }, 700); }); r.on('error', () => {}); });
      q.on('error', no); q.end('{"messages":[],"stream":true}');
    }).catch(() => {});
    await soon((async () => { while (!left) await wait(50); })(), 'the engine is told to stop');
    await soon(over, 'the Core ends itself when nobody is left', 15000);
  } finally { core.kill('SIGKILL'); engine.closeAllConnections(); engine.close(); }
}

// A connected program that needs longer to start than unused ones are kept is not stopped while it starts.
async function slowStart() {
  fs.writeFileSync(at('slow.js'), `setTimeout(() => require(${JSON.stringify(path.join(__dirname, 'fake_mcp.js'))}), 1000);`);
  const m = lib('mcp').make({ getConnectors: () => [{ id: 'slow', name: 'Slow', command: process.execPath, args: [at('slow.js')], enabled: true, ask: 'never' }], log: () => {} });
  const c = await soon(m.forChat('c', null, {}), 'a slow program', 15000);
  a.ok(c.DEFS.some(d => d.function.name === 'slow__execute'), 'the slow program started'); c.done(); m.stopAll && await m.stopAll();
}

(async () => {
  try { files(); letters(); await sheets(); await folders(); await light(); await full(); await programs(); await leftovers(); await stopped(); await slowStart(); await shared(); console.log('t179 review: all passed'); }
  finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
