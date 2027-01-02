// 2.224: an answer that was translated or had a line written again is shown in full in the terminal: what is on the screen stays there.
//   node test-setup/t258_terminal_mended_unit.js
'use strict';
const assert = require('assert'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const NEW = 'Hej! Det här är hela svaret på svenska.\n\nDet har två stycken, och båda ska synas ända till slutet.', LINE = '- Torka av kedjan efter varje blöt tur, så att den inte rostar medan cykeln står stilla.';
const sets = [[{ was: 'Hi! This is the answer', now: NEW.slice(0, 60), all: NEW }], [{ was: LINE.slice(0, 60), now: LINE.slice(0, 60), line: LINE }], [{ was: '22200', now: '22199' }]];
(async () => {
  let numbers; const got = [];
  const srv = http.createServer((req, res) => { got.push(`${req.method} ${req.url}`);
    if (/\/messages$/.test(req.url)) { req.resume(); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const e of [{ type: 'text', text: 'Hi! This is the answer, 22200.' }, { type: 'mended', text: NEW, numbers }, { type: 'answered' }, { type: 'done', stats: {} }]) res.write(`data: ${JSON.stringify(e)}\n\n`); return res.end(); }
    req.resume(); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id: 'c1', model: 'm', models: [], chats: [], messages: [] })); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oak258-')); fs.writeFileSync(path.join(root, 'core.key'), 'k'); const out = [];
  for (numbers of sets) out.push(await new Promise(ok => { let t = ''; const p = spawn(process.execPath, [path.join(__dirname, '../app/core/terminal.js'), 'fråga'], { env: { ...process.env, OAK_PORT: String(srv.address().port), OAK_ROOT: root, NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }); p.stdout.on('data', d => { t += d; }); p.stderr.on('data', d => { t += d; }); setTimeout(() => p.kill(), 15000).unref(); p.on('close', () => ok(t)); }));
  srv.close(); fs.rmSync(root, { recursive: true, force: true }); const [all, one, number] = out;
  assert(all.includes('ända till slutet.') && all.includes('in your language') && !/copied wrong/.test(all), `${all}\n${got.join('\n')}`);
  assert(one.includes(LINE) && !/copied wrong/.test(one), one); assert(number.includes('22200 should be 22199') && !number.includes('hela svaret'), number);
  console.log('T258 TERMINAL MENDED PASSED');
})().catch(e => { console.error(e); process.exit(1); });
