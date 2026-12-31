// 2.214: the add-on Scan to CAD, clicked through the real Core and window with a made-up release and the fake engine.
// The line beside the first attached scan (Not now; Add with its progress), the card a scan job begins with and how it goes on, its row in
// Setup (Update, Remove). With CQ_PY=<python with CadQuery> the part is really built after the card; else a made-up CAD program stands in.
//   SHOTS=/tmp/shots CQ_PY=... node test-setup/t229_scan_addon_ui.js     Linux; starts everything itself
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto'), { spawn, execFileSync } = require('child_process');
const { chromium } = require('playwright'), { rect, circ, extrude, stl } = require('./meshmaker.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't229ui-')), OUT = process.env.SHOTS || path.join(T, 'shots'), REPO = path.join(__dirname, '..'), K = 'a'.repeat(64), SRC = 9429, EP = 9428;
fs.mkdirSync(OUT, { recursive: true });
const scan = path.join(T, 'plate.stl'); stl(scan, extrude(rect(-30, -20, 30, 20, 1), [circ(0, 0, 4, 32, true)], 5, 1));
const files = new Map(), kids = []; let slow = true;
function publish(version) {
  const d = path.join(T, 'make'); fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(path.join(REPO, 'addons/scan-to-cad'), d, { recursive: true, filter: f => !f.includes('__pycache__') });
  const j = JSON.parse(fs.readFileSync(path.join(d, 'addon.json'))); fs.writeFileSync(path.join(d, 'addon.json'), JSON.stringify({ ...j, version }));
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1], "zip", sys.argv[2])', path.join(T, 'out'), d]); files.set(`oakbloom-scan-to-cad-${version}-api${j.api}.zip`, fs.readFileSync(path.join(T, 'out.zip')));
}
publish('1.0.0');
const server = http.createServer(async (q, r) => {
  const f = files.get(q.url.replace('/file/', ''));
  if (f) { r.setHeader('Content-Length', f.length); for (let i = 0; i < f.length; i += 60000) { r.write(f.subarray(i, i + 60000)); if (slow) await new Promise(k => setTimeout(k, 350)); } return r.end(); }
  if (/tags\/scan-to-cad$/.test(q.url)) return r.end(JSON.stringify({ assets: [...files].map(([name, b]) => ({ name, size: b.length, browser_download_url: `http://127.0.0.1:${SRC}/file/${name}`, digest: 'sha256:' + crypto.createHash('sha256').update(b).digest('hex') })) }));
  r.writeHead(404); r.end('{}');
});
process.on('exit', () => kids.forEach(k => k.kill('SIGKILL')));
const env = { ...process.env, OAK_ADDONS: 'downloaded', OAK_TEST_TOOL_SOURCES: `http://127.0.0.1:${SRC}`, OAK_TOOL_CHECK_MS: '0', OAK_REQS: path.join(T, 'reqs.jsonl') };
const cq = process.env.CQ_PY ? { command: process.env.CQ_PY, args: [path.join(REPO, 'app/core/cad/oak_cq.py'), '--allow-path', path.join(T, 'has/Parts')] } : { command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')] };
async function core(name, port, settings) {
  const dir = path.join(T, name), out = path.join(T, name + '.log'); fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); fs.mkdirSync(path.join(dir, 'Parts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data/settings.json'), JSON.stringify({ welcomed: true, scanToCad: 'no', ...settings }));
  const o = fs.openSync(out, 'a');
  kids.push(spawn(process.execPath, [path.join(REPO, 'app/core/core.js')], { stdio: ['ignore', o, o], env: { ...env, HOME: dir, OAK_DATA: path.join(dir, 'data'), OAK_ROOT: dir, OAK_PARTS: path.join(dir, 'Parts'), OAK_PORT: port, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1' } }));
  for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 150)); }
  return { port, dir, here: () => { try { return fs.readdirSync(path.join(dir, 'tools/scan-to-cad')).join(); } catch { return ''; } } };
}
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';
(async () => {
  await new Promise(r => server.listen(SRC, '127.0.0.1', r)); kids.push(spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env, stdio: 'ignore' }));
  const b = await chromium.launch(), errs = [];
  const open = async (c, scheme, userAgent, width = 1100) => {
    const pg = await (await b.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2, colorScheme: scheme, ...(userAgent ? { userAgent } : {}) })).newPage(); pg.on('pageerror', e => errs.push(String(e))); pg.setDefaultTimeout(20000);
    await pg.goto(`http://127.0.0.1:${c.port}/#k=${K}`); await pg.waitForFunction(() => document.getElementById('model').value, null, { timeout: 30000 }); return pg;
  };
  const attach = async pg => { await pg.setInputFiles('input[type=file]:not([webkitdirectory])', scan); await pg.getByText('plate.stl').first().waitFor(); }, shot = (pg, n) => pg.screenshot({ path: `${OUT}/${n}.png` });
  // ---- a new user: nothing of CAD is here ----
  const a = await core('new', 3429, {});
  for (const [n, s, ua, w] of [['1-offer-gnome-light', 'light', '', 1100], ['1-offer-gnome-dark', 'dark', '', 1100], ['1-offer-windows-light', 'light', WIN, 1100], ['1-offer-windows-dark-narrow', 'dark', WIN, 480]]) {
    const pg = await open(a, s, ua, w); await attach(pg); await pg.locator('.scan-note').waitFor(); assert.match(await pg.locator('.scan-note').innerText(), /Scan to CAD builds an editable CAD part from a scan \(.*CadQuery.*once\)\.\s*Add Scan to CAD\s*Not now/); await pg.waitForTimeout(300); await shot(pg, n); await pg.context().close();
  }
  // 2.215: three scans at once: one line, not three and not none
  { const pg = await open(a, 'light'), more = ['foot.stl', 'arm.stl'].map(n => { const f = path.join(T, n); fs.copyFileSync(scan, f); return f; }); await pg.setInputFiles('input[type=file]:not([webkitdirectory])', [scan, ...more]);
    await pg.getByText('arm.stl').first().waitFor(); await pg.locator('.scan-note').waitFor(); assert.strictEqual(await pg.locator('.scan-note').count(), 1); await shot(pg, '1-offer-three-scans'); await pg.context().close(); }
  let pg = await open(a, 'light'); await attach(pg); await pg.getByRole('button', { name: 'Not now' }).click(); assert.strictEqual(await pg.locator('.scan-note').count(), 0); await pg.waitForTimeout(300);
  await pg.reload(); await pg.waitForFunction(() => document.getElementById('model').value); await attach(pg); await pg.waitForTimeout(500); assert.strictEqual(await pg.locator('.scan-note').count(), 0, 'Not now is remembered'); await pg.context().close();
  // ---- CadQuery is here, the add-on is not ----
  const c = await core('has', 3430, { connectors: [{ id: 'cq1', name: 'CadQuery', ...cq, enabled: true, ask: 'never', tool: 'cadquery', toolVersion: '2.8.0' }] });
  pg = await open(c, 'light'); await attach(pg); await pg.getByRole('button', { name: 'Add Scan to CAD' }).click(); await pg.getByText(/Downloading Scan to CAD 1\.0\.0 [1-9]\d?%/).waitFor(); await shot(pg, '2-adding-light');
  assert.strictEqual(await pg.getByRole('button', { name: 'Not now' }).count(), 0); await pg.getByText('Scan to CAD is added.').waitFor(); await shot(pg, '3-added-light'); assert.strictEqual(c.here(), '1.0.0');
  // Setup: Update and Remove
  publish('1.1.0'); slow = false; await pg.evaluate(() => { openSetup('connectors'); showSetupTab('connectors'); }); const row = pg.locator('.tool-row, .conn-row').filter({ hasText: 'Scan to CAD' }).first(); await row.waitFor();
  await row.getByRole('button', { name: /^Update/ }).waitFor(); await pg.waitForTimeout(400); await row.scrollIntoViewIfNeeded(); await shot(pg, '4-setup-update-light'); await row.getByRole('button', { name: /^Update/ }).click();
  for (let i = 0; i < 80 && c.here() !== '1.1.0'; i++) await pg.waitForTimeout(150); assert.strictEqual(c.here(), '1.1.0'); await pg.waitForTimeout(900); await shot(pg, '5-setup-updated-light');
  const rm = row.getByRole('button', { name: /Remove/ }); await rm.click(); await pg.waitForTimeout(200); await row.locator('button.remove, button').last().click(); for (let i = 0; i < 40 && c.here(); i++) await pg.waitForTimeout(150); assert.strictEqual(c.here(), ''); await pg.waitForTimeout(600); await row.scrollIntoViewIfNeeded(); await shot(pg, '6-setup-removed-light'); await pg.context().close();
  // ---- the job itself: the card, Add, and the part ----
  pg = await open(c, 'dark'); await attach(pg); await pg.fill('#input', 'Make a CAD part from this scan'); await pg.keyboard.press('Enter');
  await pg.locator('.suggest-card').waitFor({ timeout: 90000 });   // the CAD program starts first, slowly on a busy computer
  await pg.waitForTimeout(900); await shot(pg, '7-card-dark'); assert.doesNotMatch(await pg.locator('body').innerText(), /No tool called/); assert.match(await pg.locator('#messages, main').first().innerText(), /Making a CAD part from the scan needs the add-on Scan to CAD \(under 1 MB, once\)/);
  await pg.locator('.suggest-card').getByRole('button', { name: /^Add/ }).click(); await pg.getByText('Scan to CAD is added. Make the CAD part from the scan plate.stl.').waitFor();
  if (process.env.CQ_PY) {
    await pg.getByText(/The part is built and saved as a STEP file/).first().waitFor({ timeout: 180000 }); await pg.waitForTimeout(1500); await shot(pg, '8-built-dark');
    assert(fs.readdirSync(path.join(c.dir, 'Parts')).some(f => /^plate-.*\.step$/.test(f)));
  }
  // 2.215: a CAD step the user said no to made nothing: no buttons for its file; the same step when it was done has them
  assert.deepStrictEqual(await pg.evaluate(() => ['not allowed by you', 'done'].map(summary => { const t = makeTurn(); t.step({ id: 'x', name: 'cq__call_command', label: 'x', args: { id: 'file.export_step', params: { path: '/p/foot.step' } }, status: 'running' }); t.step({ id: 'x', name: 'cq__call_command', status: 'done', summary }); return t.root.querySelectorAll('.open-ws').length > 0; })), [false, true]);
  assert.deepStrictEqual(errs, []); await b.close(); console.log('t229_scan_addon_ui: ok, pictures in ' + OUT); process.exit(0);
})().catch(e => { console.error(e); for (const l of ['new.log', 'has.log']) try { console.error(fs.readFileSync(path.join(T, l), 'utf8').slice(-1500)); } catch {} process.exit(1); });
