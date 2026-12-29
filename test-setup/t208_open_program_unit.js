// 2.206: a program that must be open to be worked in (Blender) is opened when the model uses a tool of it. A made-up program that
// opens a port like Blender's add-on does.  Linux.  node test-setup/t208_open_program_unit.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't208-')), PORT = 9408, exe = path.join(T, 'oakprog'), log = path.join(T, 'log');
const program = body => fs.writeFileSync(exe, `#!/bin/sh\necho "$@" OAK=$OAK_TOKEN >> '${log}'\n${body}\n`, { mode: 0o755 });
const listens = `'${process.execPath}' -e "require('net').createServer(s=>s.end()).listen(${PORT},'127.0.0.1');setTimeout(()=>process.exit(),4000)"`;
const starts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
const free = async () => { for (let i = 0; i < 80; i++) { if (!(await new Promise(r => { const s = net.connect(PORT, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); })) && require('child_process').spawnSync('pgrep', ['-x', 'oakprog']).status) return; await new Promise(r => setTimeout(r, 100)); } throw new Error('still open'); };
(async () => {
  process.env.OAK_TOKEN = 'secret';
  const entry = { id: 'p', name: 'Prog', find: { linux: [exe] }, opens: { port: PORT, exe: 'oakprog.exe', args: () => ['--on', 'x'], silent: 'click Connect. If it is not there' } };
  const make = (o = {}) => require('../app/core/lib/toolbox').make({ root: T, catalog: [entry, { id: 'other', name: 'Other' }], waitOpen: 500, ...o }), tb = make();
  assert.deepStrictEqual(await tb.ready('other'), {}); assert.deepStrictEqual(await tb.ready('none'), {});
  // Not on this computer; there but it ends at once; open without its connection.
  assert.match((await tb.ready('p')).error, /not open, and Oakbloom did not find it/);
  program('exit 3'); assert.match((await tb.ready('p')).error, /could not be opened: it closed again \(exit code 3\)/); await free();
  program('sleep 5'); assert.match((await tb.ready('p')).error, /its connection did not come on/); const n = starts();
  assert.match((await tb.ready('p')).error, /Prog is open, but its connection to Oakbloom is not on.*click Connect\. If it is not there, save your work and close Prog; Oakbloom opens it again/); assert.strictEqual(starts(), n, 'never a second window');
  await free();
  // Closed: opened once for two tools at the same time, without Oakbloom's key; then it simply answers.
  program(`sleep 0.5; ${listens}`); fs.rmSync(log); const two = await Promise.all([tb.ready('p'), tb.ready('p')]);
  for (const r of two) assert.match(r.note, /was closed, so Oakbloom opened it/); assert.strictEqual(fs.readFileSync(log, 'utf8'), '--on x OAK=\n');
  assert.deepStrictEqual(await tb.ready('p'), {}); assert.strictEqual(starts(), 1); await free();
  // Just starting by the user's hand: waited for, not opened again. Stop ends the wait.
  require('child_process').spawn(exe, [], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 100)); fs.appendFileSync(log, ''); const before = starts();
  assert.deepStrictEqual(await make({ waitOpen: 3000 }).ready('p'), {}); assert.strictEqual(starts(), before); await free();
  const stop = new AbortController(), t0 = Date.now(); setTimeout(() => stop.abort(), 50); assert.strictEqual((await tb.ready('p', stop.signal)).error, 'stopped'); assert.ok(Date.now() - t0 < 400);
  const b = require('../app/core/lib/toolbox').CATALOG.find(t => t.id === 'blender'); assert.strictEqual(b.opens.port, 9876); assert.strictEqual(b.opens.args().at(-1), 'open');
  await free(); fs.rmSync(T, { recursive: true }); console.log('open program unit passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
