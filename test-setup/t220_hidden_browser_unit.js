// 2.209, 2.221: no browser that Oakbloom starts out of sight signs in with the user's account, and each has one --disable-features only.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), LIB = path.join(__dirname, '../app/core/lib'), { NO_SIGN_IN } = require(path.join(LIB, 'preview.js'));
assert(/^--disable-features=.*\bmsImplicitSignin\b/.test(NO_SIGN_IN)); let n = 0;
for (const f of fs.readdirSync(LIB).filter(f => /\.m?js$/.test(f))) {
  const t = fs.readFileSync(path.join(LIB, f), 'utf8');
  for (const m of t.matchAll(/'--headless=new'[^\n]*\n[^\n]*/g)) { n++; assert(m[0].includes('NO_SIGN_IN'), `${f}: a hidden browser without NO_SIGN_IN`); }
  assert(!(t.match(/'--disable-features=/g) || []).length || (f === 'preview.js' && t.match(/'--disable-features=/g).length === 1), `${f}: a second --disable-features would switch the first off`);
}
{ const os = require('os'), { sweepProfiles } = require(path.join(LIB, 'preview.js')), t = fs.mkdtempSync(path.join(os.tmpdir(), 't220-')), data = path.join(t, 'data'), then = new Date(Date.now() - 3600000);
  const dir = (p, file, old = true) => { fs.mkdirSync(p, { recursive: true }); if (file) fs.writeFileSync(path.join(p, file), 'x'); if (old) fs.utimesSync(p, then, then); return p; };
  const go = [dir(path.join(t, 'oakbloom-look-12-345'), 'Local State'), dir(path.join(data, 'pages', 'scanruler'), 'Local State')];
  const stay = [dir(path.join(t, 'oakbloom-look-12-999'), 'Local State', false), dir(path.join(t, 'oakbloom-look-mine')), dir(path.join(t, 'Edge'), 'Local State'), dir(path.join(data, 'pages', 'notes'), 'a.txt'), dir(path.join(data, 'chats'), 'Local State')];
  assert.equal(sweepProfiles(data, { tmp: t }), 2); for (const p of go) assert(!fs.existsSync(p), p); for (const p of stay) assert(fs.existsSync(p), p); assert.equal(sweepProfiles(path.join(t, 'none'), { tmp: path.join(t, 'none') }), 0); fs.rmSync(t, { recursive: true }); }
// 2.221: the browser does not try the user's Windows password either: its answer is in the profile before each start, and the rest of the profile stays.
{ const os = require('os'), { noPasswordTry } = require(path.join(LIB, 'preview.js')), d = fs.mkdtempSync(path.join(os.tmpdir(), 't220-')), f = path.join(d, 'Local State'), read = () => JSON.parse(fs.readFileSync(f, 'utf8'));
  noPasswordTry(d, false); assert(!fs.existsSync(f), 'Windows only'); noPasswordTry(d, true); let pm = read().password_manager;
  assert.strictEqual(pm.os_password_blank, false); assert.match(pm.os_password_last_changed, /^\d{17}$/); assert(BigInt(pm.os_password_last_changed) > (BigInt(Date.now()) + 11644473600000n) * 1000n);
  fs.writeFileSync(f, JSON.stringify({ os_crypt: { k: 1 }, password_manager: { os_password_last_changed: '5', other: 2 } })); noPasswordTry(d, true); const s = read();
  assert.deepStrictEqual([s.os_crypt, s.password_manager.other, s.password_manager.os_password_last_changed.length], [{ k: 1 }, 2, 17]); fs.writeFileSync(f, '{broken'); noPasswordTry(d, true); assert(read().password_manager); fs.rmSync(d, { recursive: true });
  for (const [file, start] of [['preview.js', 'const child = spawn('], ['livepage.js', 'const c = child = spawn(']]) { const t = fs.readFileSync(path.join(LIB, file), 'utf8'), at = t.indexOf(start); assert(at > 0 && t.slice(0, at).includes('\n  noPasswordTry(profileDir);') || t.slice(at - 60, at).includes('noPasswordTry(profileDir);'), `${file}: starts a browser without noPasswordTry`); } }
// The Playwright connector: on Windows a new profile with the answer in the place of --isolated, and nothing else is changed.
{ const os = require('os'), { connectorProfile } = require(path.join(LIB, 'preview.js')), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't220-')), go = (args, win = true) => connectorProfile(args, { win, tmp }), pw = ['npx-cli.js', '-y', '@playwright/mcp@0.0.87', '--browser', 'msedge', '--isolated', '--output-dir', 'x'];
  const a = go(pw), b = go(pw); assert.deepStrictEqual(a.args, [...pw.slice(0, 5), '--user-data-dir', a.dir, ...pw.slice(6)]); assert.notEqual(a.dir, b.dir); assert(fs.existsSync(path.join(a.dir, 'Local State')));
  for (const args of [pw.filter(x => x !== '--isolated'), ['other', '--isolated'], [...pw, '--user-data-dir=c']]) assert.equal(go(args), null); assert.equal(go(pw, false), null);
  const { sweepProfiles } = require(path.join(LIB, 'preview.js')), other = path.join(tmp, 'oakbloom-connector-1-abc'), then = new Date(Date.now() - 2 * 86400000); fs.mkdirSync(other); assert.equal(sweepProfiles(null, { tmp }), 0);
  for (const d of [other, a.dir]) fs.utimesSync(d, then, then); assert.equal(sweepProfiles(null, { tmp }), 1); assert(fs.existsSync(a.dir) && !fs.existsSync(other)); fs.rmSync(tmp, { recursive: true }); }
assert.equal(n, 2); console.log('T220 HIDDEN BROWSER PASSED');
