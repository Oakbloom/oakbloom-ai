// Oakbloom Core - looks at a web page the model made: opens it in a hidden browser (Edge, Chrome or Brave,
// with a fresh empty profile), optionally presses keys or clicks, and returns a screenshot together with the
// page's JavaScript errors and console messages. Talks to the browser over the DevTools protocol with Node's
// built-in WebSocket, so no extra programs are needed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');

// 2.180.1: 3D pages (WebGL) in a hidden browser. Where it gets no graphics card, Chrome no longer draws with the processor
// unless asked to, and every 3D page failed. The pages are the model's own, on this computer.
const SOFT_3D = '--enable-unsafe-swiftshader';
// 2.209: Edge signs a new profile in with the account Windows is signed in with (its policy ImplicitSignInEnabled is on when not set), and a
// hidden browser that only looks at pages has no business with it. --disable-sync alone stops the syncing, not the sign-in. Other browsers do
// not know these names. Of two --disable-features on one command line only the last counts: add to this one.
const NO_SIGN_IN = '--disable-features=msImplicitSignin,msForceBrowserSignIn';

// 2.221: On Windows, Edge, Chrome and Brave find out if the user's Windows password is blank by trying to sign in with an empty one, and keep the
// answer in the profile's "Local State" (Chromium: CheckBlankPasswordWithPrefs). In a new profile every start is one failed sign-in, and ten of
// them within ten minutes of each other lock the user's Windows account. So the answer is there before the browser starts: not blank, and asked
// later than any change of the password (microseconds since 1601, written as text). Nothing that a hidden browser does depends on it.
function noPasswordTry(profileDir, win = process.platform === 'win32') {
  if (!win) return;
  const file = path.join(profileDir, 'Local State'); let state = {};
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* a new profile */ }
  if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
  const inTenYears = (BigInt(Date.now()) + 11644473600000n + 315360000000n) * 1000n;
  state.password_manager = { ...state.password_manager, os_password_blank: false, os_password_last_changed: String(inTenYears) };
  fs.mkdirSync(profileDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(state));
}

// The same for the Playwright connector: with --isolated it makes the new profile itself, so on Windows it is given one that is as empty but has the
// answer, for as long as the connector runs. Also for a connector that was added before 2.221. Returns null, or { args, dir }.
function connectorProfile(args, { win = process.platform === 'win32', tmp = os.tmpdir() } = {}) {
  const at = args.indexOf('--isolated');
  if (!win || at < 0 || !args.some(a => /^@playwright\/mcp(@|$)/.test(a)) || args.some(a => /^--user-data-dir\b/.test(a))) return null;
  const dir = fs.mkdtempSync(path.join(tmp, `oakbloom-connector-${process.pid}-`));
  noPasswordTry(dir, true);
  return { args: [...args.slice(0, at), '--user-data-dir', dir, ...args.slice(at + 1)], dir };
}

function browserPath() {
  if (process.env.OAK_BROWSER) return process.env.OAK_BROWSER;
  const pf = process.env.ProgramFiles || 'C:\\Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const la = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const list = process.platform === 'win32' ? [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(la, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), path.join(la, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    path.join(la, 'Chromium', 'Application', 'chrome.exe'), path.join(pf, 'Chromium', 'Application', 'chrome.exe'),
  ] : ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/brave-browser'];   // Fedora names too (dnf: chromium, google-chrome-stable, brave-browser)
  return list.find(p => fs.existsSync(p)) || null;
}

// Key names the model can use -> DevTools key events.
const KEYS = {
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' }, Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 }, Tab: { key: 'Tab', code: 'Tab', vk: 9 }, Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 }, ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 }, ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
};
function keyInfo(name) {
  const n = String(name || '').trim().replace(/^(?:Key(?=[A-Z]$)|Digit(?=\d$))/, '');   // KeyX, Digit1: the names a page's code uses
  const alias = { ' ': 'Space', space: 'Space', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', enter: 'Enter', return: 'Enter', esc: 'Escape' }[n.toLowerCase()];
  if (KEYS[n] || KEYS[alias]) return KEYS[n] || KEYS[alias];
  if (/^[a-z0-9]$/i.test(n)) { const c = n.toLowerCase(); return { key: c, code: /\d/.test(c) ? `Digit${c}` : `Key${c.toUpperCase()}`, vk: c.toUpperCase().charCodeAt(0), text: c }; }
  if ([...n].length === 1) return { key: n, code: '', vk: { '+': 187, '=': 187, '-': 189, ',': 188, '.': 190, '/': 191, '*': 106 }[n] || 0, text: n };   // 2.215: + and = on a calculator were not pressed
  return null;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Is every point of this picture the same colour (a page that shows nothing)? Chrome's PNG: 8 bits, RGB or RGBA, not interlaced.
function oneColour(png) {
  const zlib = require('node:zlib'); let at = 8, w = 0, n = 0; const parts = [];
  while (at + 8 <= png.length) {
    const len = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8), d = png.subarray(at + 8, at + 8 + len); at += 12 + len;
    if (type === 'IHDR') { w = d.readUInt32BE(0); n = d[8] === 8 && !d[12] ? { 2: 3, 6: 4 }[d[9]] : 0; if (!n) return false; }
    if (type === 'IDAT') parts.push(d);
  }
  if (!n) return false;
  const b = zlib.inflateSync(Buffer.concat(parts)), row = w * n; let up = Buffer.alloc(row), first = null;
  for (let o = 0; o + row < b.length; o += row + 1) {
    const f = b[o], l = Buffer.from(b.subarray(o + 1, o + 1 + row));
    for (let i = 0; i < row; i++) {
      const a = i >= n ? l[i - n] : 0, u = up[i], c = i >= n ? up[i - n] : 0;
      if (f === 1) l[i] += a; else if (f === 2) l[i] += u; else if (f === 3) l[i] += (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); l[i] += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
    }
    if (!first) first = Buffer.from(l.subarray(0, n));
    for (let i = 0; i < row; i++) if (l[i] !== first[i % n]) return false;
    up = l;
  }
  return !!first;
}

// fence (lib/ownpages.js): { mayRead, port }: which files the page may open, and the proxy all its traffic goes through.
// What to click, in order: true, "text", "x,y", [x, y], a list of these, or texts with ; between them.
function clickSteps(click) {
  if (typeof click === 'string' && /^\s*\[\s*["[]/.test(click)) { try { click = JSON.parse(click); } catch { /* a text after all */ } }
  const pair = c => Array.isArray(c) && c.length === 2 && c.every(n => typeof n !== 'boolean' && String(n).trim() !== '' && Number.isFinite(Number(n)));
  const all = !click ? [] : pair(click) ? [click] : Array.isArray(click) ? click : typeof click === 'string' ? click.split(/\s*[;\n]\s*/).flatMap(c => { const m = /^(.*[^\s,].*?)\s*,\s*(\d{1,4}\s*,\s*\d{1,4})$/.exec(c); return m && !/^\[/.test(c) ? [m[1], m[2]] : [c]; }) : [click];   // "7, 527, 344" (seen): the button 7, then that point
  return all.filter(c => c && (typeof c !== 'string' || c.trim())).slice(0, 40);
}
// Is a text field in use on the page? (2.215)
const FIELD = `(e => !!e && (e.isContentEditable || e.tagName === 'TEXTAREA' || e.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(e.type)))`;

// 2.206: a page can look right while every button on it fails (seen: a times tables page, where each table to choose threw an error, and the
// look said "errors: none"). So after the screenshot the page's own buttons are pressed, the ones that just appeared first, until one fails.
// Only in the hidden browser, with an empty profile, and not on a server's page, where a button may change something real.
const PRESS_MAX = 12;
const PRESS = `(() => {
  const w = window.__oakPress || (window.__oakPress = { done: new Set(), known: new Set() });
  window.alert = window.print = () => {}; window.confirm = () => true; window.prompt = () => null; window.open = () => null;
  const all = [...document.querySelectorAll('button, input[type=button], [role=button], [onclick]')].filter(e => { const b = e.getBoundingClientRect(), st = getComputedStyle(e);
    return b.width > 1 && b.height > 1 && st.visibility !== 'hidden' && !e.disabled && !e.closest('a[href]') && !(e.form && (e.type === 'submit' || e.type === 'reset')); });
  const name = e => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || e.id || e.tagName).trim().replace(/\\s+/g, ' ').slice(0, 30), key = e => name(e) + '|' + (e.getAttribute('onclick') || e.id || e.className);
  const left = all.filter(e => !w.done.has(key(e))), e = left.find(x => !w.known.has(key(x))) || left[0];
  for (const x of all) w.known.add(key(x));
  if (!e) return null;
  w.done.add(key(e)); const n = name(e); e.click(); return n;
})()`;

async function look({ file, url, press = false, keys = [], click = false, wait = 1.5, width = 960, height = 720, profileDir, fence = null }, signal) {
  const exe = browserPath();
  if (!exe) throw new Error('No Edge, Chrome or Brave was found to look at the page with.');
  const target = url || require('node:url').pathToFileURL(file).href;
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  noPasswordTry(profileDir);
  const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', NO_SIGN_IN, '--disable-background-networking', '--mute-audio', SOFT_3D, '--hide-scrollbars', `--window-size=${width},${height}`,
    // "<-loopback>": this computer's own addresses go through the proxy too, not around it.
    ...(fence ? [`--proxy-server=http://127.0.0.1:${fence.port}`, '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-component-update'] : []), 'about:blank'];
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0) args.unshift('--no-sandbox');   // test machines only
  const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let ws = null, noStart = null, said = '';
  child.on('error', e => { noStart = e; });
  // What it says when it gives up (no sandbox, a missing library) is the reason the user and the model need.
  child.stderr.on('data', d => { said = (said + d).slice(-4000); }); child.stderr.on('error', () => {});
  child.on('exit', (code, sig) => { if (code || sig) noStart = noStart || new Error((said.split('\n').filter(l => /FATAL|error while loading/i.test(l)).pop() || `it ended with ${sig || 'code ' + code}`).trim().slice(0, 300)); });
  const kill = () => { try { child.stderr.destroy(); } catch {} try { if (ws) ws.close(); } catch {} if (!child.pid) return; if (process.platform === 'win32') execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], () => {}); else try { child.kill('SIGKILL'); } catch {} };
  const onAbort = () => kill();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    // The browser writes its DevTools port into the profile folder.
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    let info = null;
    for (let i = 0; i < 150 && !info; i++) {
      if (signal && signal.aborted) throw new Error('stopped');
      if (noStart) throw new Error(`The browser could not start: ${noStart.message}`);
      try { const [port, p] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/); if (port && p) info = { port, p }; } catch {}
      if (!info) await sleep(100);
    }
    if (!info) throw new Error('The browser did not start.');
    ws = new WebSocket(`ws://127.0.0.1:${info.port}${info.p}`);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('Could not connect to the browser.')); });
    let next = 1; const waiting = new Map(); const handlers = [];
    ws.onmessage = ev => {
      const m = JSON.parse(String(ev.data));
      if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
      else if (m.method) for (const h of handlers) h(m);
    };
    const gone = () => new Error(signal && signal.aborted ? 'stopped' : 'the browser closed');
    ws.onclose = () => { for (const w of waiting.values()) w.reject(gone()); waiting.clear(); };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      if (ws.readyState !== 1) return reject(gone());
      const id = next++; waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); reject(new Error(`${method} timed out`)); } }, 20000);
    });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    const errors = [], logs = []; let pressing = '', broke = '', tried = 0;
    let loaded = false;
    handlers.push(m => {
      if (m.sessionId !== sessionId || (pressing && m.method !== 'Runtime.exceptionThrown' && m.method !== 'Fetch.requestPaused')) return;
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails || {};
        const where = d.url ? ` (${path.basename(String(d.url).split('?')[0])}:${(d.lineNumber || 0) + 1})` : (d.lineNumber != null ? ` (line ${d.lineNumber + 1})` : '');
        const e = `${(d.exception && (d.exception.description || d.exception.value)) || d.text || 'Error'}`.split('\n')[0] + where;
        if (pressing) broke = broke || `pressing "${pressing}": ${e}`; else errors.push(e);
      } else if (m.method === 'Runtime.consoleAPICalled') {
        const text = (m.params.args || []).map(a => a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : (a.description || a.type)).join(' ');
        (m.params.type === 'error' ? errors : logs).push(`${m.params.type === 'error' ? 'console.error: ' : ''}${text}`.slice(0, 300));
      } else if (m.method === 'Fetch.requestPaused') {
        let ok = false; try { ok = fence.mayRead(require('node:url').fileURLToPath(m.params.request.url)); } catch { /* not a file's address */ }
        s(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: m.params.requestId, ...(ok ? {} : { errorReason: 'AccessDenied' }) }).catch(() => {});
      } else if (m.method === 'Log.entryAdded' && m.params.entry && m.params.entry.level === 'error') {
        if (/\/favicon\.ico$/.test(m.params.entry.url || '')) return;                               // asked for by the browser, not by the page
        errors.push(`${m.params.entry.text}${m.params.entry.url ? ` (${path.basename(m.params.entry.url)})` : ''}`.slice(0, 300));
      } else if (m.method === 'Page.loadEventFired') loaded = true;
    });
    await s('Runtime.enable'); await s('Log.enable'); await s('Page.enable');
    if (fence) await s('Fetch.enable', { patterns: [{ urlPattern: 'file://*' }] });
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const went = await s('Page.navigate', { url: target });
    if (fence && went && went.errorText) throw new Error(`it could not be opened (${went.errorText})`);
    for (let i = 0; i < 100 && !loaded && ws.readyState === 1; i++) await sleep(100);
    const until = Date.now() + Math.min(10, Math.max(0.2, Number(wait) || 1.5)) * 1000;
    while (Date.now() < until && ws.readyState === 1) await sleep(Math.min(200, until - Date.now()));   // not after Stop
    const did = []; let clicked = null, missed = '';
    const value = expression => s('Runtime.evaluate', { returnByValue: true, expression }).then(r => r.result.value).catch(() => null);
    const inField = () => value(`${FIELD}(document.activeElement)`);
    const key = async i => { await s('Input.dispatchKeyEvent', { type: 'keyDown', key: i.key, code: i.code, windowsVirtualKeyCode: i.vk, ...(i.text ? { text: i.text } : {}) }); await s('Input.dispatchKeyEvent', { type: 'keyUp', key: i.key, code: i.code, windowsVirtualKeyCode: i.vk }); };
    let typed = '';
    const wrote = () => { if (typed) did.push(`wrote "${typed}" in the field`); typed = ''; };
    // 2.206: several clicks in one look ("Play; Easy; OK"): a quiz behind a start menu took 8 looks, one for each click.
    for (const step of clickSteps(click)) {
      let click = step;
      // true = the middle of the page; [x, y] = a point in the screenshot; "text" = the button or link with that text.
      let x = width / 2, y = height / 2;
      const xy = typeof click === 'string' && /^\s*\[?\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]?\s*$/.exec(click);
      if (xy) click = [Number(xy[1]), Number(xy[2])];
      if (typeof click === 'string' && /^(center|centre|middle|true)$/i.test(click.trim())) click = true;
      if (Array.isArray(click) && click.length === 2 && click.every(n => Number.isFinite(Number(n)))) { x = Number(click[0]); y = Number(click[1]); clicked = `at ${Math.round(x)}, ${Math.round(y)}`; }
      else if (typeof click === 'string' && click.trim()) {
        const want = click.trim().toLowerCase();
        // 2.215: text for the field that was clicked just before (seen: click "200,145; L; a; x", where "L" went to the first thing with an l in it)
        if (did.length && await inField() && !await value(`(want => [...document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button], label, summary')].some(e => { const t = (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').trim().toLowerCase(); return e.getClientRects().length && (t === want || want.length > 2 && t.includes(want)); }))(${JSON.stringify(want)})`)) {
          const i = keyInfo(click);
          if (i && i.key.length > 1) { wrote(); await key(i); did.push(`pressed ${click.trim()}`); } else { const w = /^space$/i.test(click.trim()) ? ' ' : click; await s('Input.insertText', { text: w }); typed += w; }
          await sleep(120); continue;
        }
        const r = await s('Runtime.evaluate', { returnByValue: true, expression: `(() => {
          const want = ${JSON.stringify(want)};
          const vis = e => { const b = e.getBoundingClientRect(); const st = getComputedStyle(e); return b.width > 0 && b.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
          const txt = e => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').trim().toLowerCase();
          const all = [...document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button], [onclick], label, summary, li, div, span, p, h1, h2, h3, canvas')].filter(vis);
          const named = e => [e.placeholder, e.getAttribute('aria-label'), e.name, e.id].map(x => String(x || '').trim().toLowerCase()).filter(Boolean);
          const fields = [...document.querySelectorAll('input, textarea, select')].filter(vis);
          const hit = all.find(e => txt(e) === want) || fields.find(e => named(e).includes(want)) || all.filter(e => txt(e).includes(want)).sort((a, b) => txt(a).length - txt(b).length)[0] || fields.find(e => named(e).some(n => n.includes(want)));
          if (!hit) return null;
          hit.scrollIntoView({ block: 'center' });
          const b = hit.getBoundingClientRect();
          return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
        })()` }).then(r => r.result.value).catch(() => null);
        if (!r) clicked = `nothing with the text "${click}" was found, so nothing was clicked`;
        else { x = r.x; y = r.y; clicked = `on "${click}"`; }
      } else clicked = 'in the middle of the page';
      if (!/^nothing/.test(clicked)) {
        await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        for (const type of ['mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        await sleep(400); wrote(); did.push(clicked);
      } else { missed = clicked; break; }
    }
    wrote();
    clicked = did.length ? did.join(', then ') : missed || null;
    const pressed = [], unknown = []; let lost = 0;
    for (const k of (Array.isArray(keys) ? keys : []).slice(0, 30)) {
      const info2 = keyInfo(k);
      const field = (!info2 || /^[a-z]$/.test(info2.text || '')) && await inField();
      if (!info2) { if (field && String(k).trim()) { await s('Input.insertText', { text: String(k) }); pressed.push(String(k)); await sleep(250); } else unknown.push(String(k)); continue; }
      await key(info2);
      if (/^[a-z]$/.test(info2.text || '') && !field) lost++;
      pressed.push(String(k));
      await sleep(250);
    }
    if (pressed.length) await sleep(700);
    // Letters that no field took, on a page with a field: said with what to click (seen: a search tried three times)
    const field = lost > 1 && await value(`(() => { const e = [...document.querySelectorAll('input, textarea')].find(e => ${FIELD}(e) && e.getClientRects().length); return e ? e.placeholder || e.getAttribute('aria-label') || e.id || 'x,y' : ''; })()`);
    const title = await s('Runtime.evaluate', { expression: 'document.title', returnByValue: true }).then(r => r.result.value || '').catch(() => '');
    // Only when the page itself complained: is it the page, or has this browser no WebGL at all?
    const noWebgl = errors.some(e => /webgl/i.test(e)) && await s('Runtime.evaluate', { expression: "!document.createElement('canvas').getContext('webgl')", returnByValue: true }).then(r => r.result.value === true).catch(() => false);
    const shot = await s('Page.captureScreenshot', { format: 'png' });
    if (press && !errors.length) {
      pressing = 'a button';
      for (; tried < PRESS_MAX && !broke; tried++) {
        // Its name comes back after the error, so the error waits for it.
        const n = await s('Runtime.evaluate', { returnByValue: true, timeout: 3000, expression: PRESS }).then(r => r.result.value, e => { if (/terminated/i.test(e.message)) broke = broke || 'pressing a button makes the page hang: it does not come back within 3 seconds'; return null; });
        if (!n) break;
        await sleep(120); if (broke) broke = broke.replace('"a button"', () => `"${n}"`);
      }
      if (broke) errors.push(broke);
    }
    try { await send('Browser.close'); } catch {}
    return { png: Buffer.from(shot.data, 'base64'), errors: [...new Set(errors)].slice(0, 20), logs: logs.slice(-20), title, pressed, unknown, loaded, clicked, missed, noWebgl, tried, field: field || '' };
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    kill();
    setTimeout(() => fs.rm(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 }, () => {}), 1500);     // Windows: a file may be held a little longer
  }
}
// 2.209: profiles of hidden browsers that were left behind (a file was still held, Oakbloom was closed at that moment). Until 2.208 Edge could have
// put the user's Windows account in them. Only folders of Oakbloom's own names: the looks' in the temporary folder, and the ones in its data folder
// from a tool that is gone since 2.51, each only when it is a browser's profile ("Local State").
function sweepProfiles(dataDir, { tmp = os.tmpdir(), now = Date.now() } = {}) {
  const ls = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(d, e.name)); } catch { return []; } };
  const old = (p, min = 15) => { try { return now - fs.statSync(p).mtimeMs > min * 60000; } catch { return false; } }, all = [
    ...ls(tmp).filter(p => /^oakbloom-look-\d+-\d+$/.test(path.basename(p)) && old(p)),
    // 2.221: a connector's, when Oakbloom was closed hard: not this Oakbloom's own, and a day old, because another one may still use it.
    ...ls(tmp).filter(p => { const m = /^oakbloom-connector-(\d+)-\w+$/.exec(path.basename(p)); return m && Number(m[1]) !== process.pid && old(p, 24 * 60); }),
    ...(dataDir ? ls(path.join(dataDir, 'pages')).filter(p => fs.existsSync(path.join(p, 'Local State')) && old(p)) : [])];
  let gone = 0; for (const p of all) try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); gone++; } catch { /* next time */ }
  if (gone) console.log(`[look] ${gone} left browser profile${gone === 1 ? '' : 's'} removed`);
  return gone;
}

module.exports = { sweepProfiles, look, browserPath, keyInfo, SOFT_3D, NO_SIGN_IN, noPasswordTry, connectorProfile, oneColour };

// ---------- the tool the model uses ----------
const DEF = { type: 'function', function: { name: 'look_at_page',
  description: 'Look at a web page (.html) or drawing (.svg) from the workspace in a hidden browser: returns a screenshot (960×720), its JavaScript errors and console messages. ' +
    'For a game, press keys and click to see that it reacts.',
  parameters: { type: 'object', properties: {
    file: { type: 'string', description: 'e.g. "snake.html" or "heat-pump.svg"' },
    keys: { type: 'array', items: { type: 'string' }, description: 'Keys to press in order: Space, Enter, Escape, ArrowUp/Down/Left/Right, letters, digits' },
    click: { type: 'string', description: 'Before the keys: the text of a button or link ("Play"), "x,y" in the screenshot, or "center"; several in order: "Play; Easy"' },
    wait_seconds: { type: 'number', description: 'Wait after loading before looking (default 1.5)' },
  }, required: ['file'] } } };

// fullPath: the file on Windows (a normal path or \\wsl.localhost\...). Returns a tool result with the
// screenshot as result.image (PNG bytes); the agent shows it to the model and in the chat.
// own: a page on the computer itself: { url, fence } (fullPath or url).
// 2.206: the same page again and again, unchanged and without an error (seen: 7 looks at a quiz whose questions are drawn anew each time).
const clean = new Map();
function cleanLooks(file, bad) {
  let print = ''; try { const st = fs.statSync(file); print = `${st.mtimeMs}|${st.size}`; } catch { return 0; }
  const was = clean.get(file), n = bad ? 0 : was && was.print === print ? was.n + 1 : 1;
  clean.delete(file); clean.set(file, { print, n }); if (clean.size > 50) clean.delete(clean.keys().next().value);
  return n;
}
async function lookTool(args, fullPath, signal, own = null) {
  // 2.209: a picture it made itself (a QR code, a chart) can be looked at too; no browser is needed for that.
  if (!(own && own.url) && fullPath && /\.png$/i.test(String(args.file || ''))) {
    let png = null; try { if (fs.statSync(fullPath).size < 8e6) png = fs.readFileSync(fullPath); } catch { return { ok: false, text: `Error: there is no file ${args.file}.`, summary: 'not found', sources: [] }; }
    if (png && png.length > 24 && png.readUInt32BE(0) === 0x89504e47) return { ok: true, text: `The picture ${args.file} follows (${png.readUInt32BE(16)}×${png.readUInt32BE(20)}).`, summary: 'looked at the picture', image: png, sources: [] };
  }
  // The other kinds the browser opens by itself (seen: a page built around a .jpg only to look at it).
  if (!(own && own.url) && fullPath && /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(String(args.file || ''))) {
    if (!fs.existsSync(fullPath)) return { ok: false, text: `Error: there is no file ${args.file}.`, summary: 'not found', sources: [] };
    let head = ''; try { const h = fs.openSync(fullPath, 'r'), b = Buffer.alloc(12); fs.readSync(h, b, 0, 12, 0); fs.closeSync(h); head = b.toString('latin1'); } catch { /* says below that it is none */ }
    if (!/^(?:\x89PNG|\xff\xd8\xff|GIF8|BM|RIFF[^]{4}WEBP|[^]{4}ftypavi[fs])/.test(head)) return { ok: false, text: `Error: ${args.file} is not a picture, whatever its name says.`, summary: 'not a picture', sources: [] };
    const dir = path.join(os.tmpdir(), `oakbloom-look-${process.pid}-${Date.now()}`);
    try { const r = await look({ file: fullPath, wait: 0.3, profileDir: dir }, signal); return { ok: true, text: `The picture ${args.file} follows, fitted to the window.`, summary: 'looked at the picture', image: r.png, sources: [] }; }
    catch (e) { return { ok: false, text: `Could not look at the picture: ${e.message}`, summary: 'could not look', sources: [] }; }
  }
  if (!(own && own.url) && !/\.(html?|svg)$/i.test(String(args.file || ''))) return { ok: false, text: 'Error: look_at_page opens .html, .svg and picture files only.', summary: 'not a page or drawing' };
  const profileDir = path.join(os.tmpdir(), `oakbloom-look-${process.pid}-${Date.now()}`);
  let r;
  try { r = await look({ file: fullPath, ...(own || {}), keys: args.keys, click: args.click, wait: args.wait_seconds, press: !(own && own.url) && !clickSteps(args.click).length && !(args.keys || []).length, profileDir }, signal); }
  catch (e) { return { ok: false, text: `Could not look at the page: ${e.message}`, summary: 'could not look' }; }
  const lines = [`Opened ${args.file} in a hidden browser (960×720)${r.title ? `, title "${r.title}"` : ''}.${r.loaded ? '' : ' It did not finish loading within 10 seconds.'}`];
  const did = [r.clicked && !/^nothing/.test(r.clicked) ? (/^(wrote|pressed)/.test(r.clicked) ? '' : 'clicked ') + r.clicked : '', r.pressed.length ? `pressed: ${r.pressed.join(', ')}` : ''].filter(Boolean);
  if (did.length) lines.push(`Then ${did.join(' and ')}.`);
  if (r.missed) lines.push(`Click: ${r.missed}.`);
  if (r.field) lines.push(`No text field was in use, so the letters did not go into one. To write in it: click "${r.field}; the text".`);
  if (r.unknown.length) lines.push(`Unknown key names (not pressed): ${r.unknown.join(', ')}.`);
  lines.push(r.errors.length ? `JavaScript errors and failed loads:\n- ${r.errors.join('\n- ')}` : r.tried ? `JavaScript errors: none, also when ${r.tried === 1 ? 'its button was' : `${r.tried} of its buttons were`} pressed.` : 'JavaScript errors: none.');
  if (r.noWebgl) lines.push('This hidden browser has no 3D graphics (WebGL), so a 3D page cannot be checked here. That is not a fault in the page.');
  let empty = false; try { empty = !!own && !r.noWebgl && oneColour(r.png); } catch { /* it can't be told */ }
  if (empty) lines.push('The page shows nothing: every point of the screenshot has the same colour.');
  if (own && r.errors.some(e => /file:\/\/|origin 'null'/.test(e) && /CORS|blocked/i.test(e))) lines.push('A page opened from its file cannot fetch other files. The user opens it the same way, so put the data into the page itself, or start a server in its folder (127.0.0.1, in the background) and look at its http://localhost address.');
  if (r.logs.length) lines.push(`Console messages:\n- ${r.logs.join('\n- ')}`);
  const times = fullPath ? cleanLooks(fullPath, r.errors.length || empty || r.missed) : 0;
  lines.push(times >= 3 ? `The screenshot follows. That was look ${times} at this page, unchanged and without an error. If the screenshot shows nothing wrong, answer the user now.`
    : /\.svg$/i.test(String(args.file))
    ? 'The screenshot follows. Fix only clear problems (overlapping or cut-off text) with edit_file and look at most once more. Keep the reasoning short: do not work out pixel positions at length, and do not write the drawing again in your answer.'
    : 'The screenshot follows. Check that everything is visible, nothing is cut off and the page or game works as intended; if not, fix that part with edit_file and look again.');
  return { ok: true, text: lines.join('\n'), summary: r.errors.length ? `${r.errors.length} error${r.errors.length === 1 ? '' : 's'}` : 'no errors', image: r.png, sources: [], ...(own ? { faults: [...r.errors, ...(empty ? ['The page shows nothing (one colour everywhere).'] : [])] } : {}),
    output: r.errors.length ? r.errors.join('\n') : '' };
}

// The step label, the same while it runs and when an old chat is shown again.
function label(a) {
  const c = !a.click ? '' : typeof a.click === 'string' ? `click "${a.click.slice(0, 30)}"` : Array.isArray(a.click) && a.click.every(c => typeof c === 'string') ? `click "${a.click.join('; ').slice(0, 30)}"` : 'click';
  const k = Array.isArray(a.keys) && a.keys.length ? `pressing ${a.keys.slice(0, 4).join(', ')}${a.keys.length > 4 ? '…' : ''}` : '';
  const keys = c || k ? ` (${[c, k].filter(Boolean).join(', ')})` : '';
  return `Looking at: ${String(a.file || '').slice(0, 90)}${keys}`;
}
module.exports.DEF = DEF;
module.exports.label = label;
module.exports.clickSteps = clickSteps;
module.exports.lookTool = lookTool;
// For pages on the computer itself: as above, in fewer words.
module.exports.OWN_DEF = { type: 'function', function: { name: 'look_at_page', description: 'Open a page (.html) or drawing (.svg) you made in a hidden browser: a screenshot (960×720) and its errors. For a game, press keys and click to see that it reacts.',
  parameters: { type: 'object', properties: { file: { type: 'string', description: 'Path, or the http://localhost address of a server you started' }, keys: { type: 'array', items: { type: 'string' }, description: 'In order: Space, Enter, ArrowLeft, a…' }, click: { type: 'string', description: 'Before the keys: a button\'s text, or "x,y"; several in order: "Play; Easy"' }, wait_seconds: { type: 'number' } }, required: ['file'] } } };
