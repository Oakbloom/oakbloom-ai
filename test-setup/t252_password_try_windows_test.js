// 2.221: on a throwaway Windows (administrator): looking at pages is no failed sign-in of the user's Windows account. Counts the Security
// log's failed sign-ins (event 4625) by a browser: first with the protection taken out, so that it is known that this test sees the fault.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { execFileSync } = require('child_process');
if (process.platform !== 'win32') { console.log('Windows only'); process.exit(0); }
const LIB = path.join(__dirname, '../app/core/lib'), { client } = require(path.join(__dirname, '../app/core/lib/mcp.js')), T = fs.mkdtempSync(path.join(os.tmpdir(), 't252-')), page = path.join(T, 'page.html');
const sleep = ms => new Promise(r => setTimeout(r, ms)), ps = c => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', c], { encoding: 'utf8' }).trim();
const failed = () => Number(ps("@(Get-WinEvent -FilterHashtable @{LogName='Security';Id=4625} -ErrorAction SilentlyContinue | Where-Object { $_.Properties[18].Value -match '(msedge|chrome|brave)\\.exe$' }).Count"));
const bad = () => ps("([ADSI]\"WinNT://./$env:USERNAME,user\").BadPasswordAttempts.Value");
fs.writeFileSync(page, '<title>A page</title><button onclick="document.title=1">Go</button><h1>Hello</h1>');

(async () => {
  execFileSync('auditpol.exe', ['/set', '/subcategory:{0CCE9215-69AE-11D9-BED3-505054503030}', '/failure:enable']);   // "Logon", in any language
  const now = require(path.join(LIB, 'preview.js')); console.log('browser:', now.browserPath());
  // The same file without the protection.
  const src = fs.readFileSync(path.join(LIB, 'preview.js'), 'utf8'), without = src.replace('\n  noPasswordTry(profileDir);', ''); assert.notEqual(without, src);
  const old = new module.constructor(path.join(LIB, 'preview.js')); old.filename = path.join(LIB, 'preview.js'); old.paths = module.paths; old._compile(without, old.filename);
  const round = async (name, job, times = 3) => { const a = failed(); for (let i = 0; i < times; i++) await job(i); await sleep(4000); const n = failed() - a; console.log(`${name}: ${times} starts, ${n} failed sign-ins (bad password count ${bad()})`); return n; };
  const looks = lib => async i => { const r = await lib.look({ file: page, wait: 2, profileDir: path.join(T, `p-${Date.now()}-${i}`) }); assert.equal(r.title, 'A page'); assert(r.png.length > 1000); };
  const before = await round('a look without the protection', looks(old.exports)), after = await round('a look', looks(now));
  const pages = require(path.join(LIB, 'livepage.js')).make({ dataDir: T });
  const live = await round('a page kept open', async i => { const p = await pages.open(`kept${i}`, { url: 'file:///' + page.replace(/\\/g, '/') }); await sleep(3000); p.close(); await sleep(1500); }, 2);
  // The Playwright connector, started the way Oakbloom starts it.
  const entry = require(path.join(LIB, 'toolbox.js')).CATALOG.find(d => d.id === 'playwright'), conn = { id: 'pw', ...entry.connector(path.join(T, 'pw', '1'), { browser: now.browserPath() }, entry.fallback) };
  const left = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('oakbloom-connector-')).length;
  const pw = await round('the Playwright browser', async () => {
    const c = client(conn, t => console.log(t)); await c.start(); const r = JSON.stringify(await c.call('browser_navigate', { url: 'data:text/html,<title>A page</title>' }));
    assert(/A page/.test(r) && !/"isError":true/.test(r), r.slice(0, 600)); assert.equal(left(), 1); await sleep(4000); await c.stop(); await sleep(7000);
  }, 2);
  console.log('connector profiles left behind:', left());
  assert(before > 0, 'this Windows does not show the fault, so the rounds after it prove nothing'); assert.equal(after, 0); assert.equal(live, 0); assert.equal(pw, 0); assert.equal(left(), 0);
  console.log('T252 PASSWORD TRY PASSED'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
