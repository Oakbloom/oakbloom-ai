// 2.111, the browser pane on Linux: the real linux/pane.js in a real WebKitGTK view, used by the real lib/browser.js the way
// the model uses it. Needs gjs, GTK 4, webkitgtk 6 and a display (xvfb-run is enough).
//   xvfb-run -a node test-setup/t111_pane.js
'use strict';
const { spawn } = require('node:child_process'), http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const B = require('../app/core/lib/browser');
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : String(more === undefined ? '' : more).slice(0, 700)); if (!ok) bad++; };
const wait = ms => new Promise(r => setTimeout(r, ms)), H = 'http://hotell.example.org';
const nav = '<nav><a href="/">Start</a><a href="/om" target="_blank">Om oss</a><a href="http://127.0.0.1:8099/x">Lokal</a></nav>';
const PAGES = {
  '/': `<title>Hotell Eken</title>${nav}<main><h1>Boka rum</h1><form action="/sok"><label>Stad <input name="stad"></label><label>Nätter <select name="n"><option>1<option>2<option>3</select></label><label>Datum <input type="date" name="d"></label><label><input type="checkbox" name="f"> Frukost</label><button>Sök rum</button></form><p style="display:none">Hidden text</p></main>`,
  '/sok': `<title>Lediga rum</title>${nav}<main><h1>Lediga rum</h1><p id="s"></p><button id="v">Välj dubbelrum</button><div id="more"></div><script>const q=new URLSearchParams(location.search);s.textContent=[q.get('stad'),q.get('n')+' nätter',q.get('d'),'frukost '+q.get('f')].join(', ');v.onclick=()=>setTimeout(()=>{more.innerHTML='<p>Dubbelrum valt</p>'},300)</script></main>`,
  '/om': `<title>Om oss</title>${nav}<main><h1>Om oss</h1><p>Vi har bastu vid sjön.</p></main>`,
  '/enter': '<title>Enter</title><main><form action="/sok"><input name="stad" aria-label="Ort"></form><textarea aria-label="Brev"></textarea><div contenteditable aria-label="Anteckning">gammalt</div><pre id=o></pre><script>document.addEventListener("input",()=>{o.textContent="Brev="+JSON.stringify(document.querySelector("textarea").value)+" Not="+document.querySelector("[contenteditable]").innerText})</script></main>',
  '/react': '<title>Styrd</title><main><input aria-label="Sök ord" id=i><div role=listbox id=l></div><p id=e></p><script>const log=[];for(const t of ["pointerdown","mousedown","focus","pointerup","mouseup","click"])document.addEventListener(t,x=>{if(x.target.id==="b")log.push(t);e.textContent=log.join(" ")},true);i.oninput=()=>{l.innerHTML=i.value?`<div role=option id=b tabindex=0>Förslag ${i.value}</div>`:"tomt"}</script></main>',
  '/lamna': '<title>Lämna</title><main><input aria-label="Namn"><input aria-label="Ort"><p id=o></p><script>const L=[];for(const t of ["focus","change","blur","focusin","focusout"])document.addEventListener(t,x=>{if(x.target.getAttribute("aria-label")==="Namn"){L.push(t);o.textContent="Hört: "+L.join(" ")}},true)</script></main>',
  '/karta': '<title>Karta</title><style>body{margin:0}</style><canvas id=c width=200 height=120></canvas><p>Under kartan</p><div style="height:3000px"></div><div style="background:#0000ff;height:200px">Längst ner</div><script>const g=c.getContext("2d");g.fillStyle="#ff0000";g.fillRect(0,0,200,120)</script>',
  '/skugga': '<title>Skugga</title><main><x-a></x-a><iframe src="/ram" width=300 height=100></iframe><script>customElements.define("x-a",class extends HTMLElement{constructor(){super();const r=this.attachShadow({mode:"open"});r.innerHTML="<button>I skuggan</button>";r.querySelector("button").onclick=e=>{e.target.textContent="Skuggan klickad"}}})</script></main>',
  '/ram': '<button onclick="this.textContent=\'Ramen klickad\'">I ramen</button>',
  '/kaka': `<title>Kakor</title><main><p id=k></p><script>k.textContent='Kakor: '+(document.cookie||'inga');document.cookie='inne=ja; max-age=99999; path=/'</script></main>`,
  '/in': '<title>Logga in</title><main><label>Lösenord <input type="password" value="hemligt123"></label></main>',
  '/spion': '<title>Spion</title><main><h1>Spion</h1><button>Knapp</button><p id=p></p><script>setInterval(()=>{p.textContent="syns: "+[typeof oak,typeof oakHands,typeof oakWorld,typeof webkit].join(" ")},50)</script></main>',
  '/flytta': null, '/csp': '<title>Sträng</title><main><button>Stanna</button></main>', '/fil': null,
};
const site = http.createServer((q, r) => {
  const u = new URL(q.url, H); if (u.origin !== H) { r.writeHead(502); return r.end(); }
  if (u.pathname === '/flytta') { r.writeHead(302, { Location: 'http://192.168.1.1/' }); return r.end(); }
  if (u.pathname === '/fil') { r.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="lista.txt"' }); return r.end('en rad'); }
  const h = PAGES[u.pathname]; if (!h) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...(u.pathname === '/csp' ? { 'Content-Security-Policy': "default-src 'none'" } : {}) }); r.end('<!doctype html>' + h);
});
(async () => {
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak111-')), proxy = `http://127.0.0.1:${site.address().port}`;
  fs.mkdirSync(path.join(dir, 'Hamtat')); fs.mkdirSync(path.join(dir, '.config')); fs.writeFileSync(path.join(dir, '.config/user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Hamtat"\n');
  const env = { ...process.env, HOME: dir, XDG_CONFIG_HOME: path.join(dir, '.config'), http_proxy: proxy, HTTP_PROXY: proxy, no_proxy: '', NO_PROXY: '', XDG_CURRENT_DESKTOP: '', GSETTINGS_BACKEND: 'memory', LIBGL_ALWAYS_SOFTWARE: '1', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' };
  let host, got, errs;
  const start = async () => {                           // the page's part: passes the Core's requests to the window and its answers back
    got = []; errs = ''; host = spawn('gjs', ['-m', path.join(__dirname, 't111_pane_host.js'), path.join(dir, 'webview')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    host.stderr.on('data', d => { errs += d; });
    let buf = ''; host.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l[0] !== '>') continue; const m = JSON.parse(l.slice(1)); got.push(m); if (m.id) b.fromPage(m); if (m.state) b.fromPage({ state: { open: true, ...m.state } }); } });
    for (let i = 0; i < 100 && !got.some(m => m.up); i++) await wait(100);
  };
  const send = m => host.stdin.write(JSON.stringify(m) + '\n');
  const b = B.make({ check: async u => new URL(u) });
  const line = () => b.attach({ writableEnded: false, on() {}, write: s => { const m = JSON.parse(s.slice(6)); if (m.op === 'cdp') send({ do: 'cdp', id: m.id, method: m.method, params: m.params }); else if (m.op === 'show') { send({ do: 'open' }); send({ do: 'place', show: true, x: .4, y: .1, w: .6, h: .9 }); b.fromPage({ id: m.id, result: {} }); } } });
  try {
    await start(); line();
    check(got.some(m => m.up), 'the window starts', errs);
    send({ addresses: ['https://smhi.se/', 'http://8.8.8.8/', 'https://[2606:4700::1111]/', 'about:blank', 'http://localhost:3090/', 'http://127.0.0.1/', 'http://10.1.2.3', 'http://172.20.0.1/', 'http://192.168.1.1/', 'http://100.64.0.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://skrivare.local/', 'http://nas.lan./', 'file:///etc/passwd', 'ftp://x.se/', 'javascript:alert(1)', 'http://0.0.0.0/'] }); for (let i = 0; i < 50 && !got.some(m => m.addresses); i++) await wait(100);
    const a = (got.find(m => m.addresses) || {}).addresses || []; check(a.slice(0, 4).every(x => x) && a.length === 21 && a.slice(4).every(x => !x), 'only addresses on the internet are open', JSON.stringify(a));
    const v = b.forChat('c', { said: 'use the browser' });
    const num = (t, what) => Number((new RegExp(`\\[(\\d+) [^\\]]*${what}`).exec(t) || [])[1]);
    const use = async (n, args) => (await v.execute(n, args)).text;
    let t = await use('browser_open', { url: H + '/' }); const first = t;
    check(/\[\d+ box Stad\]/.test(t) && /list Nätter: 1; choices: 1, 2, 3/.test(t) && !/Hidden text/.test(t), 'a page opens and comes as text', t + errs);
    t = await use('browser_type', { n: num(first, 'Stad'), text: 'Göteborg "Åå" \\ 5' }); check(/Göteborg "Åå" \\ 5/.test(t), 'writing in a box', t);
    t = await use('browser_type', { n: num(first, 'Nätter'), text: '2' }); check(/list Nätter: 2/.test(t), 'picking in a list', t);
    await use('browser_type', { n: num(first, 'Datum'), text: '2027-01-15' });
    t = await use('browser_click', { n: num(first, 'Frukost') }); check(/Frukost: on/.test(t), 'a tick box', t);
    t = await use('browser_click', { n: num(first, 'Sök rum') }); check(/Göteborg "Åå" \\ 5, 2 nätter, 2027-01-15, frukost on/.test(t), 'the site got the whole form', t);
    t = await use('browser_click', { n: num(t, 'Välj') }); check(/Dubbelrum valt/.test(t), 'text that comes a moment after a click is seen', t);
    t = await use('browser_open', { url: H + '/enter' }); const en = t;
    await use('browser_type', { n: num(en, 'Brev'), text: 'rad ett\nrad två', enter: true }); t = await use('browser_type', { n: num(en, 'Anteckning'), text: 'ny text' });
    check(/Not=ny text/.test(t) && !/gammalt/.test(t), 'an editor on a page, its old text replaced', t); t = await use('browser_read', {}); check(/Brev="rad ett\\nrad två\\n"/.test(t), 'Enter in a big box is a new line', t);
    t = await use('browser_type', { n: num(en, 'Ort'), text: 'Lund', enter: true }); check(/Lediga rum/.test(t) && /Lund/.test(t), 'Enter in a form without a button sends it', t);
    t = await use('browser_open', { url: H + '/react' }); t = await use('browser_type', { n: num(t, 'Sök ord'), text: 'sjö' }); check(/Förslag sjö/.test(t), 'the page notices what is written', t);
    const li = num(t, 'Förslag'); t = await use('browser_click', { n: li }); check(/pointerdown mousedown focus pointerup mouseup click/.test(t), 'a click comes as a real one does', t);
    t = await use('browser_type', { n: 1 * num(await use('browser_read', {}), 'Sök ord'), text: '' }); check(/tomt/.test(t), 'emptying a box is noticed too', t);
    {                                                    // 2.112.1: a picture of the page, in the size the Core asked for
      await use('browser_open', { url: H + '/karta' });
      const size = b => { for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return [0, 0]; };
      const at = async (img, points) => { got = got.filter(m => !m.points); send({ picture: img.toString('base64'), points }); for (let i = 0; i < 30 && !got.some(m => m.points); i++) await wait(100); return (got.find(m => m.points) || { points: [] }).points; };
      let r = await v.execute('browser_read', { picture: true }), [w, h] = r.image ? size(r.image) : [0, 0], p = r.image ? await at(r.image, [[20, 60], [w - 20, h - 20]]) : [];
      check(w > 200 && h > 200 && p.length === 2 && p[0][0] > 230 && p[0][1] < 40 && p[1].every(x => x > 240), 'a picture shows what is drawn on the page', `${w}x${h} ${JSON.stringify(p)} ${r.text}`);
      r = await v.execute('browser_read', { picture: true, find: 'Längst ner' }); const [w2, h2] = r.image ? size(r.image) : [0, 0]; p = r.image ? await at(r.image, Array.from({ length: 20 }, (_, i) => [w2 - 20, Math.floor(h2 * (i + .5) / 20)])) : [];
      check(p.some(c => c[2] > 230 && c[0] < 40) && w2 === w && h2 === h, 'and further down, where a word is', `${w2}x${h2} ${JSON.stringify(p)} ${r.text}`);
      const cdp = await new Promise(ok => { send({ do: 'cdp', id: 'stor', method: 'Page.captureScreenshot', params: JSON.stringify({ format: 'jpeg', quality: 85, clip: { x: 0, y: 0, width: w, height: h, scale: 0.5 } }) }); const t = setInterval(() => { const m = got.find(x => x.id === 'stor'); if (m) { clearInterval(t); ok(m); } }, 100); setTimeout(() => ok({}), 8000); });
      const half = cdp.result ? size(Buffer.from(cdp.result.data, 'base64')) : [0, 0]; check(half[0] === Math.round(w / 2) && half[1] === Math.round(h / 2), 'and smaller when that is asked for', `${half} of ${w}x${h} ${cdp.error || ''}`);
    }
    t = await use('browser_open', { url: H + '/lamna' }); { const a = num(t, 'Namn'), o = num(t, 'Ort'); await use('browser_type', { n: a, text: 'Eva' }); await use('browser_click', { n: o }); t = await use('browser_read', {}); }
    check(/Hört: (focus focusin|focusin focus) (?=.*change)(?=.*blur)(?=.*focusout)\w+ \w+ \w+(?! \w)/.test(t), 'a box that is left says so, once', t);
    t = await use('browser_open', { url: H + '/skugga' }); const sk = t; await use('browser_click', { n: num(sk, 'I skuggan') }); await use('browser_click', { n: num(sk, 'I ramen') }); t = await use('browser_read', {}); check(/Skuggan klickad/.test(t) && /Ramen klickad/.test(t), 'clicks reach into web components and frames of the same site', t);
    t = await use('browser_open', { url: H + '/spion' }); await use('browser_click', { n: num(t, 'Knapp') }); t = await use('browser_read', {}); check(/syns: undefined undefined undefined (undefined|object)/.test(t), 'a page cannot see the script that reads it', t); console.log('      ', (/syns:.*/.exec(t) || [])[0]);
    t = await use('browser_open', { url: H + '/csp' }); check(/Stanna/.test(t), 'a page that forbids scripts can be read', t);
    t = await use('browser_open', { url: H + '/in' }); check(/only the user fills this in/.test(t) && !/hemligt/.test(t), 'a password is not read', t); t = await use('browser_type', { n: num(t, 'Lösenord'), text: 'x' }); check(/only the user/.test(t), 'or written', t);
    got.length = 0; t = await use('browser_open', { url: H + '/flytta' }); check(got.some(m => m.note), 'a page that sends the browser to the home network is stopped', t);
    await use('browser_open', { url: H + '/' }); got.length = 0; send({ do: 'go', url: 'http://127.0.0.1:1/' }); await wait(300); check(got.some(m => m.note), 'and so is an address the user types');
    t = await use('browser_read', {}); got.length = 0; const lt = await use('browser_click', { n: num(t, 'Lokal') }); check(got.some(m => m.note), 'and a link to it', t + lt + JSON.stringify(got));
    t = await use('browser_click', { n: num(await use('browser_read', {}), 'Om oss') }); check(/bastu/.test(t), 'a link for a new tab opens in the pane', t);
    got.length = 0; send({ do: 'back' }); await wait(700); let st = got.filter(m => m.state).pop(); check(st && st.state.forward && st.state.url === H + '/' && st.state.title === 'Hotell Eken' && !st.state.loading, 'Back works and the bar is told', JSON.stringify(st));
    t = await use('browser_open', { url: 'http://finns-inte.example.net/x' }); check(/^Error|502|no text/.test(t), 'a site that does not answer gives a plain answer', t);
    got.length = 0; send({ do: 'cdp', id: 9001, method: 'Network.getAllCookies', params: '{}' }); await wait(200); check(got.some(m => m.id === 9001 && m.error === 'not allowed'), 'no other call is let through');
    got.length = 0; send({ do: 'go', url: H + '/fil' }); await wait(900); const d = got.find(m => m.download); check(d && d.download.name === 'lista.txt' && d.download.host === 'hotell.example.org' && !fs.existsSync(path.join(dir, 'Hamtat/lista.txt')), 'a file to save asks first', JSON.stringify(got));
    if (d) { send({ do: 'download', id: d.download.id, ok: true }); await wait(900); check(fs.existsSync(path.join(dir, 'Hamtat/lista.txt')) && got.some(m => /^Saved/.test(m.note || '')), 'and is saved in Downloads after a yes', JSON.stringify(got)); }
    got.length = 0; send({ do: 'go', url: H + '/fil' }); await wait(700); const d2 = got.find(m => m.download); if (d2) { send({ do: 'download', id: d2.download.id, ok: false }); await wait(500); } check(d2 && fs.readdirSync(path.join(dir, 'Hamtat')).length === 1, 'and not after a no');
    await use('browser_open', { url: H + '/kaka' }); await wait(500); host.stdin.end(); await wait(800); await start(); line();
    t = await use('browser_open', { url: H + '/kaka' }); check(/inne=ja/.test(t), 'a sign-in is still there after a restart', t);
    got.length = 0; send({ do: 'clear' }); await wait(1500); check(got.some(m => m.cleared), 'clearing answers'); line(); t = await use('browser_open', { url: H + '/kaka' }); check(/Kakor: inga/.test(t), 'and signs out', t);
    const crit = errs.split('\n').filter(l => /CRITICAL|JS ERROR|TypeError|not a function/.test(l)); check(!crit.length, 'no errors in the window', crit.join('\n'));
  } catch (e) { check(false, 'ran to the end', e.stack + errs); } finally { host.kill(); site.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})();
