// 2.206 "Print or save as PDF": the window on Linux must print by itself. WebKitGTK's own window.print() waits until nothing
// is loading any more, and Oakbloom's page always has one request open (/api/presence), so nothing ever happened.
//   node t210_print_unit.js
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const read = f => fs.readFileSync(path.join(__dirname, '../app', f), 'utf8');
const page = read('core/ui/app.js'), win = read('linux/window.js'), css = read('core/ui/style.css');

// The page's part, run for real: which of the two ways is taken, and what is said when the chat can't be opened.
const src = page.slice(page.indexOf('async function printChat'), page.indexOf('// 2.135: paper is white'));
const make = (GNOMEWIN, paper = null) => {
  const seen = []; let answer;
  const f = new Function('GNOMEWIN', 'state', 'openChat', 'flashHint', 'sayToWindow', 'window', 'setTimeout', 'fromWindow', 'paperName', 'clearPaper', 'paper', `${src}; return printChat;`)(
    GNOMEWIN, { current: { id: 'a' } }, async id => { if (id === 'gone') throw new Error('not found'); seen.push(`open ${id}`); },
    t => seen.push(t), m => seen.push(`window: ${m}`), { print: () => seen.push('window.print') }, g => g(), g => { answer = g; }, on => seen.push(on ? 'named' : 'title back'), () => {}, paper);
  return { f, seen, answer: d => answer(d) };
};
(async () => {
  const linux = make(true); await linux.f('a'); await linux.f('b');
  assert.deepStrictEqual(linux.seen, ['window: print:', 'open b', 'window: print:']);
  linux.seen.length = 0; await linux.f('gone');
  linux.answer({ top: 40 }); linux.answer({ printed: { cancelled: true } }); linux.answer({ printed: { file: null } });
  linux.answer({ printed: { file: 'Plan.pdf', downloads: true } }); linux.answer({ printed: { file: '/tmp/Plan.pdf' } }); linux.answer({ printed: { error: 'no room' } });
  assert.deepStrictEqual(linux.seen, ['Could not open the chat to print it (not found).', 'Saved "Plan.pdf" to your Downloads folder.', 'Saved "/tmp/Plan.pdf".', 'Could not print (no room).']);
  // 2.215: a guide printed from Setup is named after itself, not "Setup.pdf"
  const guide = make(true, { dataset: { name: 'How to use Z-Image Turbo' } }); await guide.f('a'); assert.deepStrictEqual(guide.seen, ['window: print:How to use Z-Image Turbo']);
  assert.match(win, /printPage\(m\.slice\(6\)\.trim\(\)\)/); assert.match(win, /const name = \(named \|\| title\.get_title\(\)/);
  const other = make(false); await other.f('a');
  assert.deepStrictEqual(other.seen, ['named', 'window.print']);

  assert.match(win, /\^print\(:\|\$\)/); assert.match(win, /new WebKit\.PrintOperation/);
  // A flex box is cut in the middle of a line at the foot of a page in WebKit.
  assert.match(css.slice(css.indexOf('@media print')), /#log \{ display: block !important/);
  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
