// Oakbloom Core - pages that tools need, kept in a hidden browser (2.44). ScanRuler measures scans in its web page,
// which talks to its MCP server on this computer. Instead of a browser window of its own (which a normal browser may
// put to sleep, losing the open scan), Oakbloom keeps the page in a hidden Edge with its own profile (never the
// user's), and can show it live in its side panel, where the user can also click and type in it.
// DevTools protocol over Node's built-in WebSocket; no extra programs.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { browserPath, SOFT_3D, NO_SIGN_IN, noPasswordTry } = require('./preview');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const WIDTH = 1300, HEIGHT = 950;

function make({ dataDir, log = () => {} }) {
  const pages = new Map();   // id -> page
  const stopping = new Map();   // profile folder -> its leftover browsers are being stopped
  const watchers = new Set();   // called on any page list change

  function list() { return [...pages.values()].map(p => ({ id: p.id, name: p.name, url: p.url, ready: p.ready, kind: p.kind || 'page' })); }
  function changed() { for (const f of watchers) try { f(list()); } catch {} }

  // Opens (or returns) the hidden page for a tool. opts: { name, url, origin, permissions }
  async function open(id, opts) {
    const old = pages.get(id);
    if (old && old.alive()) { if (opts.url && opts.url !== old.url) await old.navigate(opts.url); return old; }
    const exe = browserPath();
    if (!exe) throw new Error('No Edge, Chrome, Brave or Chromium was found on this computer to keep the page in. Ask the user to install one (for example Edge from microsoft.com/edge).');
    const profileDir = path.join(dataDir, 'pages', id.replace(/[^a-z0-9-]/gi, ''));
    fs.mkdirSync(profileDir, { recursive: true });
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    try { fs.rmSync(portFile, { force: true }); } catch {}
    const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-sync', NO_SIGN_IN, '--mute-audio', SOFT_3D, `--window-size=${WIDTH},${HEIGHT}`,
      // A page that works in the background must not be slowed down or put to sleep.
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'];
    if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0) args.unshift('--no-sandbox');   // test machines only
    let child, info = null;
    const start = async () => {
      try { fs.rmSync(portFile, { force: true }); } catch {}
      noPasswordTry(profileDir);
      const c = child = spawn(exe, args, { windowsHide: true, stdio: 'ignore' });
      // The process started here may hand over to a browser it relaunches and exit at once (seen with Edge): the port file
      // is what tells that a browser is up, so it is waited for a little longer after that exit too.
      let exitedAt = 0; c.on('exit', () => { exitedAt = Date.now(); });
      c.on('error', e => { log(`[page] the browser could not start: ${e.message}`); exitedAt = 1; });
      for (let i = 0; i < 200 && !info && !(exitedAt && Date.now() - exitedAt > 4000); i++) {
        try { const [port, p] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/); if (port && p) info = { port, p }; } catch {}
        if (!info) await sleep(100);
      }
      if (!info) kill(c);
    };
    if (stopping.has(profileDir)) await stopping.get(profileDir);
    await start();
    // 2.49: a hidden browser left behind with this profile (Oakbloom was closed hard, or the page was closed a moment ago and
    // is still going down) makes a new one hand over to it and exit at once. Only browsers started with this profile folder,
    // which is Oakbloom's own, are stopped; then it is tried once more.
    if (!info) { log(`[page] ${opts.name || id}: the hidden browser did not start; stopping leftovers of its profile and trying once more`); await stopLeftovers(profileDir); await sleep(700); await start(); }
    if (!info) throw new Error('The hidden browser did not start.');
    const ws = new WebSocket(`ws://127.0.0.1:${info.port}${info.p}`);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('Could not connect to the hidden browser.')); });
    let next = 1; const waiting = new Map(), handlers = new Set();
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
      else if (m.method) for (const h of handlers) h(m);
    };
    ws.onclose = () => { for (const w of waiting.values()) w.reject(new Error('the hidden browser closed')); waiting.clear(); const p = pages.get(id); if (p && p.ws === ws) { pages.delete(id); changed(); } };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      if (ws.readyState !== 1) return reject(new Error('the hidden browser closed'));
      const mid = next++; waiting.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => { if (waiting.has(mid)) { waiting.delete(mid); reject(new Error(`${method} timed out`)); } }, 20000);
    });
    // Its own permission to reach programs on this computer (ScanRuler's server on 127.0.0.1). The browser's name for
    // it has changed between versions, so each is tried; unknown names are refused and skipped.
    if (opts.origin) for (const perm of opts.permissions || []) await send('Browser.grantPermissions', { origin: opts.origin, permissions: [perm] }).catch(() => {});
    const targets = await send('Target.getTargets');
    const tab = (targets.targetInfos || []).find(t => t.type === 'page');
    const targetId = tab ? tab.targetId : (await send('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId);
    await s('Page.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

    const viewers = new Set();
    let last = null, casting = false;
    handlers.add(m => {
      if (m.sessionId !== sessionId || m.method !== 'Page.screencastFrame') return;
      s('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
      last = { data: m.params.data, w: m.params.metadata.deviceWidth, h: m.params.metadata.deviceHeight };
      for (const v of viewers) try { v(last); } catch {}
    });
    async function cast(on) {
      if (on === casting) return;
      casting = on;
      if (on) {
        await s('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 }).catch(() => { casting = false; });
        // A still page sends no frames: send one now.
        const shot = await s('Page.captureScreenshot', { format: 'jpeg', quality: 70 }).catch(() => null);
        if (shot) { last = { data: shot.data, w: WIDTH, h: HEIGHT }; for (const v of viewers) try { v(last); } catch {} }
      } else await s('Page.stopScreencast').catch(() => {});
    }
    const page = {
      id, name: opts.name || id, url: opts.url, child, ready: false,
      ws, alive: () => ws.readyState === 1,
      send: s,
      async navigate(url) { page.url = url; await s('Page.navigate', { url }); changed(); },
      async reload() { await s('Page.reload', {}); },
      // A viewer gets each new picture of the page; returns a function that stops it.
      watch(fn) {
        viewers.add(fn); cast(true);
        if (last) try { fn(last); } catch {}
        return () => { viewers.delete(fn); if (!viewers.size) cast(false); };
      },
      // Mouse, wheel and keys from the side panel. x and y are in page pixels.
      async input(ev) {
        const x = Math.max(0, Math.min(WIDTH, Number(ev.x) || 0)), y = Math.max(0, Math.min(HEIGHT, Number(ev.y) || 0));
        const mods = (ev.alt ? 1 : 0) | (ev.ctrl ? 2 : 0) | (ev.meta ? 4 : 0) | (ev.shift ? 8 : 0);
        const button = ['left', 'middle', 'right'][ev.button] || 'left';
        if (ev.type === 'move') return s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: mods, button: ev.buttons ? button : 'none', buttons: ev.buttons || 0 });
        if (ev.type === 'down' || ev.type === 'up') return s('Input.dispatchMouseEvent', { type: ev.type === 'down' ? 'mousePressed' : 'mouseReleased', x, y, button, buttons: ev.type === 'down' ? 1 << (ev.button || 0) : 0, clickCount: ev.clicks || 1, modifiers: mods });
        if (ev.type === 'wheel') return s('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: Number(ev.dx) || 0, deltaY: Number(ev.dy) || 0, modifiers: mods });
        if (ev.type === 'text' && typeof ev.text === 'string') return s('Input.insertText', { text: ev.text.slice(0, 200) });
        if (ev.type === 'keydown' || ev.type === 'keyup') {
          const key = String(ev.key || '').slice(0, 20), code = String(ev.code || '').slice(0, 30);
          return s('Input.dispatchKeyEvent', { type: ev.type === 'keydown' ? 'rawKeyDown' : 'keyUp', key, code, windowsVirtualKeyCode: Number(ev.keyCode) || 0, modifiers: mods });
        }
      },
      close() { try { ws.close(); } catch {} kill(child);
        // The browser may not be the process that was started; a new open of this page waits until this is done.
        const st = stopLeftovers(profileDir).finally(() => { if (stopping.get(profileDir) === st) stopping.delete(profileDir); }); stopping.set(profileDir, st);
        if (pages.get(id) === page) { pages.delete(id); changed(); } },
    };
    pages.set(id, page);
    if (opts.url) await page.navigate(opts.url);
    log(`[page] ${page.name}: opened in a hidden browser`);
    changed();
    return page;
  }

  function kill(child) {
    if (!child.pid) return;
    if (process.platform === 'win32') execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], () => {});
    else try { child.kill('SIGKILL'); } catch {}
  }
  // Stops browser processes whose command line names this profile folder (never the user's own browser profile).
  // The path is matched alone: Edge writes it in quotes when it has a space (--user-data-dir="C:\Users\A B\...").
  function stopLeftovers(profileDir) {
    return new Promise(resolve => {
      if (process.platform === 'linux') return execFile('pkill', ['-KILL', '-f', '--', `--user-data-dir=${profileDir}`], () => resolve());   // 2.75
      if (process.platform !== 'win32') return resolve();
      const ps = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:OAK_PAGE_PROFILE) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15000, env: { ...process.env, OAK_PAGE_PROFILE: profileDir } }, () => resolve());
    });
  }
  // 2.68: a program that is not a web page (SolidCraft) shown as pictures of its design: render({view}) gives
  // {data (base64), mime}. A picture is made only while someone watches: when the panel opens, and after each change.
  function picture(id, { name, render }) {
    const old = pages.get(id); if (old && old.kind === 'picture') return old;
    const viewers = new Set();
    let last = null, view = 'iso', running = null, again = false;
    const page = {
      id, name, url: '', ready: true, kind: 'picture', alive: () => true,
      async refresh() {
        if (!viewers.size) return;
        if (running) { again = true; return running; }
        running = (async () => {
          do {
            again = false;
            const t = Date.now();
            const img = await render({ view }).catch(e => { log(`[page] ${name}: no picture: ${e.message}`); return null; });
            if (img && img.data) {
              const b = Buffer.from(img.data.slice(0, 64), 'base64');
              const png = b.length > 24 && b.toString('latin1', 1, 4) === 'PNG';
              last = { data: img.data, mime: img.mime || 'image/png', w: png ? b.readUInt32BE(16) : 0, h: png ? b.readUInt32BE(20) : 0, at: Date.now(), view, ms: Date.now() - t };
              for (const v of viewers) try { v(last); } catch {}
            }
          } while (again && viewers.size);
        })().finally(() => { running = null; });
        return running;
      },
      watch(fn) { viewers.add(fn); if (last && last.view === view) { try { fn(last); } catch {} } page.refresh(); return () => viewers.delete(fn); },
      async input(ev) { if (ev && ev.type === 'view' && /^(iso|top|front|right|left|back|bottom)$/.test(ev.view)) { view = ev.view; await page.refresh(); } },
      close() { viewers.clear(); if (pages.get(id) === page) { pages.delete(id); changed(); } },
    };
    pages.set(id, page);
    changed();
    return page;
  }
  function get(id) { const p = pages.get(id); return p && p.alive() ? p : null; }
  function close(id) { const p = pages.get(id); if (p) p.close(); }
  function closeAll() { for (const p of [...pages.values()]) p.close(); }
  function onChange(fn) { watchers.add(fn); return () => watchers.delete(fn); }

  return { open, picture, get, close, closeAll, list, onChange, WIDTH, HEIGHT };
}

module.exports = { make };
