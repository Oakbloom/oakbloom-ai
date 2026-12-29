// 2.206: several clicks in one look at a page: a quiz behind a start menu took one look for each click.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const p = require('../app/core/lib/preview');
const S = p.clickSteps;
assert.deepStrictEqual(S(undefined), []); assert.deepStrictEqual(S(false), []); assert.deepStrictEqual(S(true), [true]);
assert.deepStrictEqual(S('Play'), ['Play']); assert.deepStrictEqual(S('120, 40'), ['120, 40']); assert.deepStrictEqual(S([120, 40]), [[120, 40]]);
assert.deepStrictEqual(S('Play; Easy ;OK;'), ['Play', 'Easy', 'OK']); assert.deepStrictEqual(S('Play\n10,20'), ['Play', '10,20']);
assert.deepStrictEqual(S(['Play', [10, 20], '']), ['Play', [10, 20]]); assert.deepStrictEqual(S('["Play","Easy"]'), ['Play', 'Easy']);
assert.deepStrictEqual(S('[X] Close'), ['[X] Close']); assert.strictEqual(S('a;'.repeat(50)).length, 12);
assert(/click "Play; Easy"/.test(p.label({ file: 'q.html', click: ['Play', 'Easy'] })));
(async () => {
  if (!p.browserPath()) return console.log('T206 CLICKS PASSED (no browser here: only the list)');
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'oak206-')), f = path.join(T, 'q.html');
  fs.writeFileSync(f, `<title>menu</title><button id=a onclick="document.title='levels';this.remove();b.hidden=false">Play</button>
    <button id=b hidden onclick="document.title='question';this.remove();c.hidden=false">Easy</button><button id=c hidden onclick="document.title='right!'">Paris</button>`);
  const look = click => p.lookTool({ file: 'q.html', click }, f);
  let r = await look('Play'); assert(/title "levels"/.test(r.text) && /Then clicked on "Play"\./.test(r.text), r.text);
  r = await look('Play; Easy; Paris'); assert(/title "right!"/.test(r.text) && /clicked on "Play", then on "Easy", then on "Paris"/.test(r.text), r.text);
  r = await look(['Play', 'Hard', 'Paris']); assert(/title "levels"/.test(r.text) && /Then clicked on "Play"\./.test(r.text) && /Click: nothing with the text "Hard"/.test(r.text), r.text);
  r = await look('Nope'); assert(/Click: nothing with the text "Nope"/.test(r.text) && !/Then clicked/.test(r.text), r.text);
  fs.rmSync(T, { recursive: true, force: true });
  console.log('T206 CLICKS PASSED (in a real browser)');
})().catch(e => { console.error(e); process.exit(1); });
