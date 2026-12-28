// 2.110 on a real Windows 11 PC: the real window.ps1 with its browser pane, a test Core of its own and a made-up engine.
//   node t110_window_real.js [port]        runs the steps and prints what each tool gave, then leaves the window open
//   OAK_REAL_ENGINE=http://127.0.0.1:9942 node t110_window_real.js [port] [id,id]
//       the ten tasks in t110_tasks.json with a real model (an engine that is already running, never the installed
//       Oakbloom's): each in a chat of its own, answers and tool calls in t110-data/tasks.md, to be judged by reading.
//       Questions on a site are answered with "for this chat"; paying, deleting and signing in with Deny.
// Needs the three WebView2 files (OAK_WV2 = their folder; default %LOCALAPPDATA%\Oakbloom2\webview2\<version>).
// Uses the folder t110-data next to this file; never the installed Oakbloom. Ctrl+C stops everything it started.
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const port = Number(process.argv[2]) || 3392, dbg = port + 1, llama = port + 100, root = path.join(__dirname, 't110-data'), key = 'a'.repeat(64);
const model = require('../app/core/lib/setup').MODEL.id, sleep = ms => new Promise(r => setTimeout(r, ms));
const base = path.join(process.env.LOCALAPPDATA || '', 'Oakbloom2', 'webview2');
const lib = process.env.OAK_WV2 || path.join(base, (fs.existsSync(base) ? fs.readdirSync(base) : [''])[0]);
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'data', 'settings.json'), JSON.stringify({ welcomed: true, windowBackdrop: 'mica', workspaceKind: 'light', lightFolder: path.join(root, 'workspace') }));
const env = { ...process.env, OAK_DATA: path.join(root, 'data'), OAK_PORT: String(port), OAK_TOKEN: key, OAK_ENGINE_URL: process.env.OAK_REAL_ENGINE || `http://127.0.0.1:${llama}`, OAK_IDLE_MS: '99999999' };
const log = fs.openSync(path.join(root, 'core.log'), 'w'), kids = [];
const run = (cmd, args) => { const k = spawn(cmd, args, { env, stdio: ['ignore', log, log], windowsHide: true }); kids.push(k); return k; };
const stop = () => { for (const k of kids) try { k.kill(); } catch {} process.exit(); };
process.on('SIGINT', stop);
(async () => {
  if (!process.env.OAK_REAL_ENGINE) run(process.execPath, [path.join(__dirname, 'fake_web_engine.js'), String(llama), model]);
  run(process.execPath, [path.join(__dirname, '../app/core/core.js')]);
  for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)) break; }
  const t0 = Date.now();
  const w = run('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.join(__dirname, '../app/core/window.ps1'), '-Url', `http://127.0.0.1:${port}/#k=${key}`, '-Lib', lib, '-Root', root, '-DebugPort', String(dbg)]);
  w.on('exit', c => { console.log(`window closed (${c})`); stop(); });
  let t = null; for (let i = 0; i < 60 && !t; i++) { await sleep(250); t = await fetch(`http://127.0.0.1:${dbg}/json`).then(r => r.json(), () => []).then(l => l.find(x => x.type === 'page' && x.url.includes(`:${port}/`))); }
  if (!t) { console.log('The window did not open; see t110-data/logs/window.log'); return stop(); }
  console.log(`window open after ${Date.now() - t0} ms`);
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let id = 0; const wait = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (wait.has(m.id)) { wait.get(m.id)(m.result || m); wait.delete(m.id); } };
  const js = async x => { const r = await new Promise(res => { wait.set(++id, res); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: x, awaitPromise: true, returnByValue: true } })); }); return r.result ? r.result.value : JSON.stringify(r); };
  await sleep(1500);
  console.log('Browser button shown:', await js("!document.getElementById('browser-btn').hidden"));
  if (process.env.OAK_REAL_ENGINE) {
    const only = (process.argv[3] || '').split(',').filter(Boolean), out = path.join(root, 'tasks.md');
    fs.writeFileSync(out, `# Browser tasks, ${new Date().toISOString()}\n`);
    for (const task of require('./t110_tasks.json').filter(x => !only.length || only.includes(x.id))) {
      const s0 = Date.now(); let ended = false, chat = null, asked = [];
      await js("document.querySelector('#new').click()"); await sleep(500);
      await js(`input.value = ${JSON.stringify(task.ask)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
      for (let i = 0; i < 1200 && !ended; i++) {               // at most ten minutes
        await sleep(500);
        const a = await js("(() => { const c = [...document.querySelectorAll('.approve-card')].find(x => [...x.querySelectorAll('button')].some(b => !b.disabled)); if (!c) return ''; const b = [...c.querySelectorAll('button')].filter(x => !x.disabled), site = b.find(x => /for this chat/.test(x.textContent)), t = c.innerText.replace(/\\s+/g, ' '); (site || b.find(x => /^don.t allow/i.test(x.textContent)) || b[b.length - 1]).click(); return (site ? 'allowed: ' : 'DENIED: ') + t; })()");
        if (a) asked.push(a);
        chat = chat || await js("state.current && state.current.id");
        ended = i > 6 && await js("!state.busy && !document.querySelector('.approve-card button:not([disabled])') && !!(([...document.querySelectorAll('.msg.ai')].pop() || {}).innerText || '').trim()");
      }
      if (!ended) await fetch(`http://127.0.0.1:${port}/api/chats/${chat}/stop`, { method: 'POST', headers: { 'X-Oak-Key': key } }).catch(() => {});
      await sleep(800);
      const full = await fetch(`http://127.0.0.1:${port}/api/chats/${chat}`, { headers: { 'X-Oak-Key': key } }).then(r => r.json()), rows = full.messages || [];
      const tools = rows.filter(m => m.role === 'tool'), answer = rows.filter(m => m.role === 'assistant').map(m => m.content).filter(Boolean).pop() || '';
      const line = `${task.id}: ${((Date.now() - s0) / 1000).toFixed(0)} s, ${tools.length} tool calls (${tools.filter(m => m.data.ok === false).length} failed)${ended ? '' : ', NOT FINISHED'}${task.tool ? `, page check ${tools.some(m => new RegExp(task.tool).test(m.content)) ? 'ok' : 'FAILED'}` : ''}`;
      console.log(line);
      fs.appendFileSync(out, `\n## ${line}\nAsked: ${task.ask}\nRight when: ${task.right}\n${asked.map(a => `Question: ${a}\n`).join('')}\n${tools.map(m => `- ${m.data.name} ${JSON.stringify(m.data.args)} -> ${m.data.ok === false ? 'ERROR ' : ''}${m.content.slice(0, 1200).replace(/\n/g, '\n    ')}`).join('\n')}\n\n**Answer:** ${answer}\n`);
    }
    console.log(`\nDone, see ${out}. The window stays open; close it or press Ctrl+C to end.`); return;
  }
  const rounds = [
    ['a form', [['browser_open', { url: 'https://httpbin.org/forms/post' }], ['browser_type', { n: '@Customer name', text: 'Åsa Öberg' }], ['browser_click', { n: '@Medium' }], ['browser_type', { n: '@time', text: '18:30' }], ['browser_click', { n: '@Submit' }]]],
    ['a search', [['browser_open', { url: 'https://sv.wikipedia.org/' }], ['browser_read', { find: 'Sök' }], ['browser_click', { n: '@Sök' }], ['browser_type', { n: '@box Sök', text: 'Göteborg', enter: true }], ['browser_read', { find: 'Älvsborg' }]]],
    ['refused addresses', [['browser_open', { url: `http://127.0.0.1:${port}/` }], ['browser_open', { url: 'http://localhost' }], ['browser_open', { url: 'file:///C:/Windows/win.ini' }]]],
  ];
  for (const [name, steps] of rounds) {
    const s0 = Date.now(), text = `Use the browser. web test ${JSON.stringify(steps)}`;
    await js(`document.querySelector('#new').click(); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    let said = '';
    for (let i = 0; i < 300; i++) { await sleep(200); await js("(() => { const b = [...document.querySelectorAll('.approve-card button')].filter(x => !x.disabled); (b.find(x => /for this chat/.test(x.textContent)) || b[0] || { click() {} }).click(); })()"); said = await js("([...document.querySelectorAll('.msg.ai')].pop() || {}).innerText || ''"); if (/WEB-DONE|Stopped/.test(said)) break; }
    console.log(`\n=== ${name}: ${((Date.now() - s0) / 1000).toFixed(1)} s, ${/WEB-DONE \d+/.exec(said) || 'NOT FINISHED'}`);
    const chat = await js("state.current && state.current.id");
    const full = await fetch(`http://127.0.0.1:${port}/api/chats/${chat}`, { headers: { 'X-Oak-Key': key } }).then(r => r.json());
    for (const m of full.messages.filter(x => x.role === 'tool')) console.log(`--- ${m.data.name} ${JSON.stringify(m.data.args)} -> ${m.data.ok === false ? 'ERROR' : 'ok'}\n${m.content.slice(0, 500)}`);
  }
  console.log('\nDone. The window stays open for looking at; close it or press Ctrl+C to end.');
})();
