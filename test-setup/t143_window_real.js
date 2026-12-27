// 2.143 on a real Windows 11 PC: the 3D viewer in the real window.ps1 with the real graphics card, and a test Core of its own.
//   node t143_window_real.js scan.stl part.stl [part.step] [python with CadQuery]
// Prints the graphics card, load and drawing times and errors; pictures go to t143-data/shots. Never touches the installed
// Oakbloom: own port (3443), own data and Parts folder (t143-data). Closes what it started; KEEP=1 leaves the window open.
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const [scan, part, step, python] = process.argv.slice(2), port = 3443, dbg = port + 1, root = path.join(__dirname, 't143-data'), key = 'a'.repeat(64), P = f => path.join(root, 'parts', f);
const sleep = ms => new Promise(r => setTimeout(r, ms)), base = path.join(process.env.LOCALAPPDATA || '', 'Oakbloom2', 'webview2');
const lib = process.env.OAK_WV2 || path.join(base, (fs.existsSync(base) ? fs.readdirSync(base) : [''])[0]);
fs.rmSync(root, { recursive: true, force: true }); for (const d of ['data', 'parts', 'shots', 'logs']) fs.mkdirSync(path.join(root, d), { recursive: true });
fs.copyFileSync(scan, P('bracket.stl')); fs.copyFileSync(part, P('bracket-levels.stl')); fs.writeFileSync(P('bracket-levels.step'), 'stands for the STEP file'); if (step) fs.copyFileSync(step, P('own.step'));
fs.writeFileSync(path.join(root, 'data', 'settings.json'), JSON.stringify({ welcomed: true, windowBackdrop: 'mica', connectors: python ? [{ id: 'cadq', name: 'CadQuery', enabled: true, command: python, args: [path.join(__dirname, '../app/core/cad/oak_cq.py')] }] : [] }));
const chat = (() => {
  const s = require('../app/core/lib/store').open(path.join(root, 'data')), id = s.createChat('Bracket from a scan').id;
  s.addMessage(id, 'user', 'Make a CAD part from this scan', { files: [{ name: 'bracket.stl', text: '' }, ...(step ? [{ name: 'own.step', text: '' }] : [])] });
  s.addMessage(id, 'assistant', 'The bracket is built as a STEP file.', { partFiles: ['bracket-levels.step'] }); return id;
})();
const log = fs.openSync(path.join(root, 'core.log'), 'w'), kids = [];
const env = { ...process.env, OAK_DATA: path.join(root, 'data'), OAK_PARTS: path.join(root, 'parts'), OAK_PORT: String(port), OAK_TOKEN: key, OAK_ENGINE_URL: 'http://127.0.0.1:9', OAK_IDLE_MS: '99999999' };
const run = (cmd, args) => { const k = spawn(cmd, args, { env, stdio: ['ignore', log, log], windowsHide: true }); kids.push(k); return k; };
const stop = () => { for (const k of kids) try { k.kill(); } catch {} process.exit(); };
process.on('SIGINT', stop);
(async () => {
  run(process.execPath, [path.join(__dirname, '../app/core/core.js')]);
  for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)) break; }
  run('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.join(__dirname, '../app/core/window.ps1'), '-Url', `http://127.0.0.1:${port}/#k=${key}`, '-Lib', lib, '-Root', root, '-DebugPort', String(dbg)]).on('exit', c => { console.log(`window closed (${c})`); stop(); });
  let t = null; for (let i = 0; i < 80 && !t; i++) { await sleep(250); t = await fetch(`http://127.0.0.1:${dbg}/json`).then(r => r.json(), () => []).then(l => l.find(x => x.type === 'page' && x.url.includes(`:${port}/`))); }
  if (!t) { console.log('The window did not open; see t143-data/logs/window.log'); return stop(); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let id = 0; const waits = new Map(), errors = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text); if (waits.has(m.id)) { waits.get(m.id)(m.result || m); waits.delete(m.id); } };
  const cdp = (method, params = {}) => new Promise(res => { waits.set(++id, res); ws.send(JSON.stringify({ id, method, params })); });
  const js = async x => { const r = await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); return r.result ? r.result.value : JSON.stringify(r); };
  const shot = async n => { await sleep(600); const r = await cdp('Page.captureScreenshot', { format: 'png' }); if (r.data) fs.writeFileSync(path.join(root, 'shots', `${n}.png`), Buffer.from(r.data, 'base64')); else console.log('no picture', JSON.stringify(r).slice(0, 200)); };
  const show = async what => { const t0 = Date.now(); await js(what); for (let i = 0; i < 600; i++) { await sleep(50); const s = await js("document.querySelector('.p3 .bad') ? 'FAILED: ' + document.querySelector('.p3 .bad').textContent : document.querySelector('.p3-foot') ? 'ok' : ''"); if (s) return `${s}, ${Date.now() - t0} ms`; } return 'NOT FINISHED'; };
  await cdp('Runtime.enable'); await sleep(1500); await js(`openChat(${JSON.stringify(chat)})`); await sleep(1000);
  console.log('part with its scan:', await show("document.querySelector('.part-files button').click()"));
  console.log('graphics card:', await js("(() => { const g = Part3D.now().gl, x = g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); })()"));
  await shot('both');
  // One picture for each of 60 small turns, waiting until the card has drawn it (reading a pixel back).
  const speed = "(() => { const m = Part3D.now(), p = new Uint8Array(4); const one = () => { m.paint(); m.gl.readPixels(0, 0, 1, 1, m.gl.RGBA, m.gl.UNSIGNED_BYTE, p); }; one(); const t = performance.now(); for (let i = 0; i < 60; i++) { m.view.yaw += 0.02; one(); } return ((performance.now() - t) / 60).toFixed(1) + ' ms a picture, ' + m.gl.drawingBufferWidth + ' x ' + m.gl.drawingBufferHeight + ', gl error ' + m.gl.getError(); })()";
  console.log('turning, both:', await js(speed));
  for (const m of ['CAD', 'Scan', 'Difference']) { await js(`[...document.querySelectorAll('.p3-seg button')].find(b => b.textContent === '${m}').click()`); await shot(m.toLowerCase()); }
  // Real mouse input through the window: drag, then scroll.
  const box = JSON.parse(await js("JSON.stringify((r => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector('.p3-canvas').getBoundingClientRect()))")), v0 = await js('JSON.stringify(Part3D.now().view)');
  const mouse = (type, x, y, more = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, ...more });
  await mouse('mousePressed', ...box, { button: 'left', buttons: 1, clickCount: 1 }); await mouse('mouseMoved', box[0] + 120, box[1] + 40, { button: 'left', buttons: 1 }); await mouse('mouseReleased', box[0] + 120, box[1] + 40, { button: 'left', clickCount: 1 });
  const v1 = await js('JSON.stringify(Part3D.now().view)'); await mouse('mouseWheel', ...box, { deltaX: 0, deltaY: -300 }); await sleep(300); const v2 = await js('JSON.stringify(Part3D.now().view)');
  console.log('drag turns:', v0 !== v1, '| wheel zooms:', JSON.parse(v2).zoom > JSON.parse(v1).zoom); await shot('turned');
  await js("document.documentElement.dataset.theme === 'dark' || document.getElementById('theme').click()"); await sleep(500); console.log('theme now:', await js("document.documentElement.dataset.theme || 'as Windows'")); await shot('other-theme');
  console.log('closing frees the card:', await js('(() => { const g = Part3D.now().gl; closePanel(); return g.isContextLost(); })()'));
  console.log('scan alone:', await show("document.querySelector('.msg.user .file').click()"));
  if (step) { console.log('own STEP file:', await show("Part3D.show('own.step')")); await shot('own-step'); }
  console.log('errors in the page:', errors.length ? errors.join(' | ') : 'none');
  if (!process.env.KEEP) { await cdp('Browser.close'); await sleep(1500); stop(); }
})();
