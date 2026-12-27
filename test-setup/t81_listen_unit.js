// 2.81: listening with whisper.cpp (lib/listen.js + core/listen/oak_listen.py) instead of Gemma 4 E2B.
// Checks the pinned files, the status, the install steps (with a fake uv and fake downloads), the key, and that
// Gemma is gone from setup, the engine and the transcribe route. No real Python or models needed.
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const L = require('../app/core/lib/listen');

(async () => {
  // Pins: four files, each a fixed Hugging Face revision with size and sha256.
  assert.strictEqual(L.FILES.length, 4);
  for (const f of L.FILES) {
    assert.ok(/^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\//.test(f.url), `revision pinned: ${f.url}`);
    assert.ok(/^[0-9a-f]{64}$/.test(f.sha256) && f.bytes > 0, f.name);
  }
  assert.ok(L.MODEL_BYTES > 390e6 && L.MODEL_BYTES < 410e6, 'about 400 MB of models');
  assert.strictEqual(L.PKG, 'pywhispercpp==1.5.1');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-listen-'));
  const data = path.join(root, 'data'), logs = path.join(root, 'logs'); fs.mkdirSync(logs, { recursive: true });
  const fakeToolbox = { byId: () => null, present: () => true, uvx: () => 'uvx', install: async () => {} };
  // Small fake model files served locally (the real ones are 400 MB), with their real pins swapped for these.
  const bodies = L.FILES.map((f, i) => Buffer.from(`model ${i} `.repeat(50 + i)));
  const srv = http.createServer((req, res) => { const i = +req.url.slice(1); res.writeHead(bodies[i] ? 200 : 404); res.end(bodies[i] || ''); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const port = srv.address().port;
  L.FILES.forEach((f, i) => Object.assign(f, { url: `http://127.0.0.1:${port}/${i}`, bytes: bodies[i].length, sha256: crypto.createHash('sha256').update(bodies[i]).digest('hex') }));

  // A fake "uv" that makes the env and a fake python that prints ok (Linux paths: platform linux).
  const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
  const calls = path.join(root, 'calls.txt');
  fs.writeFileSync(path.join(bin, 'uv'), `#!/bin/sh\necho "$@" >> ${calls}\nif [ "$1" = venv ]; then mkdir -p "$5/bin"; printf '#!/bin/sh\\necho ok\\n' > "$5/bin/python"; chmod +x "$5/bin/python"; fi\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const listen = L.make({ dataDir: data, logDir: logs, toolbox: fakeToolbox, platform: 'linux' });
  let s = listen.status();
  assert.strictEqual(s.installed, false);
  assert.ok(s.bytes > 0, 'needs a download');
  const events = [];
  await listen.install(ev => events.push(ev));
  s = listen.status();
  assert.strictEqual(s.installed, true, 'installed after install');
  assert.strictEqual(s.bytes, 0);
  const log = fs.readFileSync(calls, 'utf8');
  assert.ok(/^venv --python 3\.12 --no-project /m.test(log), 'Python 3.12 env');
  assert.ok(/^pip install --no-cache --python .* pywhispercpp==1\.5\.1$/m.test(log), 'pinned package, no uv cache');
  assert.ok(events.some(e => e.type === 'progress' && e.total > 0), 'download progress');
  assert.ok(events.some(e => e.type === 'status' && /ready/.test(e.text)));

  // 2.161.1: uv stopped by Windows' RedirectionGuard (error 448): the message says how to get past it.
  const guarded = path.join(root, 'guarded'); fs.mkdirSync(guarded);
  fs.writeFileSync(path.join(guarded, 'uv'), '#!/bin/sh\necho "error: failed" >&2\necho "  cause: untrusted mount point. (os error 448)" >&2\nexit 2\n', { mode: 0o755 });
  const oldPath = process.env.PATH; process.env.PATH = `${guarded}:${oldPath}`;
  const other = L.make({ dataDir: path.join(root, 'data2'), logDir: logs, toolbox: fakeToolbox, platform: 'linux' });
  await assert.rejects(other.install(() => {}), /^Error: Python could not be set up \(cause: untrusted mount point\. \(os error 448\)\)\. .*Run "Stop Oakbloom AI"/);
  process.env.PATH = oldPath;

  // A file that does not match its pin is not used.
  const bad = path.join(listen.dir, 'models', L.FILES[0].name);
  fs.rmSync(bad);
  bodies[0] = Buffer.from('changed on the server');
  await assert.rejects(listen.install(() => {}), /did not match its checksum/);
  assert.ok(!fs.existsSync(bad) && !fs.existsSync(bad + '.part'), 'no file left behind');
  assert.strictEqual(listen.status().installed, false);
  srv.close();

  // Not set up: transcribe says where to set it up.
  await assert.rejects(listen.transcribe('AAAA'), /Setup → Voice & speech/);
  await listen.remove();
  assert.ok(!fs.existsSync(listen.dir), 'remove deletes the files');

  // Gemma is gone: setup has no listener, the engine no listener, the route uses listen.
  const setup = require('../app/core/lib/setup');
  assert.ok(!('LISTENER' in setup) && !('isListener' in setup));
  const engine = require('../app/core/lib/engine');
  assert.ok(!('startListener' in engine) && !('LISTEN_URL' in engine));
  const core = fs.readFileSync(path.join(__dirname, '../app/core/core.js'), 'utf8');
  const route = core.slice(core.indexOf("p === '/api/transcribe'"), core.indexOf("p === '/api/extract'"));
  assert.ok(/listen\.transcribe\(wav, abort\.signal, /.test(route) && !/gemma/i.test(route), 'transcribe uses whisper.cpp');
  assert.ok(/p === '\/api\/listen\/install'/.test(core) && /p === '\/api\/listen\/remove'/.test(core));
  const py = fs.readFileSync(path.join(__dirname, '../app/core/listen/oak_listen.py'), 'utf8');
  assert.ok(/127\.0\.0\.1/.test(py) && /Bearer \{KEY\}/.test(py), 'listener: localhost and key only');
  assert.ok(/en > 10 \* sv/.test(py) && /kb-whisper-small-q5_0\.bin/.test(py), 'Swedish unless English is 10x likelier');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('t81 listen unit: all passed');
})().catch(e => { console.error(e); process.exit(1); });
