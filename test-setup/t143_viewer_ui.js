// 2.143 in the real Core (Playwright): the 3D viewer in the side panel, opened from every place that offers it. Checks the
// drawn pixels, turning, zooming, the four ways to show a part with its scan, and that closing gives the memory back.
//   node test-setup/t143_viewer_ui.js   (SHOTS=folder for screenshots; SCAN=scan.stl PART=part.stl for real files)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak143-ui-')), OUT = process.env.SHOTS || dir, CORE = 3143, K = 'a'.repeat(64), P = f => path.join(dir, 'parts', f);
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
for (const d of ['data', 'parts']) fs.mkdirSync(path.join(dir, d)); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));

// An L of three boxes as the part, and as the scan with one block 0.6 mm too high.
function parts(high) {
  const out = [];
  for (const [x0, y0, z0, x1, y1, z1] of [[0, 0, 0, 60, 40, 8], [0, 0, 8, 10, 40, 40], [30, 10, 8, 50, 30, 20 + high]]) for (let k = 0; k < 3; k++) for (const end of [0, 1]) {
    const n = 12, lo = [x0, y0, z0], hi = [x1, y1, z1], p = (a, b) => { const q = [0, 0, 0], u = (k + 1) % 3, v = (k + 2) % 3; q[k] = end ? hi[k] : lo[k]; q[u] = lo[u] + (hi[u] - lo[u]) * a / n; q[v] = lo[v] + (hi[v] - lo[v]) * b / n; return q; };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push(...[p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j), p(i + 1, j + 1), p(i, j + 1)].flat());
  }
  const n = out.length / 9, b = Buffer.alloc(84 + n * 50); b.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) b.writeFloatLE(out[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  return b;
}
if (process.env.SCAN) { fs.copyFileSync(process.env.SCAN, P('bracket.stl')); fs.copyFileSync(process.env.PART, P('bracket-levels.stl')); }
else { fs.writeFileSync(P('bracket.stl'), parts(0.6)); fs.writeFileSync(P('bracket-levels.stl'), parts(0)); }
fs.writeFileSync(P('bracket-levels.step'), 'stands for the STEP file'); fs.writeFileSync(P('loose.step'), 'no part');
const store = require('../app/core/lib/store').open(path.join(dir, 'data')), chat = store.createChat('Bracket from a scan').id, plain = store.createChat('Just talk').id;
const compared = { model: P('bracket-levels.stl'), scan: P('bracket.stl') };
store.addMessage(chat, 'user', 'Make a CAD part from this scan', { files: [{ name: 'bracket.stl', text: `[3D/CAD file from the user, saved by Oakbloom at: ${P('bracket.stl')}]` }] });
store.addMessage(chat, 'assistant', '', { toolCalls: [{ id: 'c1', name: 'compare_to_scan', arguments: JSON.stringify(compared) }] });
store.addMessage(chat, 'tool', 'compared', { toolCallId: 'c1', name: 'compare_to_scan', args: compared, ok: true, summary: 'matches' });
store.addMessage(chat, 'assistant', 'The bracket is built as a STEP file. Its sizes are named, so you can ask for a change such as "make the holes 9 mm".', { partFiles: ['bracket-levels.py', 'bracket-levels.step'] });
store.addMessage(plain, 'user', 'hello', {});

const log = fs.openSync(path.join(dir, 'log'), 'w');
const core = spawn(process.execPath, ['app/core/core.js'], { cwd: path.join(__dirname, '..'), stdio: ['ignore', log, log], env: { ...process.env, HOME: dir, OAK_ENGINE_URL: 'http://127.0.0.1:9', OAK_DATA: path.join(dir, 'data'), OAK_PARTS: path.join(dir, 'parts'), OAK_PORT: String(CORE), OAK_TOKEN: K, OAK_IDLE_MS: '99999999' } });
(async () => {
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${CORE}/`); break; } catch { /* not yet */ } }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), errs = [];
  const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
  const open = async (scheme, ua, width = 1400) => {
    const pg = await (await browser.newContext({ viewport: { width, height: 860 }, colorScheme: scheme, deviceScaleFactor: 2, ...(ua ? { userAgent: ua } : {}) })).newPage();
    pg.setDefaultTimeout(30000); pg.on('pageerror', e => errs.push(e.message));
    await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(900); await pg.evaluate(id => openChat(id), chat); await pg.waitForSelector('.part-files'); return pg;
  };
  const drawn = pg => pg.waitForFunction(() => document.querySelector('.p3-foot') || document.querySelector('.p3 .bad')).then(() => pg.waitForTimeout(700));
  // The picture's colours, counted: how much is the part, and how much of it is blue, orange (the scan over it), green and yellow to red.
  const look = pg => pg.evaluate(() => {
    const me = Part3D.now(); me.paint(); const gl = me.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, a = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
    const r = { all: 0, blue: 0, warm: 0, green: 0, sum: 0 }; let minX = w, maxX = 0;
    for (let i = 0; i < a.length; i += 4) { if (a[i + 3] < 200) continue; r.all++; r.sum = (r.sum * 31 + a[i] + a[i + 1] * 3) >>> 0; const x = (i / 4) % w; if (x < minX) minX = x; if (x > maxX) maxX = x; if (a[i + 2] > a[i] + 20) r.blue++; else if (a[i] > a[i + 2] + 20 && a[i] > a[i + 1]) r.warm++; else if (a[i + 1] > a[i] + 20) r.green++; }
    return { ...r, share: r.all / (w * h), wide: (maxX - minX) / w };
  });

  const pg = await open('light');
  check(await pg.locator('#part-btn').isVisible(), 'the 3D button shows in a chat with a part');
  check(await pg.locator('.part-files button').first().innerText() === 'View in 3D' && await pg.locator('.step .open-part').count() === 1, 'View in 3D stands with the finished part and on the comparison');
  await pg.click('.part-files button:first-child'); await drawn(pg);
  check(await pg.locator('.p3-seg button').count() === 4, 'the part comes with the scan it was built from');
  const both = await look(pg);
  check(both.share > 0.1 && both.warm > 500 && both.blue > 0.5 * both.all, `blue where part and scan agree, orange where the scan stands out (${Math.round(both.share * 100)} % of the picture)`);
  await pg.screenshot({ path: path.join(OUT, 'both_light.png') });
  await pg.click('.p3-seg >> text=CAD'); const cad = await look(pg); check(cad.warm === 0 && cad.blue > 0.8 * cad.all, 'CAD shows only the part');
  await pg.click('.p3-seg >> text=Scan'); const scan = await look(pg); check(scan.blue === 0 && scan.warm < 0.02 * scan.all, 'Scan shows only the scan');
  await pg.click('.p3-seg >> text=Difference'); const diff = await look(pg); check(diff.green > 0.5 * diff.all && diff.warm > 500 && await pg.locator('.p3-legend').isVisible(), 'Difference colours what is off, with its legend');
  await pg.screenshot({ path: path.join(OUT, 'difference_light.png') });

  await pg.click('.p3-seg >> text=CAD'); const c = await pg.locator('.p3-canvas').boundingBox(), x = c.x + c.width / 2, y = c.y + c.height / 2;
  const before = await look(pg); await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x + 120, y + 30, { steps: 5 }); await pg.mouse.up();
  check((await look(pg)).sum !== before.sum && await pg.locator('.p3-views [aria-pressed=true]').count() === 0, 'dragging turns it');
  for (const side of ['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom', '3D']) { await pg.click(`.p3-views >> text="${side}"`); const s = await look(pg); check(s.share > 0.05 && s.wide > 0.3 && s.wide < 0.99, `${side}: fits the picture (${Math.round(s.wide * 100)} % of its width)`); }
  const small = await look(pg); await pg.mouse.move(x, y); await pg.mouse.wheel(0, -400); const big = await look(pg); check(big.all > small.all * 1.2, 'scrolling zooms in');
  await pg.keyboard.press('Tab'); await pg.focus('.p3-canvas'); await pg.keyboard.press('0'); check(Math.abs((await look(pg)).all / small.all - 1) < 0.02, '0 fits it again');
  await pg.keyboard.press('ArrowLeft'); check((await look(pg)).sum !== small.sum, 'the arrow keys turn it');
  await pg.click('#panel-reload'); await drawn(pg); check(await pg.locator('.p3-seg [aria-pressed=true]').innerText() === 'CAD', 'Reload keeps what was chosen');
  const gone = await pg.evaluate(() => { const gl = Part3D.now().gl; closePanel(); return gl.isContextLost() && !Part3D.now(); });
  check(gone && await pg.locator('#panel').isHidden(), 'closing gives the graphics memory back');

  await pg.click('.msg.user .file'); await drawn(pg); check(await pg.locator('.p3-seg').count() === 0 && (await look(pg)).share > 0.05, 'a click on the attached scan shows the scan alone');
  await pg.click('.step .open-part'); await drawn(pg); check(await pg.locator('.p3-seg').count() === 1, 'the comparison opens part and scan');
  await pg.click('#part-btn'); check(await pg.locator('#panel').isHidden(), 'the 3D button closes it');
  await pg.click('#part-btn'); await drawn(pg); check((await pg.locator('#panel-title').innerText()) === 'bracket-levels.step', 'and opens the finished part');
  await pg.evaluate(id => openChat(id), plain); await pg.waitForTimeout(500); check(await pg.locator('#panel').isHidden() && await pg.locator('#part-btn').isHidden(), 'another chat: closed, and no 3D button');
  await pg.evaluate(id => openChat(id), chat); await pg.waitForTimeout(500); await pg.evaluate(() => Part3D.show('loose.step')); await pg.waitForSelector('.p3 .bad'); check(/CadQuery/.test(await pg.locator('.p3 .bad').innerText()), 'a STEP file without CadQuery says what is needed');
  await pg.evaluate(() => Part3D.show('nothing.stl')); await pg.waitForFunction(() => /not found/.test((document.querySelector('.p3 .bad') || {}).textContent)); check(true, 'a missing file says so');
  await pg.context().close();

  for (const [name, scheme, ua, width] of [['both_dark', 'dark'], ['windows_light', 'light', WIN], ['windows_dark', 'dark', WIN], ['narrow_light', 'light', '', 1020]]) {
    const q = await open(scheme, ua, width); await q.click('.part-files button:first-child'); await drawn(q);
    if (name === 'windows_dark') await q.click('.p3-seg >> text=Difference');
    if (name === 'windows_light') await q.click('.p3-seg >> text=CAD');
    await q.waitForTimeout(400); await q.screenshot({ path: path.join(OUT, `${name}.png`) });
    check(await q.evaluate(() => { const p = document.getElementById('panel').getBoundingClientRect(); return [...document.querySelectorAll('.p3-bar *')].every(e => { const r = e.getBoundingClientRect(); return !r.width || r.right <= p.right + 1 && r.left >= p.left - 1; }); }), `${name}: nothing sticks out of the panel`);
    await q.context().close();
  }
  check(!errs.length, `no errors in the page ${errs.slice(0, 3).join(' | ')}`);
  await browser.close();
})().catch(e => { console.log('FAIL', e.message); bad++; }).finally(() => { core.kill(); console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0); });
