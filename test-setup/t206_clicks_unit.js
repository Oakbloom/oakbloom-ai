// 2.206: several clicks in one look at a page: a quiz behind a start menu took one look for each click.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const p = require('../app/core/lib/preview');
const S = p.clickSteps;
assert.deepStrictEqual(S(undefined), []); assert.deepStrictEqual(S(false), []); assert.deepStrictEqual(S(true), [true]);
assert.deepStrictEqual(S('Play'), ['Play']); assert.deepStrictEqual(S('120, 40'), ['120, 40']); assert.deepStrictEqual(S([120, 40]), [[120, 40]]);
assert.deepStrictEqual(S('Play; Easy ;OK;'), ['Play', 'Easy', 'OK']); assert.deepStrictEqual(S('Play\n10,20'), ['Play', '10,20']);
assert.deepStrictEqual(S(['Play', [10, 20], '']), ['Play', [10, 20]]); assert.deepStrictEqual(S('["Play","Easy"]'), ['Play', 'Easy']);
assert.deepStrictEqual(S('7, 527, 344'), ['7', '527, 344']); assert.deepStrictEqual(S('1200, 40'), ['1200, 40']); assert.deepStrictEqual(S('Yes, go'), ['Yes, go']); assert.deepStrictEqual(S('[X] Close'), ['[X] Close']); assert.strictEqual(S('a;'.repeat(50)).length, 40);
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
  // 2.215: writing in a field: the click, then the text, in one value or letter by letter; keys after it; and letters that no field took
  fs.writeFileSync(f, `<title>freezer</title><input id=q placeholder="Sök i frysen" oninput="document.title='q:'+this.value" onkeydown="if(event.key==='Enter')document.title+='!'"><ul><li>Lax 2024</li><li>Glass</li></ul><button onclick="document.title='added'">Lägg till</button>`);
  r = await look('60,20; L; a; x'); assert(/title "q:Lax"/.test(r.text) && /clicked at 60, 20, then wrote "Lax" in the field\./.test(r.text), r.text);
  r = await look('Sök i frysen; lax; Enter'); assert(/title "q:lax!"/.test(r.text) && /wrote "lax" in the field, then pressed Enter/.test(r.text), r.text);
  r = await look('Sök; Räksmörgås; Lägg till'); assert(/title "added"/.test(r.text) && /wrote "Räksmörgås" in the field, then on "Lägg till"/.test(r.text), r.text);
  r = await p.lookTool({ file: 'q.html', click: 'q', keys: ['g', 'å', 's'] }, f); assert(/title "q:gås"/.test(r.text) && !/No text field|Unknown/.test(r.text), r.text);
  r = await p.lookTool({ file: 'q.html', keys: ['l', 'a', 'x'] }, f); assert(/title "freezer"/.test(r.text) && /No text field was in use.*click "Sök i frysen; the text"/.test(r.text), r.text);
  fs.writeFileSync(f, '<title>game</title><canvas></canvas>'); r = await p.lookTool({ file: 'q.html', keys: ['w', 'a', 's'] }, f); assert(!/No text field/.test(r.text), r.text);
  // 2.215: any one character is a key (a calculator got 1235 for 1, 2, +, 3, =, 5)
  fs.writeFileSync(f, "<title>-</title><script>let t='';addEventListener('keydown',e=>{t+=e.key;document.title=t})</script>"); r = await p.lookTool({ file: 'q.html', keys: ['1', '2', '+', '3', '=', '*', '?', 'Nope'] }, f); assert(/title "12\+3=\*\?"/.test(r.text) && /Unknown key names \(not pressed\): Nope\./.test(r.text), r.text);
  // A page that looks right while its buttons fail: Oakbloom presses them (seen: a times tables page that never got to its first question)
  const page = async h => { fs.writeFileSync(f, h); return p.lookTool({ file: 'q.html' }, f); };
  r = await page('<title>t</title><button onclick="go(2)">2</button><button onclick="go(3)">3</button><script>const s = { now: null }; function go(t) { if (s.now.a) s.now = t; }</script>');
  assert(/pressing "2": TypeError: Cannot read properties of null/.test(r.text) && r.summary === '1 error', r.text);
  r = await page(`<title>deep</title><button onclick="this.outerHTML='<button onclick=nope()>Go</button>'">Start</button><button onclick="alert(1); confirm(2)">Help</button>`);
  assert(/pressing "Go": ReferenceError: nope is not defined/.test(r.text), 'what appears is pressed first: ' + r.text);
  r = await page('<title>ok</title><button id=a>One</button><button id=b onclick="alert(1); document.title=2">Two</button><script>a.addEventListener("click", () => console.error("x"))</script>');
  assert(/errors: none, also when 2 of its buttons were pressed/.test(r.text) && /title "ok"/.test(r.text) && r.image.length > 100, r.text);
  r = await page('<title>none</title><p>text</p><form action="http://127.0.0.1:1/"><button>Send</button></form>'); assert(/JavaScript errors: none\.$/m.test(r.text), r.text);
  r = await page('<title>stuck</title><button onclick="for(;;);">Loop</button>'); assert(/pressing a button makes the page hang/.test(r.text), r.text);
  fs.writeFileSync(f, '<title>same</title><button>A</button><p>x</p>'); const again = []; for (let i = 0; i < 3; i++) again.push((await look(i ? 'A' : undefined)).text);
  assert(!/answer the user now/.test(again[0] + again[1]) && /look 3 at this page, unchanged and without an error/.test(again[2]), again[2]);
  fs.writeFileSync(f, '<title>same</title><button>B</button><p>changed</p>'); assert(!/answer the user now/.test((await look()).text), 'a changed page counts anew');
  fs.rmSync(T, { recursive: true, force: true });
  console.log('T206 CLICKS PASSED (in a real browser)');
})().catch(e => { console.error(e); process.exit(1); });
