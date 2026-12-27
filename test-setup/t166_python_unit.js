// 2.166: python, pip and uv in the Full workspace.  node t166_python_unit.js  (Linux with python3 and bash; uv is a stand-in)
// The commands run on this computer in a throwaway home folder, through a stand-in for Podman that starts bash there.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'linux') { console.log('skipped: needs Linux'); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-t166-')), home = path.join(T, 'home'), ws = path.join(home, 'Workspace'), bin = path.join(home, '.local', 'bin');
fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(bin, { recursive: true });
const put = (f, t) => fs.writeFileSync(f, t, { mode: 0o755 });
// podman exec -u oakbloom -w DIR NAME bash -lc SCRIPT -> bash -c SCRIPT in the throwaway home.
put(path.join(T, 'podman'), `#!/bin/bash
[ "$1" = container ] && { echo true; exit 0; }
[ "$1" = exec ] || exit 0
exec env -i HOME="${home}" PATH=/usr/bin:/bin bash -c 'cd "$HOME/Workspace" && eval "$1"' x "\${@: -1}"
`);
put(path.join(bin, 'uv'), '#!/bin/bash\necho "uv $* | env=${VIRTUAL_ENV#$HOME/} seed=$UV_VENV_SEED path=${PATH%%:*}"\n');
process.env.OAK_PODMAN = path.join(T, 'podman');
const w = require('../app/core/lib/workspace.js');
const sh = async command => { const r = await w.execute('run_command', { command }); return { ...r, out: r.output.trim() }; };
(async () => {
  try {
    const noPython = await sh('/usr/bin/python3 -c "import ensurepip, venv"');
    if (!noPython.ok) { console.log('skipped: this python3 has no venv'); return; }
    let r = await sh('python -c "import sys; print(sys.prefix)"');
    assert(r.ok && r.out === path.join(home, '.local/py'), `python starts the workspace's own environment: ${r.text}`);
    r = await sh('python3 -c "import sys; print(sys.prefix)"'); assert.strictEqual(r.out, path.join(home, '.local/py'), 'python3 is the same one');
    r = await sh('pip --version && pip3 --version && python -m pip --version'); assert(r.ok && r.out.split('\n').every(l => l.includes('/.local/py/')), `pip is there: ${r.text}`);
    r = await sh('python -c "import sys; sys.exit(3)"'); assert(/^Exit code: 3 /.test(r.text), 'the exit code comes through');
    r = await sh('echo "print(7)" | python -'); assert.strictEqual(r.out, '7', 'input comes through');
    r = await sh('uv pip install six'); assert(/^uv pip install six \| env=\.local\/py /.test(r.out), `uv pip without a .venv: ${r.out}`);
    r = await sh('uv venv'); assert(/^uv venv --allow-existing \|.* seed=1/.test(r.out), `uv venv keeps what is there: ${r.out}`);
    r = await sh('uv venv --clear p'); assert(/^uv venv --clear p \|/.test(r.out), `--clear stays as asked: ${r.out}`);
    r = await sh('uv run x.py'); assert(/^uv run x\.py \| env= /.test(r.out) && !/path=.*oak$/.test(r.out), `other uv commands are left alone: ${r.out}`);
    // A project with an environment of its own, also one without pip (made before 2.166), and in a subfolder.
    r = await sh('/usr/bin/python3 -m venv --without-pip .venv; mkdir -p sub'); assert(r.ok, r.text);
    r = await sh('python -c "import sys; print(sys.prefix, sys.executable)"; .venv/bin/python -m pip --version; uv pip list');
    assert(r.out.startsWith(`${ws}/.venv ${ws}/.venv/bin/python\npip `) && /uv pip list \| env= /.test(r.out), `the .venv is used and got its pip: ${r.text}`);
    r = await sh('cd sub && python -c "import sys; print(sys.prefix)"; uv pip list'); assert(r.out.startsWith(path.join(home, '.local/py')) && /env=\.local\/py /.test(r.out), `a subfolder has no .venv: ${r.out}`);
    r = await sh('/usr/bin/python3 -m venv --without-pip sub/.venv; cd sub && timeout 5 python -c "import sys; print(sys.executable)"'); assert.strictEqual(r.out, `${ws}/sub/.venv/bin/python`, 'made in the same command, full path');
    // Games that need a window: said when it happens, and only then.
    assert(/one self-contained HTML file/.test((await sh('python -c "import pygame"')).text), 'no window: the way out');
    assert(!/Oakbloom:/.test((await sh('python -c "import nothere"')).text), 'another missing package: nothing added');
    console.log('T166 PYTHON UNIT PASSED');
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
})().catch(e => { console.error(e.message); process.exit(1); });
