// 2.206 "Print or save as PDF" in Oakbloom's own window on Windows (the real window.ps1 and Core): the print dialog must open.
//   node t210_print_windows_test.js        a picture of the screen goes to t210-data/print.png
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const port = 3447, dbg = port + 1, root = path.join(__dirname, 't210-data'), key = 'a'.repeat(64), lib = path.join(root, 'wv2'), sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(root, { recursive: true, force: true }); for (const d of ['data', 'parts', 'logs', 'wv2']) fs.mkdirSync(path.join(root, d), { recursive: true });
fs.writeFileSync(path.join(root, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const ps = c => execFileSync('powershell.exe', ['-NoProfile', '-Command', c], { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const version = /\$WebViewVersion\s*=\s*['"]([^'"]+)/.exec(fs.readFileSync(path.join(__dirname, '../app/start.ps1'), 'utf8'))[1];
ps(`$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${version}/microsoft.web.webview2.${version}.nupkg' -OutFile '${root}\\wv.zip'`);
fs.mkdirSync(path.join(root, 'pkg')); execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', path.join(root, 'wv.zip'), '-C', path.join(root, 'pkg')]);
for (const f of ['lib/net462/Microsoft.Web.WebView2.Core.dll', 'lib/net462/Microsoft.Web.WebView2.Wpf.dll', 'runtimes/win-x64/native/WebView2Loader.dll']) fs.copyFileSync(path.join(root, 'pkg', f), path.join(lib, path.basename(f)));
const s = require('../app/core/lib/store').open(path.join(root, 'data')), chat = s.createChat('Garden plan').id;
s.addMessage(chat, 'user', 'A plan for the garden', {}); s.addMessage(chat, 'assistant', 'Water it in the evening.', {});
const log = fs.openSync(path.join(root, 'core.log'), 'w'), kids = [];
const env = { ...process.env, OAK_DATA: path.join(root, 'data'), OAK_PARTS: path.join(root, 'parts'), OAK_PORT: String(port), OAK_TOKEN: key, OAK_ENGINE_URL: 'http://127.0.0.1:9', OAK_IDLE_MS: '99999999' };
const run = (cmd, args) => { const k = spawn(cmd, args, { env, stdio: ['ignore', log, log], windowsHide: true }); kids.push(k); return k; };
const end = (code, why) => { console.log(why); if (code) for (const f of ['core.log', 'logs/window.log']) try { console.log(`-- ${f}\n${fs.readFileSync(path.join(root, f), 'utf8')}`); } catch {} for (const k of kids) try { k.kill(); } catch {} process.exit(code); };
const targets = () => fetch(`http://127.0.0.1:${dbg}/json`).then(r => r.json(), () => []);
(async () => {
  run(process.execPath, [path.join(__dirname, '../app/core/core.js')]);
  for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)) break; }
  run('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '../app/core/window.ps1'), '-Url', `http://127.0.0.1:${port}/#k=${key}`, '-Lib', lib, '-Root', root, '-DebugPort', String(dbg)]);
  let t = null; for (let i = 0; i < 160 && !t; i++) { await sleep(250); t = (await targets()).find(x => x.type === 'page' && x.url.includes(`:${port}/`)); }
  if (!t) end(1, 'The window did not open.');
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let id = 0; const waits = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (waits.has(m.id)) { waits.get(m.id)(m.result); waits.delete(m.id); } };
  const js = x => Promise.race([sleep(5000).then(() => 'no answer'), new Promise(r => { waits.set(++id, r); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: x, awaitPromise: true, returnByValue: true } })); }).then(r => r && r.result ? r.result.value : null)]);
  await sleep(2500);
  await js("window.said = []; addEventListener('beforeprint', () => said.push('beforeprint')); addEventListener('afterprint', () => said.push('afterprint'))");
  // As a person does it: the chat's menu, then its line.
  console.log('chosen:', await js(`(async () => { document.querySelector('[title="Rename, pin, move or delete"], [aria-label="Rename, pin, move or delete"]')?.click(); await new Promise(r => setTimeout(r, 300)); const b = [...document.querySelectorAll('.cm-item')].find(x => x.textContent === 'Print or save as PDF'); if (b) b.click(); return b ? 'menu' : 'NO MENU'; })()`));
  let open = null; for (let i = 0; i < 40 && !open; i++) { await sleep(250); open = (await targets()).find(x => /:\/\/print/.test(x.url)); }
  await sleep(2500);
  try { ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $p=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size); $p.Save('${root}\\print.png')`); } catch {}
  const said = await js('said.join()');
  console.log('dialog:', open ? open.url : 'none', '| page:', said);
  end(open ? 0 : 1, open ? 'ok' : 'The print dialog did not open.');
})().catch(e => end(1, e.stack));
