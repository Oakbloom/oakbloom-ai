// 2.110, the browser pane: the real Core, page and tools with the fake engine. window.ps1 only runs on Windows; here a
// stand-in for it passes the pane's requests to a real Chromium page over DevTools, as WebView2 does.
//   node test-setup/t110_browser_ui.js   (SHOTS=folder: pictures, light and dark; ONLY=pictures)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup');
const OUT = process.env.SHOTS, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms));
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
let bad = 0; const check = (ok, what, more) => { console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more || ''); if (!ok) bad++; };
const H = 'https://hotell.example.org';
const css = '<style>*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Segoe UI",Arial,sans-serif;color:#23312b;background:#fff}nav{padding:14px 24px;border-bottom:1px solid #e2e8e4}nav a{margin-right:18px;color:#1f5d45}main{padding:22px 24px}label{display:block;margin:10px 0}input:not([type=checkbox]),select{display:block;width:100%;max-width:320px;padding:8px;border:1px solid #bccac2;border-radius:6px;font:inherit}button{padding:10px 18px;border:0;border-radius:6px;background:#1f5d45;color:#fff;font:inherit;margin:6px 6px 0 0}</style>';
const nav = '<nav><a href="/">Start</a><a href="/om">Om oss</a><a href="http://127.0.0.1:1/x">Lokal</a></nav>';
const PAGES = {
  '/': `<title>Hotell Eken</title>${css}${nav}<main><h1>Boka rum</h1><form action="/sok"><label>Stad <input name="stad"></label><label>Nätter <select name="n"><option>1<option>2<option>3</select></label><label>Datum <input type="date" name="d"></label><label><input type="checkbox" name="f"> Frukost</label><button>Sök rum</button></form><p style="display:none">Hidden text</p></main>`,
  '/sok': `<title>Lediga rum</title>${css}${nav}<main><h1>Lediga rum</h1><p id="s"></p><button id="v">Välj dubbelrum 1 190 kr</button><button id="k">Betala nu</button><div id="more"></div><script>const q=new URLSearchParams(location.search);document.querySelector('#s').textContent=[q.get('stad'),q.get('n')+' nätter',q.get('d'),'frukost '+q.get('f')].join(', ');v.onclick=()=>setTimeout(()=>{more.innerHTML='<p>Dubbelrum valt</p>'},300);k.onclick=()=>{more.innerHTML='<p>BETALT</p>'}</script></main>`,
  '/om': `<title>Om oss</title>${css}${nav}<main><h1>Om oss</h1>${Array.from({ length: 300 }, (_, i) => `<p>Stycke ${i + 1} om huset, trädgården och ${i === 250 ? 'bastun vid sjön' : 'rummen'}.</p>`).join('')}</main>`,
  '/lang': `<title>Lång</title>${css}<nav><button>Sök</button></nav><main><h1>Lång</h1>${Array.from({ length: 200 }, (_, i) => `<p>Stycke ${i} om sjön, skogen och vägen dit från byn.</p>`).join('')}</main>`,
  '/m1': `<title>Ett</title>${css}<nav>${Array.from({ length: 12 }, (_, i) => `<p><a href="/m${i}">Avdelning ${i}</a></p>`).join('')}</nav><main><h1>Ett</h1><p><a href="/m2">Till två</a></p><input type="checkbox"></main>`,
  '/m2': `<title>Två</title>${css}<nav>${Array.from({ length: 12 }, (_, i) => `<p><a href="/m${i}">Avdelning ${i}</a></p>`).join('')}<p>Nytt här</p></nav><main><h1>Två</h1><p>Innehåll två</p></main>`,
  '/borta': `<title>404 - sidan finns inte</title>${css}<main><h1>Hoppsan</h1></main>`,
  '/in': `<title>Logga in</title>${css}<main><h1>Logga in</h1><form><label>E-post <input name="e"></label><label>Lösenord <input type="password" name="p" value="hemligt123"></label><button type="button" onclick="document.title='inne'">Logga in</button></form></main>`,
  '/kaka': `<title>Kakor</title>${css}<main><h1>Nyheter</h1><button onclick="document.title='nyhet'">Läs mer</button></main><div role="dialog" style="position:fixed;inset:0;background:#fff"><p>Vi använder kakor</p><button onclick="this.parentElement.remove()">Godkänn alla</button></div>`,
  '/robot': `<title>Just a moment...</title><main>Verify you are human <button>I am human</button></main>`,
  // 2.112: what only a picture shows. The chart is far down the page; its canvas is green, the map blue.
  '/graf': `<title>Graf</title>${css}${nav}<main><h1>Försäljning</h1>${Array.from({ length: 60 }, (_, i) => `<p>Rad ${i}</p>`).join('')}<canvas id="c" width="420" height="300"></canvas>${Array.from({ length: 60 }, (_, i) => `<p>Not ${i}</p>`).join('')}<p style="background:#d02020;height:300px">Sista ordet</p></main><script>const x=c.getContext('2d');x.fillStyle='#10a040';x.fillRect(0,0,420,300)</script>`,
  '/karta': `<title>Karta</title><body style="margin:0"><canvas id="c" width="500" height="640" style="display:block"></canvas><script>const x=c.getContext('2d');x.fillStyle='#2050d0';x.fillRect(0,0,500,640)</script>`,
  '/klocka': `<title>Klocka</title><body style="margin:0"><canvas id="c" width="500" height="600"></canvas><script>const x=c.getContext('2d');setInterval(()=>{x.fillStyle='hsl('+(Date.now()/20%360)+',90%,50%)';x.fillRect(0,0,500,600)},50)</script>`,
  '/kort': `<title>Kassa</title>${css}<main><h1>Kassa</h1><p>Betala med kort</p><iframe src="https://js.stripe.com/v3/x" style="width:400px;height:200px"></iframe></main>`,
  '/hemlig': `<title>Uppgifter</title><body style="margin:0;background:#fff"><h1 style="margin:0">Kort</h1><input name="cardnumber" value="████████" style="position:absolute;left:0;top:200px;width:480px;height:120px;font-size:90px;border:0;padding:0;color:#000">`,
  '/bokstav': `<title>Bevisa</title>${css}<main><h1>Skriv bokstäverna</h1><img src="https://hotell.example.org/captcha.png" alt="" style="width:300px;height:140px"><input name="svar"></main>`,
  '/js': `<title>App</title><body><div id="root"></div><script>setTimeout(()=>{root.innerHTML='<h1>Laddad av skript</h1><div role=button tabindex=0 onclick="this.textContent=\\'Klickad\\'">Tryck här</div>'},700)</script></body>`,
};
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak110-')), core = Number(process.env.PORT0) || 3297, llama = core + 100;
  fs.mkdirSync(path.join(dir, 'data'));
  const gpu = { name: 'Test card', vendor: 'intel', vram: 11.3 * G };
  fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 63.9 * G, gpu, gpus: [gpu], freeDisk: 900 * G, diskName: 'C' }));
  fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
  // The made-up site has an internet address for the Core, and a page without text for read_web_page.
  fs.writeFileSync(path.join(dir, 'net.js'), `const dns=require('node:dns').promises,l=dns.lookup;dns.lookup=async(h,o)=>/example\\.org$/.test(h)?[{address:'93.184.216.34',family:4}]:l(h,o);const f=global.fetch;global.fetch=async(u,o)=>String(u).startsWith('${H}/js')?new Response('<html><head><title>App</title></head><body><div id=root></div></body></html>',{status:200,headers:{'content-type':'text/html'}}):f(u,o);`);
  const reqs = path.join(dir, 'reqs.jsonl');
  const env = { ...process.env, HOME: dir, FRESH: '1', OAK_FAKE_MODELS: setup.MODEL.id, OAK_REQS: reqs, OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(core), OAK_TOKEN: 'a'.repeat(64), OAK_ENGINE_URL: `http://127.0.0.1:${llama}` };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] }), spawn('node', ['-r', path.join(dir, 'net.js'), path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ } }
  const b = await chromium.launch();
  const seen = () => fs.readFileSync(reqs, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  try {
    const start = async (scheme, width = 1180) => {
      const ctx = await b.newContext({ viewport: { width, height: 800 }, colorScheme: scheme, deviceScaleFactor: 2, userAgent: WIN_UA });
      const pctx = await b.newContext({ viewport: { width: 500, height: 640 }, deviceScaleFactor: 2 });
      await pctx.route('**/*', r => { const u = new URL(r.request().url()); const h = u.origin === H && PAGES[u.pathname]; return h ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html>' + h }) : r.abort(); });
      const pg = await ctx.newPage(); pg.setDefaultTimeout(12000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
      const w = { page: null, cdp: null, place: null, log: [], loading: false };
      const back = o => pg.evaluate(d => window.__fromWindow(d), { pane: o }).catch(() => {});
      const tellState = async () => { if (w.page) back({ state: { url: w.page.url(), title: await w.page.title().catch(() => ''), back: false, forward: false, loading: w.loading } }); };
      const go = async url => { w.loading = true; await tellState(); await w.page.goto(url).catch(() => {}); };
      const open = async () => { if (w.page) return; w.page = await pctx.newPage(); w.cdp = await pctx.newCDPSession(w.page); await w.cdp.send('Page.enable');
        w.page.on('request', r => { if (r.isNavigationRequest() && r.frame() === w.page.mainFrame()) { w.loading = true; tellState(); } });
        w.page.on('load', () => { w.loading = false; tellState(); }); w.page.on('requestfailed', () => { w.loading = false; tellState(); }); w.page.on('framenavigated', tellState); };
      let turn = Promise.resolve();
      await pg.exposeFunction('__toWindow', raw => {
        if (!raw.startsWith('pane:')) return; const m = JSON.parse(raw.slice(5)); w.log.push(m);
        turn = turn.then(async () => {
          if (m.do === 'hello') back({ ready: true });
          else if (m.do === 'open') await open();
          else if (m.do === 'go') { await open(); go(m.url); }
          else if (m.do === 'close') { if (w.page) await w.page.close(); w.page = null; }
          else if (m.do === 'place') w.place = m;
          else if (m.do === 'cdp' && m.method === w.refuse) back({ id: m.id, error: 'not allowed' });
          else if (m.do === 'cdp') { await open(); w.cdp.send(m.method, JSON.parse(m.params)).then(result => back({ id: m.id, result }), () => back({ id: m.id, error: 'Värdet hamnar inte inom det förväntade intervallet.' })); }
        });
      });
      await pg.addInitScript(() => { const ls = []; window.chrome = window.chrome || {}; window.chrome.webview = { postMessage: m => window.__toWindow(m), addEventListener: (t, f) => ls.push(f) }; window.__fromWindow = d => ls.forEach(f => f({ data: d })); });
      await pg.goto(`http://127.0.0.1:${core}/#k=${'a'.repeat(64)}`); await pg.waitForTimeout(1200);
      return { pg, w, back, close: async () => { await ctx.close(); await pctx.close(); } };
    };
    const ask = async (pg, text, steps) => { await pg.click('#new'); await pg.fill('#input', steps ? `${text} web test ${JSON.stringify(steps)}` : text); await pg.keyboard.press('Enter'); };
    const lastText = pg => pg.evaluate(() => { const a = [...document.querySelectorAll('.msg.ai')].pop(); return a ? a.innerText : ''; });
    const finish = async (pg, choose = []) => { for (let i = 0; i < 400; i++) { const c = pg.locator('.approve-card'); if (choose.length && await c.count()) { const pick = choose.shift(); if (pick.see) pick.see(await c.innerText(), await c.locator('button').allInnerTexts()); await c.locator('button', { hasText: pick.press }).first().click(); await c.waitFor({ state: 'detached' }); } if (/WEB-DONE|Stopped/.test(await lastText(pg))) return lastText(pg); await wait(100); } return 'TIMEOUT ' + await lastText(pg); };
    const got = () => seen().filter(x => 'web' in x);

    if (process.env.ONLY !== 'pictures') {                 // ONLY=pictures: just the round about pictures
    let { pg, w, back, close } = await start('light');
    check(await pg.locator('#browser-btn').isVisible(), 'the Browser button is there once the window says it has a pane');
    // A normal chat pays nothing.
    await ask(pg, 'Hello there'); await wait(3500);
    let r = seen().filter(x => x.tools).pop();
    check(r && !/browser_/.test(JSON.stringify(r)) && !/same browser/.test(JSON.stringify(r)), 'a normal chat sends no browser tools and no browser rule');
    // Asked in words: the whole way through a form.
    await ask(pg, 'Boka ett rum i webbläsaren.', [['browser_open', { url: 'hotell.example.org/' }], ['browser_type', { n: '@box Stad', text: 'Göteborg' }], ['browser_type', { n: '@list Nätter', text: '2' }], ['browser_type', { n: '@Datum', text: '2027-01-15' }], ['browser_click', { n: '@Frukost' }], ['browser_click', { n: '@Sök rum' }], ['browser_click', { n: '@Välj dubbelrum' }], ['browser_click', { n: '@Betala nu' }]]);
    let card = [], pay = [];
    let t = await finish(pg, [{ press: 'for this chat', see: (x, y) => { card = [x, y]; } }, { press: "Don't allow", see: (x, y) => { pay = [x, y]; } }]);
    check(/WEB-DONE 8/.test(t), 'a form is filled in and sent, step by step', t.slice(0, 600));
    const g = got();
    check(g[0].names.filter(n => /^browser_/.test(n)).length === 4 && g[0].rule, 'the four tools and the rule are there when the browser is asked for');
    check(/\[\d+ box Stad\]/.test(g[1].last) && /\[\d+ list Nätter: 1; choices: 1, 2, 3\]/.test(g[1].last) && !/Hidden text/.test(g[1].last), 'the page comes as text with numbered boxes, without what is hidden', g[1].last);
    check(/^The same page\./.test(g[2].last) && /Göteborg/.test(g[2].last) && !/Om oss/.test(g[2].last), 'after writing, only the changed line is sent', g[2].last);
    check(/Göteborg, 2 nätter, 2027-01-15, frukost on/.test(g[6].last), 'the site got what was written', g[6].last);
    check(/Dubbelrum valt/.test(g[7].last) && g[7].last.length < 200, 'text that comes a moment after a click is seen', g[7].last);
    check(/hotell\.example\.org/.test(card[0]) && card[1].length === 3, 'the first writing on a site asks', JSON.stringify(card));
    check(/pay, order/.test(pay[0]) && pay[1].length === 2 && /did not allow/.test(g[8].last) && !/BETALT/.test(await w.page.innerText('body')), 'a click that pays asks again, once each time, and no means no', JSON.stringify(pay) + g[8].last);
    check(w.place && w.place.show && w.place.x > .4 && Math.abs(w.place.x + w.place.w - 1) < .01, 'the pane lies in the right half', JSON.stringify(w.place));
    const mb = await pg.locator('#main').boundingBox(); check(mb.x + mb.width <= w.place.x * 1180 + 2, 'the chat is beside the pane, not under it', JSON.stringify(mb));
    const top = (await pg.locator('#panel').boundingBox()).y; check(top === 40, 'and below the title strip with Windows\' buttons', top);
    // Oakbloom's own Setup over the pane: the pane steps aside, and comes back.
    await pg.click('#open-setup'); await wait(400); check(w.place.show === false, 'Setup hides the pane'); await pg.click('#close-setup'); await wait(400); check(w.place.show === true, 'and it comes back');
    // Passwords, cookies in the way, local addresses, human checks, long pages.
    await ask(pg, 'Use the browser.', [['browser_open', { url: `${H}/in` }], ['browser_type', { n: '@Lösenord', text: 'x' }], ['browser_open', { url: `${H}/kaka` }], ['browser_click', { n: '@Läs mer' }], ['browser_click', { n: '@Godkänn alla' }], ['browser_click', { n: '@Läs mer' }], ['browser_open', { url: `http://127.0.0.1:${core}/` }], ['browser_open', { url: 'http://192.168.1.1' }], ['browser_open', { url: `${H}/robot` }], ['browser_open', { url: `${H}/om` }], ['browser_read', { part: 2 }], ['browser_read', { find: 'bastun' }], ['browser_click', { n: 9998 }]]);
    const n0 = got().length; t = await finish(pg, [{ press: 'for this chat' }]);
    const p = got().slice(-14); check(/WEB-DONE 13/.test(t), 'the second round ran', t.slice(0, 500));
    check(/only the user fills this in/.test(p[1].last) && !/hemligt123/.test(JSON.stringify(got())), 'a password is never read', p[1].last);
    check(/only the user fills in passwords/.test(p[2].last), 'or written', p[2].last);
    check(p[3].last.indexOf('Godkänn alla') < p[3].last.indexOf('Läs mer'), 'what lies on top of the page comes first', p[3].last);
    check(/lies over it.*kakor/.test(p[4].last), 'a covered button says what is in the way', p[4].last);
    check(/(changed|gone|closed)/.test(p[5].last) && await w.page.title() !== 'x', 'closing it works', p[5].last);
    check(/local network addresses are blocked/.test(p[7].last) && /local network/.test(p[8].last), "Oakbloom's own address and the home network are refused", p[7].last + p[8].last);
    check(/That is for the user/.test(p[9].last) && !/\[\d+/.test(p[9].last), 'a "are you human" page is left to the user', p[9].last);
    check(/Part 1 of \d/.test(p[10].last) && p[10].last.length < 6400 && /Part 2 of/.test(p[11].last) && !/Stycke 1 om/.test(p[11].last), 'a long page comes in parts', p[10].last.slice(-200));
    check(/Stycke 251.*bastun/.test(p[12].last) && p[12].last.length < 600, 'finding a word gives the lines around it', p[12].last);
    check(/no number 9998/.test(p[13].last), 'a made-up number is refused', p[13].last);
    // The user's part: an address, a search, closing.
    await pg.fill('.web-addr', 'hotell.example.org/om'); await pg.press('.web-addr', 'Enter'); await wait(600);
    check(w.log.filter(m => m.do === 'go').pop().url === `${H}/om`.replace(/$/, '') && await pg.inputValue('.web-addr') === 'hotell.example.org/om', 'an address typed by the user opens');
    await pg.fill('.web-addr', 'väder Göteborg'); await pg.press('.web-addr', 'Enter'); await wait(300);
    check(/^https:\/\/duckduckgo\.com\/\?q=v/.test(w.log.filter(m => m.do === 'go').pop().url), 'words are searched for');
    await back({ download: { id: 'd1', name: 'karta.pdf', host: 'hotell.example.org' } }); await wait(150);
    check(/Save "karta\.pdf"/.test(await pg.innerText('.web-downloads')), 'a download asks first'); await pg.click('.web-downloads button >> text=Cancel'); await wait(100);
    check(w.log.some(m => m.do === 'download' && m.id === 'd1' && m.ok === false), 'and can be refused');
    await pg.click('.web-close'); await wait(300); check(w.page === null && await pg.locator('#panel').isHidden(), 'the cross closes the pane and its page');
    // A page that needs a real browser brings the tools by itself.
    await ask(pg, 'Read the page.', [['read_web_page', { url: `${H}/js` }], ['browser_open', { url: `${H}/js` }], ['browser_click', { n: '@Tryck' }]]);
    t = await finish(pg, [{ press: 'Allow' }]); const j = got().slice(-4);
    check(!/browser_/.test(j[0].names.join()) && /browser_open/.test(j[1].last) && /browser_open/.test(j[1].names.join()), 'a page without text brings the browser tools', t.slice(0, 300));
    check(/Laddad av skript/.test(j[2].last) && /Klickad/.test(j[3].last), 'and the browser waits for its scripts', j[2].last + j[3].last);
    // Take over stops the answer.
    await ask(pg, 'Use the browser.', [['browser_open', { url: `${H}/` }], ['browser_read', { find: 'a' }], ['browser_read', {}], ['browser_open', { url: `${H}/om` }], ['browser_open', { url: `${H}/` }], ['browser_open', { url: `${H}/om` }]]);
    await pg.locator('.web-strip:not([hidden]) button').first().click(); t = await finish(pg); check(/Stopped/.test(t), 'Take over stops the model', t.slice(0, 200)); await wait(300);
    check(await pg.locator('.web-strip').first().isHidden(), 'and the line about the model goes');
    check(pg.errs.length === 0, `no page errors ${pg.errs.join(' | ')}`);
    await close();

    // A long page whose search is in a menu, which comes last: it is named at the top.
    { const s = await start('light'), q = s.pg;
      await ask(q, 'Hitta en frisör'); await wait(3500);      // and asked for misspelled, in a chat that began without it
      await q.fill('#input', `kan du öppna i den inbyda webläsaren web test ${JSON.stringify([['browser_open', { url: `${H}/lang` }]])}`); await q.keyboard.press('Enter'); await finish(q);
      check(/To search this site: \[\d+ button Sök/.test(got().slice(-1)[0].last), 'the search in a menu is named at the top of a long page', got().slice(-1)[0].last.slice(0, 200));
      await q.click('.web-close'); await s.close(); }
    // The same menus on the next page are left out, numbers go on from page to page, a box without a name is named in words.
    { const s = await start('light'), q = s.pg;
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/m1` }], ['browser_click', { n: '@checkbox' }], ['browser_click', { n: '@Till två' }], ['browser_read', { find: 'Avdelning 7' }], ['browser_open', { url: `${H}/borta` }]]);
      let said = ''; await finish(q, [{ press: 'for this chat', see: x => { said = x; } }]); check(/a checkbox without a name/.test(said), 'the question names a box that has no name in words', said); const g = got().slice(-5).map(x => x.last);
      check(/Avdelning 7/.test(g[0]) && /menus are as on the page before/.test(g[2]) && !/Avdelning 7/.test(g[2]) && /Nytt här/.test(g[2]) && /Innehåll två/.test(g[2]), 'menus seen before are left out, new lines in them stay', g[2].slice(0, 500));
      const n = t => Math.min(...[...t.matchAll(/\[(\d+) Avdelning/g)].map(x => +x[1]));
      check(n(g[3]) > n(g[0]) + 11, 'numbers go on from page to page', g[3].slice(0, 300));
      check(/does not seem to exist. The site's front page is https:\/\/hotell/.test(g[4]), 'a missing page names the front page', g[4].slice(0, 300));
      await q.click('.web-close'); await s.close(); }
    }
    // 2.145.1: the workspace's look_at_page used on the page in the pane gives the pane's picture.
    { const s = await start('light'), q = s.pg;
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/graf` }], ['look_at_page', { file: 'Graf - Hotell' }], ['look_at_page', { file: 'finns-inte.html' }]]);
      const t = await finish(q), g = got().slice(-3); check(/WEB-DONE 3/.test(t) && /Looking at the page/.test(t), 'look_at_page on the pane\'s page is shown as looking at the page', t.slice(0, 300));
      check(g[1].pics.length === 1 && /The screenshot follows/.test(g[1].last), 'and the model gets its picture', g[1].last.slice(0, 200));
      check(/^Error: there is no tool called look_at_page/.test(g[2].last) && g[2].pics.length === 1, 'a file of the workspace is not taken as the page (this chat has no workspace)', g[2].last.slice(0, 200));
      await s.close(); }
    // 2.112: pictures. What is drawn comes into view, a map without text gives a picture by itself, the size stays small.
    { const s = await start('light'), q = s.pg;
      const colour = async url => q.evaluate(async u => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const at = (a, b) => [...x.getImageData(Math.round(i.width * a), Math.round(i.height * b), 1, 1).data].slice(0, 3);
        let dark = 0; const d = x.getImageData(0, Math.round(i.height * 0.33), i.width, Math.round(i.height * 0.15)).data; for (let k = 0; k < d.length; k += 4) if (d[k] < 90) dark++; return { w: i.width, h: i.height, mid: at(.4, .5), dark: dark / (d.length / 4) }; }, url);
      const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 25);
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/graf` }], ['browser_read', { picture: true }], ['browser_read', { picture: true, find: 'Sista ordet' }], ['browser_open', { url: `${H}/karta` }], ['browser_open', { url: `${H}/kort` }], ['browser_read', { picture: true }], ['browser_open', { url: `${H}/bokstav` }], ['browser_read', { picture: true }], ['browser_open', { url: `${H}/hemlig` }], ['browser_read', { picture: 'true' }], ['browser_open', { url: `${H}/robot` }], ['browser_read', { picture: true }]]);
      const t = await finish(q); check(/WEB-DONE 12/.test(t), 'the picture round ran', t.slice(0, 400));
      const g = got().slice(-13);
      check(/\(A drawing, chart or map: browser_read with picture shows it\.\)/.test(g[1].last) && !g[1].pics.length, 'the text says that there is a chart, without a picture yet', g[1].last.slice(0, 300));
      const a = g[2].pics.length === 1 ? await colour(g[2].pics[0]) : null;
      check(a && near(a.mid, [16, 160, 64]) && /The screenshot follows/.test(g[2].last) && g[2].last.length < 300, 'the chart far down the page comes into the picture', JSON.stringify(a) + g[2].last);
      check(a && a.w === 500 && a.h === 640, 'one point of the page is one point of the picture, also on a sharp screen', JSON.stringify(a));
      const c = g[3].pics.length === 2 ? await colour(g[3].pics[1]) : null; check(c && near(c.mid, [208, 32, 32]), 'a word asked for comes into the picture', JSON.stringify(c));
      const m = g[4].pics.length === 2 ? await colour(g[4].pics[1]) : null; check(m && near(m.mid, [32, 80, 208]) && /no text that can be read/.test(g[4].last), 'a map without text gives a picture at once, and the oldest one goes', JSON.stringify(m) + g[4].last);
      check(/payment/.test(g[6].last) && /no picture/.test(g[6].last), 'no picture of a payment service\'s boxes', g[6].last);
      check(/test for humans/.test(g[8].last), 'no picture of a test for humans', g[8].last);
      const k = await colour(g[10].pics[g[10].pics.length - 1]); check(k.dark > 0.005 && k.dark < 0.35, 'what is written in a card box is dots in the picture', JSON.stringify(k));
      check(/asks whether its visitor is a human/.test(g[12].last) && g[12].last.indexOf('screenshot') < 0, 'nor of a page that asks if you are human', g[12].last);
      if (OUT) for (const dark of [false, true]) { await q.emulateMedia({ colorScheme: dark ? 'dark' : 'light' }); await wait(300); await q.screenshot({ path: path.join(OUT, `picture_${dark ? 'dark' : 'light'}.png`) }); }
      // A big pane: the picture is made smaller. A window that takes no pictures (an older one): the model is told so.
      await s.w.page.setViewportSize({ width: 1300, height: 1200 });
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/graf` }], ['browser_read', { picture: true }]]); await finish(q);
      const z = await colour(got().slice(-1)[0].pics[0]); check(Math.abs(z.w * z.h / 1200000 - 1) < 0.02, 'a big pane gives a picture of the same cost', JSON.stringify(z));
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/klocka` }], ['browser_read', { picture: true }], ['browser_read', { picture: true }], ['browser_open', { url: `${H}/karta` }], ['browser_read', { picture: true, find: 'x' }], ['browser_read', { picture: true, find: 'x' }]]); await finish(q);
      const y = got().slice(-7); check(!/already did exactly/.test(y[3].last) && y[3].pics.length === 2 && y[3].pics[0] !== y[3].pics[1], 'a new picture of a page that has changed is not called a repeat', y[3].last);
      check(/already did exactly/.test(y[6].last), 'the very same picture again is', y[6].last);
      s.w.refuse = 'Page.captureScreenshot';
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/karta` }], ['browser_read', { picture: true }]]); await finish(q);
      const o = got().slice(-2); check(/the user can see it/.test(o[0].last) && /no picture could be taken/.test(o[1].last), 'without a picture the model is told why', o[0].last + o[1].last);
      await q.click('.web-close'); await s.close(); }
    // A narrow window: the pane lies over the chat, so it goes aside while a question waits there.
    { const s = await start('light', 860), q = s.pg;
      await ask(q, 'Use the browser.', [['browser_open', { url: `${H}/` }], ['browser_type', { n: '@box Stad', text: 'Lund' }]]);
      await q.locator('.approve-card').waitFor(); await wait(400);
      check(await q.locator('#panel').isHidden() && !s.w.place.show, 'in a narrow window the pane goes aside for the question');
      await q.locator('.approve-card button', { hasText: 'for this chat' }).click({ timeout: 4000 }); await finish(q); await wait(400);
      check(await q.locator('#panel').isVisible() && s.w.place.show, 'and comes back after the answer');
      await q.click('.web-close'); await q.click('#browser-btn'); await wait(500);
      check(/hotell/.test(await q.inputValue('.web-addr')), 'opened again, the address box shows the last page', await q.inputValue('.web-addr'));
      await q.click('.web-close'); await s.close(); }

    if (OUT && !process.env.ONLY) for (const scheme of ['light', 'dark']) for (const width of [1180, 1440]) {
      const s = await start(scheme, width); const q = s.pg;
      await ask(q, 'Boka ett rum i webbläsaren.', [['browser_open', { url: `${H}/` }], ['browser_type', { n: '@box Stad', text: 'Göteborg' }], ['browser_click', { n: '@Sök rum' }]]);
      const pic = async name => {                       // the pane's page is laid in where the window would show it
        const m = s.w.place, box = m && m.show && { x: m.x * width, y: m.y * 800, w: m.w * width, h: m.h * 800 };
        if (box && s.w.page) { await s.w.page.setViewportSize({ width: Math.round(box.w), height: Math.round(box.h) }); const png = (await s.w.page.screenshot()).toString('base64'); await q.evaluate(([bx, d]) => { let i = document.getElementById('__p'); if (!i) { i = new Image(); i.id = '__p'; document.body.append(i); } i.style.cssText = `position:fixed;z-index:99;pointer-events:none;left:${bx.x}px;top:${bx.y}px;width:${bx.w}px;height:${bx.h}px`; i.src = 'data:image/png;base64,' + d; }, [box, png]); await wait(150); }
        await q.screenshot({ path: path.join(OUT, `${name}_${width}_${scheme}.png`) }); await q.evaluate(() => { const i = document.getElementById('__p'); if (i) i.remove(); });
      };
      await q.locator('.approve-card').waitFor(); await wait(300); await pic('ask');
      await q.locator('.approve-card button', { hasText: 'for this chat' }).click(); await finish(q); await wait(300); await pic('done');
      await q.click('.web-close'); await q.click('#browser-btn'); await wait(300); await s.close();
    }
  } finally { await b.close(); kids.forEach(k => k.kill()); if (bad) console.log(fs.readFileSync(path.join(dir, 'log'), 'utf8').split('\n').filter(l => /rror|browser/i.test(l)).slice(-15).join('\n')); }
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})();
