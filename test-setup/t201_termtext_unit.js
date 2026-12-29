// 2.201: how an answer's Markdown is written in the terminal (lib/termtext.js), and that it comes out the same however it is cut up.
//   node test-setup/t201_termtext_unit.js
'use strict';
const assert = require('node:assert'), { makeText, width } = require('../app/core/lib/termtext');
function show(src, cols = 60, o = {}) {
  const go = n => { let s = ''; const t = makeText({ write: x => { s += x; }, columns: () => cols, color: false, ...o }); for (let i = 0; i < src.length; i += n) t.add(src.slice(i, i + n)); t.end(); return s; };
  const whole = go(src.length || 1); if (!o.color) for (const n of [1, 2, 3, 7]) assert.equal(go(n), whole, `other text in pieces of ${n}: ${JSON.stringify(src)}`);
  if (cols) for (const l of whole.split('\n')) assert.ok(/https?:|KEEP/.test(l) || width(l.replace(/\x1b\[[\d;]*m/g, '')) < cols, `too long for ${cols}: ${l}`);
  return whole;
}
// lines break between words and go on under their own text
assert.equal(show('one two three four five six seven eight', 24), 'one two three four five\nsix seven eight');
assert.equal(show('- one two three four five six', 21), '• one two three four\n  five six');
assert.equal(show('12. one two three four five six', 21), '12. one two three\n    four five six');
assert.equal(show('> one two three four five six', 21), '│ one two three four\n│ five six');
assert.equal(show('- a\n  - b\n    1. c'), '• a\n  • b\n    1. c');
assert.equal(show('one two three four five six', 0), 'one two three four five six');                       // a pipe: nothing is broken
// signs
assert.equal(show('**a** *b* ***c*** `d*e*` \\*f\\*'), 'a b c d*e* *f*');
assert.equal(show('2 * 3 * 4, 2**3**4, my_long_name, C:\\Users\\me\\x, a ** b'), '2 * 3 * 4, 2**3**4, my_long_name, C:\\Users\\me\\x, a ** b');
assert.equal(show('## A **title**\ntext'), 'A title\ntext');
assert.equal(show('[a](https://x.se/b_(c)) [https://x.se](https://x.se) [no] (x)', 200), 'a (https://x.se/b_(c)) https://x.se [no] (x)');
assert.equal(show('a\n\n\n\nb\n\n'), 'a\n\nb\n'); assert.equal(show('---\nb', 60), '─'.repeat(40) + '\nb');
assert.match(show('**a b** c', 60, { color: true }), /^\x1b\[1ma b\x1b\[0m c$/);
// code: every character, no line more round it, no sign in it
assert.equal(show('do:\n\n```bash\n# no title\n\n- **x** | y\n```\n\nafter'), 'do:\n\n# no title\n\n- **x** | y\n\nafter');
assert.equal(show('1. a\n   ```\n   x\n     y\n   ```\n2. b'), '1. a\nx\n  y\n2. b');
assert.equal(show('````\n```\nKEEP\n```\n````\nb'), '```\nKEEP\n```\nb');
assert.equal(show('```\nnever closed'), 'never closed');
// tables
assert.equal(show('| a | bb |\n|---|---:|\n| ccc | 1 |\n| `x\\|y` | 22 |\nend'), 'a   │ bb\n────┼───\nccc │  1\nx|y │ 22\nend');
const t = show('| Name | What |\n|---|---|\n| one | a text that is much too long for the window |', 30); assert.ok(/^one  │ a text/m.test(t) && /^ {5}│ \S/m.test(t), t);
show(`| a | b |\n|---|---|\n| ${'x'.repeat(90)} | 日本語日本語日本語日本語 |`, 24);
assert.equal(show('| not a table'), '| not a table\n');
// 2.209: a star that is no sign stays (seen: "the 3 IMG_.png files")
for (const s of ['the 3 IMG_*.png files', 'all *.png and *.jpg files', '(*.csv) and (*.txt)', 'a lone *star here']) assert.equal(show(s), s);
assert.equal(show('this is *very* good, ***both*** and *a **b** c*'), 'this is very good, both and a b c');
assert.equal(width('日本a'), 5);
const said = []; const w = makeText({ write() {}, wait: x => said.push(x) }); w.add('| a |'); assert.ok(said.length, 'says that a table is being written');
console.log('t201 termtext: all passed');
