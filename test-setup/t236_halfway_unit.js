// 2.215 in the real Core with the fake engine: killed in the middle of an answer, the next start puts the text so far in the chat as a stopped answer.
'use strict';
const { spawn } = require('node:child_process'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const wait = ms => new Promise(r => setTimeout(r, ms)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't236-')), CORE = 3237, LLAMA = 9937, K = 'a'.repeat(64);

// The file itself: a new round, a dropped text or a step starts it afresh; odd names write nothing; a finished answer leaves nothing.
const H = require('../app/core/lib/halfway').open(path.join(dir, 'h')), id = '12345678-1234-1234-1234-123456789012';
const steps = async () => {
  const f = H.follow(id, 'm'); for (const e of [{ type: 'text', text: 'old' }, { type: 'discard' }, { type: 'thinking', text: 'hm' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }, { type: 'status', text: 'x' }]) f.see(e);
  assert.strictEqual(H.take(id), null); await wait(1700); assert.deepStrictEqual(H.take(id), { content: 'ab', thinking: 'hm', model: 'm' });
  f.see({ type: 'step', status: 'running' }); await wait(1700); assert.strictEqual(H.take(id), null, 'the text before a step is saved with the step');
  f.see({ type: 'text', text: 'c' }); await wait(1700); f.end(); f.see({ type: 'text', text: 'd' }); await wait(1700); assert.strictEqual(H.take(id), null);
  const w = H.follow('../x', 'm'); w.see({ type: 'text', text: 'a' }); await wait(1700); assert(!fs.existsSync(path.join(dir, 'h', 'x.json')));
};

fs.mkdirSync(path.join(dir, 'data')); fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const start = () => spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(CORE), OAK_TOKEN: K } });
const up = async p => { for (let i = 0; i < 200; i++) { await wait(150); if (await fetch(`http://127.0.0.1:${p}/`).then(() => true, () => false)) return; } throw new Error(`${p} did not start`); };
const api = (p, body) => fetch(`http://127.0.0.1:${CORE}${p}`, { method: body ? 'POST' : 'GET', headers: { 'X-Oak-Key': K, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
let llama = spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], io); let core = start();
process.on('exit', () => { llama.kill('SIGKILL'); core.kill('SIGKILL'); });
(async () => {
  await Promise.all([steps(), up(LLAMA), up(CORE)]);
  const model = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M', chat = (await (await api('/api/chats', { model })).json()).id;
  const r = await api(`/api/chats/${chat}/messages`, { content: 'a slow one please', model }); assert(r.ok, `HTTP ${r.status}`);
  let got = ''; const read = (async () => { for await (const b of r.body) got += Buffer.from(b); })().catch(() => {});
  for (let i = 0; i < 200 && !/word30 /.test(got); i++) await wait(100);
  await wait(1700); core.kill('SIGKILL'); await read; assert(!/"type":"end"/.test(got), 'the window can tell that the answer was cut off');
  core = start(); await up(CORE); await wait(500);
  const last = (await (await api(`/api/chats/${chat}`)).json()).messages.pop();
  assert(last.role === 'assistant' && last.data.stopped && /^word0 word1 .*word30 /.test(last.content), JSON.stringify(last).slice(0, 200));
  const c = await (await api(`/api/chats/${chat}/continue`, { model })).text(); assert(/"type":"end"/.test(c) && /and that is the end/.test(c), 'Continue writes on, and says when it ended');
  // Only the engine ends (a crash): the text is kept, the window is told in plain words, and Continue goes on when it is back
  const two = (await (await api('/api/chats', { model })).json()).id, a = await api(`/api/chats/${two}/messages`, { content: 'a slow one please', model });
  let heard = ''; const hear = (async () => { for await (const b of a.body) heard += Buffer.from(b); })();
  for (let i = 0; i < 200 && !/word30 /.test(heard); i++) await wait(100);
  llama.kill('SIGKILL'); await hear;
  assert(/"type":"error","message":"The model stopped in the middle of the answer\. Press Continue to go on\."/.test(heard) && /"type":"end"/.test(heard), heard.slice(-300));
  const kept = (await (await api(`/api/chats/${two}`)).json()).messages.pop(); assert(kept.role === 'assistant' && kept.data.stopped && /^word0 .*word30 /.test(kept.content), JSON.stringify(kept).slice(0, 200));
  llama = spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], io); await up(LLAMA);
  const on = await (await api(`/api/chats/${two}/continue`, { model })).text(), next = Number((on.match(/word(\d+)/) || [])[1]);
  assert.strictEqual(next, Math.max(...kept.content.match(/\d+/g)) + 1, `goes on with the next word: ${next}`);
  assert(!fs.existsSync(path.join(dir, 'data', 'halfway')) || !fs.readdirSync(path.join(dir, 'data', 'halfway')).length, 'nothing is left beside the chats');
  console.log('t236_halfway_unit: ok'); process.exit(0);
})().catch(e => { console.error(e, fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-900)); process.exit(1); });
