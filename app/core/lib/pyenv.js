// 2.161.2: a Python environment of Oakbloom's own (listening, CadQuery), made by uv.
// uv reaches its Python through a folder link (a junction, cpython-3.12-…). A program that a setup program started can
// be barred from following such links (Windows' RedirectionGuard, "os error 448"); uv then fails although Python itself
// was downloaded fine. In that case the environment is made by that Python directly, from its real folder
// (cpython-3.12.<n>-…), and never touches the link: neither now nor when it runs later.
'use strict';
const fs = require('fs');
const path = require('path');

const isGuarded = out => /\bos error 448\b/.test(String(out));

// The newest real folder of this Python version in uv's Python folder (null when there is none). Links are skipped.
function realPython(base, version) {
  let best = null;
  let entries; try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    const m = /^cpython-(\d+\.\d+)\.(\d+)-windows-x86_64-none$/.exec(e.name);
    if (!m || m[1] !== version || !e.isDirectory()) continue;
    const exe = path.join(base, e.name, 'python.exe');
    if ((!best || +m[2] > best.patch) && fs.existsSync(exe)) best = { patch: +m[2], exe };
  }
  return best && best.exe;
}

// run(cmd, args, timeout ms) -> { code, out }. Resolves the same: code 0 when the environment is there.
async function makeEnv({ run, uv, version, dir, log = () => {} }) {
  const r = await run(uv, ['venv', '--python', version, '--no-project', dir], 600000);
  if (!r.code || !isGuarded(r.out)) return r;
  const where = await run(uv, ['python', 'dir'], 60000);
  const exe = where.code ? null : realPython(where.out.trim().split(/\r?\n/)[0].trim(), version);
  if (!exe) return r;
  log(`[python] uv may not follow its own folder link (os error 448); using ${exe}`);
  fs.rmSync(dir, { recursive: true, force: true });
  const own = await run(exe, ['-m', 'venv', '--without-pip', dir], 300000);
  return own.code ? r : own;
}
module.exports = { makeEnv, realPython, isGuarded };
