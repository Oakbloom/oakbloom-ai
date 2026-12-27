// 2.194: what "This computer" makes lands in the Oakbloom folder (Workspace), not in the home folder; the
// terminal keeps the folder it was opened in.  node test-setup/t194_folder_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 't194f-'))), HOME = path.join(T, 'home'), OAK = path.join(HOME, 'Documents', 'Oakbloom'), WS = path.join(OAK, 'Workspace');
fs.mkdirSync(WS, { recursive: true }); process.env.HOME = process.env.USERPROFILE = HOME;
const lib = path.join(__dirname, '..', 'app', 'core', 'lib'), pc = require(path.join(lib, 'computer.js')).make({ dataDir: path.join(T, 'data') });
(async () => {
  const write = async (c, p) => { const a = { path: p, content: 'x', why: 'x' }, q = await c.question('write_file', a); c.allow('write_file', a, q); return { q, r: await c.execute('write_file', a) }; };
  // a chat of its own
  const a = pc.forChat('a', { base: WS }); let x = await write(a, 'tetris/index.html'); assert(x.r.ok && fs.existsSync(path.join(WS, 'tetris', 'index.html')), x.r.text); assert.strictEqual(x.q.all, path.join(WS, 'tetris'), 'yes to all is for that game, not for all of Workspace');
  assert(a.rules().includes(`What you make goes in ${WS}, unless`)); assert(!/working in/.test(a.rules()));
  x = await write(a, path.join(HOME, 'site', 'a.txt')); assert(x.r.ok && fs.existsSync(path.join(HOME, 'site', 'a.txt')) && x.q.all === path.join(HOME, 'site'), 'a place the user names'); assert.strictEqual((await a.question('write_file', { path: path.join(HOME, 'b.txt'), content: 'x' })).all, null);
  assert.strictEqual((await a.question('write_file', { path: '.git/config', content: 'x' })).all, null);
  // a folder on another disk
  const far = path.join(T, 'disk', 'Oakbloom', 'Workspace'); fs.mkdirSync(far, { recursive: true }); assert.strictEqual((await pc.forChat('d', { base: far }).question('write_file', { path: 'g/a.txt', content: 'x' })).all, path.join(far, 'g'));
  if (process.platform === 'linux') {
    const N = path.join(OAK, 'New'), n = pc.forChat('n', { base: N }), cmd = { command: 'touch made.txt' }; n.allow('run_command', cmd, await n.question('run_command', cmd)); assert((await n.execute('run_command', cmd)).ok && fs.existsSync(path.join(N, 'made.txt')));
    // the terminal: the folder it was opened in, also with the next message and in the window later
    for (const t of [{ cwd: HOME, run: async () => ({}) }, { run: async () => ({}) }, null]) { const c = pc.forChat('t', { base: WS, terminal: t }); assert(!/What you make goes in/.test(c.rules())); assert.strictEqual((await c.question('write_file', { path: 'z.txt', content: 'x' })).file, path.join(HOME, 'z.txt')); }
  }
  fs.rmSync(T, { recursive: true, force: true });
})().then(() => console.log('T194 FOLDER PASSED'), e => { console.error(e); process.exit(1); });
