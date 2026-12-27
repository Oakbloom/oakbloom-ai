// 2.163 in the real Core and page: Setup → Model → Change folder, to another disk and back, stopped, and the disk away.  node test-setup/t163_model_folder_ui.js   (SHOTS=folder)
const { chromium } = require('playwright'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const OUT = process.env.SHOTS, T = 'a'.repeat(64), wait = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more ?? ''); if (!ok) bad++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak163u-')), core = Number(process.env.PORT0) || 3463, data = path.join(dir, 'data'), root = path.join(dir, 'root'), disk = fs.mkdtempSync(path.join(fs.existsSync('/dev/shm') ? '/dev/shm' : os.tmpdir(), 'Disk-')), to = path.join(disk, 'Oakbloom Models');
  const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }, has = f => fs.existsSync(f);
  const repo = 'models--unsloth--Qwen4-35B-A3B-GGUF', hub = path.join(dir, '.cache/huggingface/hub'), file = p => path.join(p, repo, 'snapshots/abc/Qwen4-35B-A3B-Q4_K_M.gguf');
  put(path.join(hub, repo, 'blobs/b1'), Buffer.alloc(900e6, 7)); fs.mkdirSync(path.dirname(file(hub)), { recursive: true }); fs.symlinkSync('../../blobs/b1', file(hub)); put(path.join(hub, 'models--else--Other/x'), 'x');
  put(path.join(root, 'pictures/models/z.gguf'), Buffer.alloc(2e6)); put(path.join(root, 'installed.json'), JSON.stringify({ v: 1, items: {}, models: ['unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M'] }));
  const guess = path.join(data, 'drafters/g.gguf'); put(guess, 'g'); put(path.join(data, 'settings.json'), '{"welcomed":true}'); put(path.join(data, 'models.ini'), `[*]\r\nfit-ctx = 1\r\n\r\n[a/B:Q4]\r\nmodel-draft = ${guess}\r\n`);
  const pickFile = path.join(dir, 'pick.js'); fs.writeFileSync(pickFile, `require(${JSON.stringify(path.join(__dirname, '../app/core/lib/folders.js'))}).pickFolder=async()=>require('fs').readFileSync(${JSON.stringify(path.join(dir, 'pick'))},'utf8');`);
  const pick = p => fs.writeFileSync(path.join(dir, 'pick'), p); pick(disk);
  const env = { ...process.env, HOME: dir, OAK_ROOT: root, OAK_DATA: data, OAK_PORT: String(core), OAK_TOKEN: T, OAK_ENGINE_URL: `http://127.0.0.1:${core + 100}`, OAK_NO_AUTO_FULL: '1', OAK_DOCS: path.join(dir, 'Documents'), PATH: path.dirname(process.execPath) + ':/usr/bin:/bin' };
  const log = fs.openSync(path.join(dir, 'log'), 'a'), io = { env, stdio: ['ignore', log, log] };
  const coreOn = () => spawn(process.execPath, ['-r', pickFile, path.join(__dirname, '../app/core/core.js')], io), llama = spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(core + 100)], io); let c = coreOn();
  const up = async () => { for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${core}/`); return; } catch { /* not yet */ } } };
  const b = await chromium.launch(), errors = [];
  try {
    await up();
    const start = async scheme => { const pg = await (await b.newContext({ viewport: { width: 1100, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(); pg.on('pageerror', e => errors.push(e.message)); pg.setDefaultTimeout(25000); await pg.goto(`http://127.0.0.1:${core}/#k=${T}`); await pg.waitForSelector('#input'); await wait(500); await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab=models]'); await pg.waitForSelector('#mf-info .folder-path'); return pg; };
    const shot = async (pg, n) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await pg.locator('#mf-card').scrollIntoViewIfNeeded(); await pg.screenshot({ path: path.join(OUT, n + '.png') }); } }, info = pg => pg.innerText('#mf-info');
    let pg = await start('light'); let t = await info(pg); check(t.includes(hub) && t.includes(root) && /902 MB|0\.9 GB/.test(t) && !(await pg.locator('#mf-standard').isVisible()), 'the standard places and their size', t); await shot(pg, 'standard-light');
    for (const [p, w] of [[path.join(dir, 'Documents/Oakbloom'), /Not inside your Oakbloom folder/], [path.join(dir, 'OneDrive'), /Not in OneDrive/], [root, /belongs to Oakbloom itself/]]) { fs.mkdirSync(p, { recursive: true }); pick(p); await pg.click('#mf-pick'); await pg.locator('#mf-info .bad-text').filter({ hasText: w }).waitFor(); check(true, `refused: ${w.source}`); }
    // stopped while copying
    pick(disk); await pg.click('#mf-pick'); await pg.locator('#mf-stop').waitFor();
    const mid = await pg.evaluate(() => getJson('/api/model-folder')); await pg.evaluate(() => { document.querySelector('#mf-stop').click(); }); await pg.locator('#mf-info').getByText(/Stopped\.|Done\./).waitFor(); t = await info(pg);
    check(!!mid.moving, 'it says that it is copying', JSON.stringify(mid)); check(/Stopped/.test(t) ? !has(to) && has(file(hub)) : has(file(path.join(to, 'chat'))), 'stopped: as it was', t);
    if (/Done/.test(t)) { await pg.click('#mf-standard'); await wait(300); await pg.locator('#mf-info').getByText('Done.').waitFor(); }
    // moved; while it copies, setup steps wait and chats do not
    const states = []; await pg.click('#mf-pick'); await pg.locator('#mf-stop').waitFor(); await shot(pg, 'copying-light');
    states.push(await pg.evaluate(async () => (await api('/api/listen/install', { method: 'POST' })).status)); check(states[0] === 409 || !(await pg.locator('#mf-stop').isVisible()), 'no download meanwhile', states[0]);
    await pg.locator('#mf-info').getByText('Done. Your models are in the new folder.').waitFor(); t = await info(pg);
    check(t.includes(to) && has(file(path.join(to, 'chat'))) && has(path.join(to, 'pictures/z.gguf')) && !has(path.join(hub, repo)) && !has(path.join(root, 'pictures/models')) && has(path.join(hub, 'models--else--Other/x')), 'moved, and other programs keep theirs', t); await shot(pg, 'moved-light');
    const ini = fs.readFileSync(path.join(data, 'models.ini'), 'utf8'); check(ini.includes(path.join(to, 'guess-ahead/g.gguf')), 'the engine settings name the new place', ini);
    const s = await pg.evaluate(() => getJson('/api/setup')); check(s.hardware.modelDisk === to, 'free room is that of the disk', JSON.stringify(s.hardware)); check(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).modelsFrom === undefined, 'nothing left to do');
    await pg.click('#mf-pick'); await pg.getByText('The models are there already.').waitFor(); check(true, 'the same folder again: said so');
    // the disk is taken away and comes back, while Oakbloom runs and at a start
    fs.renameSync(disk, disk + '-away'); await pg.reload(); await pg.waitForSelector('#input'); await pg.getByText('Models not found').click(); await pg.locator('#mf-info').getByText('This folder is not there now').waitFor(); check(!has(disk), 'the disk is away: said so, and nothing is made in its place'); await shot(pg, 'away-light');
    check((await pg.evaluate(async () => (await api('/api/listen/install', { method: 'POST' })).status)) === 409, 'and nothing is downloaded');
    c.kill('SIGKILL'); await wait(400); c = coreOn(); await up(); await pg.context().close(); pg = await start('dark'); await pg.locator('#mf-info').getByText('This folder is not there now').waitFor(); check(!has(disk), 'the same after a start'); await shot(pg, 'away-dark');
    fs.renameSync(disk + '-away', disk); await pg.locator('#mf-info .bad-text').waitFor({ state: 'detached' }); check((await info(pg)).includes(to), 'back: found by itself'); await shot(pg, 'chosen-dark');
    check(fs.readFileSync(path.join(data, 'models.ini'), 'utf8').includes(path.join(to, 'guess-ahead/g.gguf')), 'its settings are kept'); await wait(5500);
    await pg.click('#mf-standard'); await pg.locator('#mf-info').getByText('Done. Your models are back in the standard places.').waitFor(); check(has(file(hub)) && has(path.join(root, 'pictures/models/z.gguf')) && !has(to) && (await info(pg)).includes(hub), 'and back to the standard places', await info(pg));
    // the welcome guide offers it before the first download
    const pw = await start('dark'); await pw.evaluate(async () => { const s = await getJson('/api/setup'); s.model.installed = false; for (const a of s.alts) a.installed = false; closeSetup?.(); showWelcome(s); }).catch(() => {}); if (await pw.locator('#wl-disk').isVisible()) { if (OUT) await pw.screenshot({ path: path.join(OUT, 'welcome-dark.png') }); await pw.click('#wl-disk-pick'); await pw.getByText(`Models are saved in ${to}.`).waitFor(); check(true, 'the welcome guide can choose the disk too'); if (OUT) await pw.screenshot({ path: path.join(OUT, 'welcome-chosen-dark.png') }); } else check(false, 'the welcome guide offers it');
    check(!errors.length, 'no errors in the page', errors.join('; '));
  } catch (e) { check(false, 'ran to the end', e.message); console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').slice(-2500)); }
  finally { await b.close(); c.kill(); llama.kill(); await wait(300); for (const x of [dir, disk, disk + '-away']) fs.rmSync(x, { recursive: true, force: true }); }
  console.log(bad ? `\n${bad} FAILED` : '\nT163 MODEL FOLDER UI PASSED'); process.exit(bad ? 1 : 0);
})();
