// 2.185: a system library that a downloaded program needs and the computer lacks (Fedora 45: OpenSSL 3), with stand-ins
// for ldconfig, pkexec and dnf.  node test-setup/t185_syslibs_unit.js
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
if (process.platform !== 'linux') { console.log('t185 syslibs: Linux only'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-t185-')), at = n => path.join(dir, n);
const put = (n, body) => { fs.writeFileSync(at(n), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return at(n); };
const cache = (...libs) => fs.writeFileSync(at('cache'), libs.map(l => `\t${l} => /usr/lib64/${l}`).join('\n'));
process.env.OAK_LDCONFIG = put('ldconfig', `cat ${at('cache')}`);
process.env.OAK_OS_RELEASE = at('os'); fs.writeFileSync(at('os'), 'ID=fedora\n');
process.env.OAK_PKEXEC = put('pkexec', `echo "$@" >> ${at('asked')}; [ -f ${at('code')} ] && exit $(cat ${at('code')}); printf '\\tlibssl.so.3 (libc6,x86-64) => x\\n\\tlibcrypto.so.3 (libc6,x86-64) => x\\n\\tlibgomp.so.1 (libc6,x86-64) => x\\n' > ${at('cache')}`);
const L = require('../app/core/lib/syslibs'), S = require('../app/core/lib/speech');
const asked = () => { try { return fs.readFileSync(at('asked'), 'utf8').trim().split('\n'); } catch { return []; } };
(async () => {
  // only the 64-bit one counts, and version 4 is not version 3
  cache('libssl.so.4 (libc6,x86-64)', 'libssl.so.3 (libc6)', 'libgomp.so.1 (libc6,x86-64)');
  const need = S.ENGINES.linux.libs; a.deepEqual(L.missing(need), ['libssl.so.3', 'libcrypto.so.3']); a.deepEqual(L.packages(L.missing(need)), ['openssl3-libs']);
  a.deepEqual(L.fromOutput('./llama-tts: error while loading shared libraries: libssl.so.3: cannot open shared object file: No such file or directory'), ['libssl.so.3']);
  a.deepEqual(L.fromOutput('error while loading shared libraries: x;rm -rf: cannot open shared object file'), [], 'only a library\'s name goes on to dnf');

  // the card in Setup knows before the download, and nothing is downloaded when the password window is closed
  const root = at('root'), sp = S.makeSpeech({ root, dataDir: at('data') }), st = sp.status();
  if (st.supported) {
    a.deepEqual([st.installed, st.lacks, st.asks], [false, ['openssl3-libs'], true]);
    fs.writeFileSync(at('code'), '126'); const said = [];
    await a.rejects(sp.install(e => said.push(e.text)), /speech program needs openssl3-libs, .*the password window was closed/s);
    a.ok(!fs.existsSync(path.join(root, 'speech', 'engine')) && said.length === 1 && /openssl3-libs from Fedora/.test(said[0]), said.join());
    // everything is downloaded, but the library went away with a new Fedora: not "installed", and the reason is told
    fs.mkdirSync(path.join(root, 'speech/engine', S.BUILD), { recursive: true }); fs.writeFileSync(path.join(root, 'speech/engine', S.BUILD, 'llama-tts'), '');
    fs.mkdirSync(path.join(root, 'speech/models'), { recursive: true }); for (const f of Object.values(S.FILES)) { fs.writeFileSync(path.join(root, 'speech/models', f.name), ''); fs.truncateSync(path.join(root, 'speech/models', f.name), f.bytes); }
    a.deepEqual([sp.status().installed, sp.status().toDownload], [false, 0]); await a.rejects(sp.speak({ text: 'Hej', voice: 'x' }), /needs openssl3-libs/);
  }
  fs.writeFileSync(at('code'), '1'); await a.rejects(L.ensure(need, { what: 'It' }), /did not work.*sudo dnf install openssl3-libs/s); fs.rmSync(at('code')); fs.rmSync(at('asked'), { force: true });

  // a program that fails for a library nobody knew of: added, and tried once more
  let runs = 0; const r = await L.tried(async () => (runs++ ? { code: 0, out: 'fine' } : { code: 127, out: 'x: error while loading shared libraries: libssl.so.3: cannot open shared object file' }), { what: 'It' });
  a.equal(r.out, 'fine'); a.deepEqual(asked(), ['/usr/bin/dnf install -y libssl.so.3()(64bit)']);
  if (st.supported) a.ok(sp.status().installed, 'there now');
  a.equal(await L.ensure(need, { what: 'It' }), false, 'nothing to ask for'); a.equal(asked().length, 1);

  // another system: which file, and no question
  cache('libc.so.6 (libc6,x86-64)'); fs.writeFileSync(at('os'), 'ID=ubuntu\n'); a.equal(L.canAdd(), false);
  await a.rejects(L.ensure(['libfoo.so.2'], { what: 'The picture engine' }), /The picture engine needs libfoo\.so\.2, .*package that holds it/s); a.equal(asked().length, 1);
  process.env.OAK_LDCONFIG = put('ldconfig', 'exit 0'); a.deepEqual(L.missing(['libfoo.so.2']), [], 'unknown is not missing... it is tried');
  console.log('t185 syslibs: all passed');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
