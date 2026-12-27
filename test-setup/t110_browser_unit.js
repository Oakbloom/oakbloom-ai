// 2.110, the browser pane: when a chat asks for the browser, which clicks are always asked about, and that a chat that
// does not use it gets nothing.  node t110_browser_unit.js
'use strict';
const assert = require('assert');
const B = require('../app/core/lib/browser');
for (const t of ['use the browser to find a hotel', 'Open the browser', 'öppna webbläsaren', 'Boka ett rum i webbläsaren', 'använd din webbläsare', 'do it with your built-in browser', 'look it up in the browser', 'Sök med den inbyggda webbläsaren', "check the price in Oakbloom's browser"])
  assert(B.askedFor(t), 'asked for: ' + t);
for (const t of ['make a game that runs in the browser', 'gör ett spel i webbläsaren', 'write a script that works in the browser', 'which browser is best?', 'My browser is slow', 'build an html page I can open in my browser', 'vilken webbläsare är snabbast?', 'use a browser-based editor', ''])
  assert(!B.askedFor(t), 'not asked for: ' + t);
// 2.110.1: misspelled, as people write (the first is from a real chat, where no browser came).
for (const t of ['kan du öppna i den inbyda webläsaren', 'visa den i webläsaren', 'öppna webläsaren', 'öppna den i webb läsaren', 'öppna i webbläsarn', 'kan du öppna dem i browsern', 'öppna browsern', 'use the brower', 'open it in the bulit-in browser', 'open it in your borwser', 'använd inbygda webbläsaren', 'Öppna I WEBLÄSAREN'])
  assert(B.askedFor(t), 'asked for: ' + t);
for (const t of ['browse the web for news', 'I like to browse in the evening', 'gör ett spel i webläsaren', 'vilken webläsare är bäst?', 'Hitta en frisör i Järfälla', 'open the drawer', 'use the brewer', 'öppna den inbyggda ugnen', 'läs i webbläsarhistoriken'])
  assert(!B.askedFor(t), 'not asked for: ' + t);
for (const t of ['Pay now', 'Buy', 'Place order', 'Delete', 'Betala', 'Köp', 'Slutför köp', 'Till kassan', 'Radera konto']) assert(B.HEAVY.test(t), 'always asked: ' + t);
for (const t of ['Search', 'Sök rum', 'Payment methods explained', 'Next', 'Läs mer', 'Köpenhamn']) assert(!B.HEAVY.test(t), 'not heavy: ' + t);

(async () => {
  const b = B.make({ check: async u => new URL(u) });
  // No window with a pane: nothing is offered, whatever the user writes, and a page that needs scripts does not wake it.
  let v = b.forChat('c1', { said: 'use the browser' });
  assert.deepStrictEqual(v.DEFS, []); assert(!v.has('browser_open')); assert(!v.wake());
  const sent = [], res = { writableEnded: false, write: s => sent.push(s), on() {} };
  b.attach(res);
  v = b.forChat('c2', { said: 'hello' }); assert.deepStrictEqual(v.DEFS, [], 'a normal chat gets nothing'); assert.strictEqual(v.version, 0);
  assert(v.wake()); assert.strictEqual(v.DEFS.length, 4); assert.strictEqual(v.version, 1, 'the tool list is built again');
  assert.strictEqual(b.forChat('c2', { said: 'hello' }).DEFS.length, 4, 'and stays in that chat, so the start of the chat does not change back');
  assert.deepStrictEqual(b.forChat('c3', { said: 'hello' }).DEFS, []);
  b.fromPage({ state: { open: true, url: 'https://example.org/', title: 'x' } });
  assert.strictEqual(b.forChat('c4', { said: 'what does this page say?' }).DEFS.length, 4, 'an open pane is offered');
  // 2.145.1: look_at_page with the title or address of the page in the pane means the browser; the workspace's own files do not.
  v = b.forChat('c5', { said: 'look at the page' });
  const look = file => { const m = v.meant('look_at_page', { file }); return m && [m.name, m.args]; };
  assert.deepStrictEqual(look('Boston Terrier - Wikipedia'), ['browser_read', { picture: true }]);
  assert.deepStrictEqual(look('https://example.org'), ['browser_read', { picture: true }]);
  assert.deepStrictEqual(look('https://example.org/a.html'), ['browser_open', { url: 'https://example.org/a.html' }]);
  for (const f of ['snake.html', 'pump.SVG', '']) assert.strictEqual(look(f), null, 'a file of the workspace: ' + f);
  assert.strictEqual(v.meant('read_file', { file: 'x' }), null); assert.strictEqual(v.meant('look_at_page', null), null);
  b.fromPage({ state: { open: true, url: '', title: '' } }); assert.strictEqual(look('x'), null, 'no page in the pane');
  console.log('T110 BROWSER UNIT PASSED');
})().catch(e => { console.error(e); process.exit(1); });
