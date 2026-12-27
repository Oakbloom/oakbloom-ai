// 2.162: which files a program made the chat shows (lib/newfiles.js), in both workspaces.  node test-setup/t162_newfiles_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const nf = require('../app/core/lib/newfiles'), lw = require('../app/core/lib/lightws');
a.deepEqual(nf.pick(['a.py', 'r.pdf', 'c.png', 'x/node_modules/y.md', 'package.json', 'data.json', 'låt.mp3', 'Z.ZIP']), ['c.png', 'r.pdf', 'data.json', 'låt.mp3', 'Z.ZIP']);
a.equal(nf.pick(Array.from({ length: 30 }, (_, i) => `${i}.png`).concat(Array.from({ length: 30 }, (_, i) => `${i}.csv`))).length, 12);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak162n-')), ws = path.join(dir, 'ws'), put = (f, t = 'x') => { const p = path.join(ws, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
  // the Full workspace: the find command
  put('old.pdf'); fs.utimesSync(path.join(ws, 'old.pdf'), 1, 1); const m = path.join(dir, 'marker'); fs.writeFileSync(m, ''); fs.utimesSync(m, 100, 100);
  for (const f of ['new.pdf', 'sub/My table.csv', '.git/x.md', 'node_modules/p/README.md', 'code.py', 'a.png']) put(f);
  a.deepEqual(execFileSync('bash', ['-c', nf.findNew(m)], { cwd: ws, encoding: 'utf8' }).trim().split('\n').sort(), ['./a.png', './new.pdf', './sub/My table.csv']);
  // the light one: a real run
  lw.configure({ root: path.join(dir, 'root'), folder: ws });
  put('make.js', "const fs = require('fs'); fs.writeFileSync('ljud.wav', 'x'); fs.writeFileSync('bild.svg', 'x'); fs.writeFileSync('notes.py', 'x');");
  const r = await lw.runJavascript({ file: 'make.js' });
  a.equal(r.ok, true, r.text); a.deepEqual(r.files, ['bild.svg', 'ljud.wav']);
  fs.rmSync(dir, { recursive: true, force: true }); console.log('t162 new files unit passed');
})().catch(e => { console.error(e); process.exit(1); });
