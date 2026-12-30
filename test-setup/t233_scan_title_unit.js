// 2.215: a chat that begins with a scan made into a CAD part is named by its file, without the model (seen: 7 of 14 such chats were "CAD Part from STL Scan").
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't233-')), PORT = 3233, K = 'a'.repeat(64);
fs.mkdirSync(path.join(dir, 'data')); fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const store = require('../app/core/lib/store').open(path.join(dir, 'data'));
const chat = (words, files, built) => { const id = store.createChat('First words').id; store.addMessage(id, 'user', words, { files: files.map(name => ({ name, text: 'x' })) }); store.addMessage(id, 'assistant', 'The part is built.', built ? { built: { step: 'x.step', w03: 99 } } : {}); return id; };
const cases = [[chat('Make a CAD part from this scan', ['wall-bracket.stl'], true), 'CAD part: wall-bracket'], [chat('Gör en CAD-del av skanningen, tack', ['fäste.STL'], true), 'CAD-del: fäste'],
  [chat('Make CAD parts from these scans', ['a.stl', 'b.obj', 'photo.png'], true), 'CAD parts: a, b'], [chat('Make a CAD part from this scan', ['x'.repeat(90) + '.stl'], true), 'CAD part: ' + 'x'.repeat(49) + '…'], [chat('How big is this?', ['wall-bracket.stl'], false), 'First words']];
const log = fs.openSync(path.join(dir, 'log'), 'w'), core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { stdio: ['ignore', log, log], env: { ...process.env, HOME: dir, OAK_ENGINE_URL: 'http://127.0.0.1:9', OAK_DATA: path.join(dir, 'data'), OAK_ROOT: dir, OAK_PARTS: path.join(dir, 'Parts'), OAK_PORT: String(PORT), OAK_TOKEN: K, OAK_IDLE_MS: '99999999' } });
process.on('exit', () => core.kill('SIGKILL'));
(async () => {
  for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 150)); if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; }
  for (const [id, want] of cases) { const r = await (await fetch(`http://127.0.0.1:${PORT}/api/chats/${id}/retitle`, { method: 'POST', headers: { 'X-Oak-Key': K, 'Content-Type': 'application/json' }, body: '{"model":"m"}' })).json(); assert.strictEqual(r.title, want, JSON.stringify(r)); }
  console.log(`t233_scan_title_unit: ${cases.length} passed`); process.exit(0);
})().catch(e => { console.error(e, fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-600)); process.exit(1); });
