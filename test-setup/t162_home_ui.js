// The other place is in the home folder: /dev/shm and /tmp belong to the system, and Oakbloom refuses them.
// 2.162 in the real Core and page: Setup → Workspace → Change folder, to another place and back.  node test-setup/t162_home_ui.js   (SHOTS=folder)
const { chromium } = require('playwright'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const OUT = process.env.SHOTS, T = 'a'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak162u-')), core = Number(process.env.PORT0) || 3462, D = path.join(dir, 'Dokument'), data = path.join(dir, 'data'), other = fs.mkdtempSync(path.join(os.homedir(), 'oak-Disk-'));
  for (const x of [D, path.join(data, 'images'), path.join(dir, '.config')]) fs.mkdirSync(x, { recursive: true });
  fs.writeFileSync(path.join(dir, '.config/user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="$HOME/Dokument"\n'); fs.writeFileSync(path.join(data, 'settings.json'), '{"welcomed":true}');
  const id = crypto.randomUUID() + '.png'; fs.copyFileSync(path.join(__dirname, '../app/core/ui/icon.png'), path.join(data, 'images', id));
  const env = { ...process.env, HOME: dir, OAK_ROOT: path.join(dir, 'root'), OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}`, OAK_TEST_PICK: other, OAK_PODMAN: path.join(__dirname, 'fake_podman162.js'), FAKE_PODMAN_STATE: path.join(dir, 'podman.json'), PATH: path.dirname(process.execPath) + ':/usr/bin:/bin' };
  const log = fs.openSync(path.join(dir, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] }, coreOn = () => spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], io), llama = spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(core + 100)], io); let c = coreOn();
  const up = async () => { for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); return; } catch { /* not yet */ } } };
  const b = await chromium.launch();
  try {
    await up();
    const idle = async () => { for (let i = 0; i < 80 && !/Full workspace ready/.test(fs.readFileSync(path.join(dir, 'log'), 'utf8').split('listening on').pop()); i++) await wait(250); };   // the container is made again after each start here
    const start = async scheme => { const pg = await (await b.newContext({ viewport: { width: 1100, height: 860 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.setDefaultTimeout(20000); await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(500); await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=workspace]'); await pg.waitForSelector('#home-info .folder-path'); return pg; };
    const shot = async (pg, n) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.screenshot({ path: path.join(OUT, n + '.png') }); } }, where = pg => pg.innerText('#home-info .folder-path');
    let pg = await start('light'); const std = path.join(D, 'Oakbloom'), to = path.join(other, 'Oakbloom'); check(await where(pg) === std && !(await pg.locator('#home-standard').isVisible()), 'the standard folder', await where(pg)); await shot(pg, 'home-light');
    for (let i = 0; i < 100 && !fs.existsSync(path.join(std, 'Workspace/README.txt')); i++) await wait(200);
    await pg.evaluate(id => getJson(`/api/made/${id}/show?name=An oak`, { method: 'POST' }), id); check(fs.existsSync(path.join(std, 'Pictures/An oak.png')), 'a picture is there'); fs.writeFileSync(path.join(std, 'Workspace/stor.bin'), Buffer.alloc(4e6));
    await idle();
    await pg.click('#home-pick'); await pg.getByText('Done. Your files are in the new folder.').waitFor(); check(await where(pg) === to, 'the new place is shown', await where(pg)); await pg.waitForFunction(p => document.querySelector('#lightinfo').textContent.includes(p), to); check(true, 'the workspace card too'); await pg.waitForFunction(() => /Ready \(3 files/.test(document.querySelector('#wsinfo').textContent), null, { timeout: 12000 }).then(() => check(true, 'the Full workspace says Ready by itself'), async () => check(false, 'the Full workspace says Ready by itself', await pg.innerText('#wsinfo'))); await shot(pg, 'home-moved-light');
    check(fs.existsSync(path.join(to, 'Pictures/An oak.png')) && fs.existsSync(path.join(to, 'Workspace/stor.bin')) && !fs.existsSync(std), 'the files moved, the old folder is gone');
    const again = await pg.evaluate(id => getJson(`/api/made/${id}/show?name=An oak`, { method: 'POST' }), id); check(again.path === path.join(to, 'Pictures/An oak.png'), 'Show in folder finds it there', again.path);
    const cad = await pg.evaluate(() => getJson('/api/workspace')); check(JSON.stringify(cad).includes(to) && !JSON.stringify(cad).includes(std), 'the workspace is there', JSON.stringify(cad).slice(0, 300));
    await pg.click('#home-pick'); await pg.getByText('The files are saved there already.').waitFor(); check(true, 'the same folder again: said so');
    // the disk is away at the next start, and back after that
    const restart = async () => { c.kill('SIGKILL'); await wait(400); c = coreOn(); await up(); await pg.context().close(); };
    fs.renameSync(other, other + '-away'); await restart(); pg = await start('dark'); check(await where(pg) === std && /was not found/.test(await pg.innerText('#home-info')), 'the disk is away: the standard folder, and said so', await pg.innerText('#home-info')); await shot(pg, 'home-missing-dark');
    await wait(1500); fs.renameSync(other + '-away', other); await restart(); pg = await start('dark'); check(await where(pg) === to, 'and back again', await where(pg)); await shot(pg, 'home-chosen-dark');
    // back to the standard folder: the one used meanwhile has files in it
    await idle();
    await pg.click('#home-standard'); await pg.locator('#home-info .bad-text, #home-info .good-text').waitFor(); const t = await pg.innerText('#home-info'); check(/already an Oakbloom folder/.test(t) && await where(pg) === to, 'never on top of other files', t); await shot(pg, 'home-refused-dark');
    fs.rmSync(std, { recursive: true, force: true }); await wait(300); await pg.click('#home-standard'); await pg.getByText('Done. Your files are in the new folder.').waitFor(); check(await where(pg) === std && fs.existsSync(path.join(std, 'Pictures/An oak.png')) && !fs.existsSync(to), 'and back to the standard folder');
  } catch (e) { check(false, 'ran to the end', e.message); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-1500)); }
  finally { await b.close(); c.kill(); llama.kill(); await wait(300); for (const x of [dir, other, other + '-away']) fs.rmSync(x, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} FAILED` : '\nT162 HOME UI PASSED'); process.exit(bad ? 1 : 0);
})();
