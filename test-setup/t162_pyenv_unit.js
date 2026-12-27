// 2.161.2: lib/pyenv.js: uv's folder link barred by Windows (error 448) -> the environment is made by the real Python folder.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { makeEnv, realPython } = require('../app/core/lib/pyenv');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oak162-')), base = path.join(root, 'python');
  const add = (n, exe = true) => { const d = path.join(base, n); fs.mkdirSync(d, { recursive: true }); if (exe) fs.writeFileSync(path.join(d, 'python.exe'), ''); return path.join(d, 'python.exe'); };
  assert.strictEqual(realPython(base, '3.12'), null);
  add('cpython-3.12.9-windows-x86_64-none'); const want = add('cpython-3.12.12-windows-x86_64-none');
  add('cpython-3.12.13-windows-x86_64-none', false); add('cpython-3.13.1-windows-x86_64-none'); add('cpython-3.12.14+freethreaded-windows-x86_64-none');
  fs.symlinkSync(path.dirname(want), path.join(base, 'cpython-3.12-windows-x86_64-none'));
  assert.strictEqual(realPython(base, '3.12'), want, 'the newest real folder that holds Python');

  const go = async (venv, ownCode = 0) => {
    const calls = [];
    const run = async (cmd, args) => { calls.push([cmd, ...args]); return cmd !== 'uv' ? { code: ownCode, out: '' } : args[0] === 'venv' ? venv : { code: 0, out: `${base}\r\n` }; };
    return { r: await makeEnv({ run, uv: 'uv', version: '3.12', dir: path.join(root, 'env') }), calls };
  };
  const e448 = { code: 2, out: 'error: x\n  cause: … (os error 448)' };
  let t = await go({ code: 0, out: '' });
  assert.ok(t.r.code === 0 && t.calls.length === 1, 'nothing changes when uv works');
  t = await go({ code: 2, out: 'error: no internet' });
  assert.ok(t.r.code === 2 && t.calls.length === 1, 'other errors are passed on');
  t = await go(e448);
  assert.strictEqual(t.r.code, 0);
  assert.deepStrictEqual(t.calls[2], [want, '-m', 'venv', '--without-pip', path.join(root, 'env')]);
  assert.strictEqual((await go(e448, 1)).r, e448, 'if that fails too, the user sees the 448 message with its advice');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('t162 pyenv unit: all passed');
})().catch(e => { console.error(e); process.exit(1); });
