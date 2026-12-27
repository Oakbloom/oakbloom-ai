// Run by guarded_python_test.ps1 as a normal Windows user with RedirectionGuard on. Uses the real uv and PyPI.
'use strict';
const assert = require('assert'), path = require('path'), { execFile } = require('child_process');
const { makeEnv, isGuarded } = require('./core/lib/pyenv'), toolbox = require('./core/lib/toolbox'), listen = require('./core/lib/listen');
const root = path.join(process.env.LOCALAPPDATA, 'oak');
const env = { ...process.env, PYTHONUTF8: '1' };
for (const k of Object.keys(env)) if (/^(UV_|PYTHONHOME|PYTHONPATH|pythonLocation)/i.test(k)) delete env[k];
const run = (cmd, args, timeout = 300000) => new Promise(ok => execFile(cmd, args, { timeout, windowsHide: true, env }, (e, out, err) => ok({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${out}\n${err}${e && !out && !err ? e.message : ''}` })));
(async () => {
  const tools = toolbox.make({ root });
  await tools.install('uv', {});
  const uv = tools.uvx().replace(/uvx\.exe$/, 'uv.exe');
  const managed = (cmd, args, t) => run(cmd, cmd === uv && args[0] === 'venv' ? [...args, '--managed-python'] : args, t);   // not the build machine's own Python
  const alone = await managed(uv, ['venv', '--python', '3.12', '--no-project', path.join(root, 'plain')]);
  console.log('uv alone:', alone.code, alone.out.trim().split(/\r?\n/).pop().trim());
  assert.ok(alone.code && isGuarded(alone.out), 'uv alone must fail with 448, or this test proves nothing');
  const dir = path.join(root, 'env'), py = path.join(dir, 'Scripts', 'python.exe');
  const r = await makeEnv({ run: managed, uv, version: '3.12', dir, log: console.log });
  assert.strictEqual(r.code, 0, r.out);
  const pip = await run(uv, ['pip', 'install', '--no-cache', '--python', py, listen.PKG]);
  assert.strictEqual(pip.code, 0, pip.out);
  const start = await run(py, ['-c', 'import _pywhispercpp, pywhispercpp.model, sys; print("ok", sys.version.split()[0], sys.base_prefix)']);
  assert.ok(/^ok 3\.12\./m.test(start.out), start.out);
  console.log('whisper.cpp for Python:', start.out.trim().split(/\r?\n/).pop());
  console.log('PASSED');
})().catch(e => { console.log(String(e && e.stack || e)); process.exit(1); });
