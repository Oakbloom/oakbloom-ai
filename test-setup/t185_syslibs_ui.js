// 2.185 in the real Core and page: Setup → Your own voice on a computer without OpenSSL 3, with stand-ins for ldconfig and
// pkexec. Linux; downloads nothing.  SHOTS=folder node test-setup/t185_syslibs_ui.js
'use strict';
const { chromium } = require('playwright'), { spawn } = require('node:child_process');
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const S = require('../app/core/lib/speech'), wait = ms => new Promise(r => setTimeout(r, ms)), T = 'a'.repeat(64), OUT = process.env.SHOTS;
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak185-')), at = (...p) => path.join(dir, ...p), port = 3485, root = at('root');
  fs.mkdirSync(at('data')); fs.writeFileSync(at('data', 'settings.json'), '{"welcomed":true}');
  const put = (n, body) => { fs.writeFileSync(at(n), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return at(n); }, all = [...S.ENGINES.linux.libs, 'libc.so.6'].map(l => `\t${l} (libc6,x86-64) => x`).join('\n');
  fs.writeFileSync(at('os'), 'ID=fedora\n'); fs.writeFileSync(at('all'), all); fs.writeFileSync(at('cache'), '\tlibgomp.so.1 (libc6,x86-64) => x\n');
  const env = { ...process.env, HOME: dir, OAK_ROOT: root, OAK_DATA: at('data'), OAK_PORT: String(port), OAK_TOKEN: T, OAK_ENGINE_URL: 'http://127.0.0.1:9', OAK_OS_RELEASE: at('os'), OAK_LDCONFIG: put('ldconfig', `cat ${at('cache')}`),
    OAK_PKEXEC: put('pkexec', `sleep 1; [ -f ${at('yes')} ] || exit 126; cp ${at('all')} ${at('cache')}`) };
  const core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { env, stdio: 'ignore' });
  let b;
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await wait(150); } }
    b = await chromium.launch();
    const open = async scheme => {
      const pg = await (await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.setDefaultTimeout(15000);
      await pg.goto(`http://127.0.0.1:${port}/#k=${T}`); await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=voice]'); await pg.waitForFunction(() => document.querySelector('#speech-actions button')); return pg;
    };
    const shot = async (pg, n) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.locator('#speech-card').screenshot({ path: path.join(OUT, `${n}.png`) }); } }, status = pg => pg.locator('#speech-status').innerText();
    for (const s of ['light', 'dark']) { const pg = await open(s); a.match(await status(pg), /^Not downloaded\. It also needs openssl3-libs, .*asked for your password\.$/); await shot(pg, `voice_lacks_${s}`); await pg.close(); }
    let pg = await open('light');
    await pg.click('#speech-actions button'); await pg.getByText(/Type your password/).first().waitFor(); await pg.getByText(/the password window was closed/).first().waitFor();
    a.ok(!fs.existsSync(path.join(root, 'speech', 'engine')), 'nothing downloaded'); await shot(pg, 'voice_closed_light'); await pg.close();
    // set up once, and the library went away with a new Fedora
    const e = path.join(root, 'speech/engine', S.BUILD), m = path.join(root, 'speech/models'); fs.mkdirSync(e, { recursive: true }); fs.mkdirSync(m, { recursive: true });
    fs.writeFileSync(path.join(e, 'llama-tts'), '#!/bin/sh\necho none\n', { mode: 0o755 }); for (const f of Object.values(S.FILES)) { fs.writeFileSync(path.join(m, f.name), ''); fs.truncateSync(path.join(m, f.name), f.bytes); }
    for (const s of ['light', 'dark']) { pg = await open(s); a.match(await status(pg), /^It cannot start\. It needs openssl3-libs/); await shot(pg, `voice_gone_${s}`); if (s === 'light') await pg.close(); }
    fs.writeFileSync(at('yes'), ''); await pg.getByRole('button', { name: 'Add openssl3-libs' }).click(); await pg.waitForFunction(() => /^✓ Installed/.test(document.querySelector('#speech-status').textContent));
    console.log('t185 syslibs ui passed');
  } finally { if (b) await b.close(); core.kill('SIGKILL'); await wait(200); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
