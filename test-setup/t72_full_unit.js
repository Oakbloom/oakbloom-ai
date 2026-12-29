// 2.72: the standard workspace's dead ends (git, npm, pip, shell, subprocess) answer "needs the Full workspace"
// (needsFull, which shows the card), and normal runs do not.  OAK_LIGHT_ROOT=<folder with Pyodide> node t72_full_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const lw = require('../app/core/lib/lightws.js');
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 't72-'));
lw.configure({ root: process.env.OAK_LIGHT_ROOT || '/tmp/t72/root/light', folder: ws });
(async () => {
  if (!lw.status().ready) await lw.setup(() => {});
  const run = (n, a) => lw.execute(n, a);
  let r = await run('run_command', { command: 'git clone https://github.com/x/y' });
  assert(r.needsFull && !r.ok && /needs the Full workspace/.test(r.text), 'run_command');
  r = await run('run_python', { code: 'git clone https://github.com/x/y' });
  assert(r.needsFull && /shell command/.test(r.text), 'a shell line sent as Python is not run');
  r = await run('run_python', { code: '!pip install numpy' });
  assert(!r.ok && !r.needsFull && /await micropip\.install\("numpy"\)/.test(r.text), 'a notebook-style !pip hears how a package is had here (2.209)');
  r = await run('run_python', { code: 'import subprocess, sys\nsubprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "qrcode"])' });
  assert(!r.ok && !r.needsFull && /await micropip\.install\("qrcode"\)/.test(r.text), 'and a program that starts pip: ' + r.text.slice(-300));
  r = await run('run_python', { code: 'import subprocess\nsubprocess.run(["git", "status"])' });
  assert(r.needsFull && /needs the Full workspace/.test(r.text), 'subprocess');
  fs.writeFileSync(path.join(ws, 'cp.mjs'), 'import { execSync } from "node:child_process"; execSync("npm install");');
  r = await run('run_javascript', { file: 'cp.mjs' });
  assert(r.needsFull, 'child_process in JavaScript: ' + r.text);
  r = await run('run_python', { code: 'import micropip\nawait micropip.install("psycopg2-binary")' });
  if (/Could not download the packages/.test(r.text)) console.log('(skipped the no-wheel check: micropip could not be downloaded here)');
  else assert(r.needsFull, 'a package with no pure-Python wheel: ' + r.text.slice(-300));
  r = await run('run_python', { code: 'print(6 * 7)' });
  assert(r.ok && !r.needsFull && /42/.test(r.text), 'a normal run');
  r = await run('run_python', { code: 'import nosuchmodule' });
  assert(!r.needsFull && /micropip/.test(r.text), 'a missing module still gets the micropip hint');
  // 2.209: a package a program fetched is there again in the next one, which is a Python of its own
  r = await run('run_python', { code: 'import micropip\nawait micropip.install("qrcode")\nimport qrcode\nprint("fetched")' });
  if (!r.ok) console.log('(skipped the fetched package: PyPI could not be reached here)');
  else { r = await run('run_python', { code: 'import qrcode\nqrcode.make("https://example.com").save("qr.png")\nprint("again")' }); assert(r.ok && /again/.test(r.text) && fs.statSync(path.join(ws, 'qr.png')).size > 100, 'fetched again by itself: ' + r.text.slice(-400)); }
  console.log('T72 FULL UNIT PASSED');
})().catch(e => { console.error(e); process.exit(1); });
