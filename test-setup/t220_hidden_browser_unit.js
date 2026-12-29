// 2.209: no browser that Oakbloom starts out of sight signs in with the user's account, and each has one --disable-features only.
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
assert.equal(n, 2); console.log('T220 HIDDEN BROWSER PASSED');
