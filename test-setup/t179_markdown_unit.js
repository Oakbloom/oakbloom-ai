// 2.180.1: how the window reads Markdown: addresses with brackets, titles, code blocks with more words, bars in tables.
//   node test-setup/t179_markdown_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ctx = vm.createContext({ URL, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'core', 'ui', 'markdown.js'), 'utf8') + '\nthis.render = Markdown.render;', ctx);
const html = s => ctx.render(s), has = (s, ...parts) => { const h = html(s); for (const p of parts) assert.ok(h.includes(p), `${JSON.stringify(s)} has no ${p}:\n${h}`); return h; };
const F = '```';

// 2.209: file patterns keep their stars, words between two stars lean
for (const s of ['all *.png and *.jpg files', '(*.csv) and (*.txt)']) assert.ok(html(s).includes(s) && !/<em>/.test(html(s)), html(s));
has('this is *very* good', '<em>very</em>'); has('*so is this*.', '<em>so is this</em>.'); has('*a*', '<em>a</em>');

// links
has('[a](https://en.wikipedia.org/wiki/Bearing_(mechanical)) end', 'href="https://en.wikipedia.org/wiki/Bearing_(mechanical)"', '</a> end');
has('see https://en.wikipedia.org/wiki/Bearing_(mechanical).', '>https://en.wikipedia.org/wiki/Bearing_(mechanical)</a>.');
has('(see https://example.com/a)', '>https://example.com/a</a>)');
has('[a](https://example.com/x "The title")', 'href="https://example.com/x"', '>a</a>');
has('https://example.com/a?b=1&c=2, and', 'href="https://example.com/a?b=1&amp;c=2"', '</a>, and');
has('![Monthly sales by shop](sales-chart.png)', '<em>Monthly sales by shop</em>'); assert.ok(!/!\[|png|<img/.test(html('Here:\n\n![Monthly sales by shop](sales-chart.png)\n\n![](a.svg)')));
has('`![a](b.png)`', '![a](b.png)'); has('![a](https://x.se/b.png)', 'https://x.se/b.png');
assert.ok(!html('[a](javascript:alert(1))').includes('<a'), 'only web addresses');
assert.ok(!/<(img|script)/.test(html('[a](https://x.se/"><img src=x>) <script>1</script>')), 'nothing gets out');
// 2.204: small formulas as plain signs, the same in the terminal; money, folders and names stay as they are
{ const { makeText } = require('../app/core/lib/termtext');
  const term = t => { let o = ''; const m = makeText({ write: s => { o += s; }, columns: () => 90, color: false }); for (const c of t) m.add(c); m.end(); return o; };
  for (const [t, want] of [['$2,480 \\times 0.175 = 434$ kr', '2,480 × 0.175 = 434 kr'], ['Setup $\\rightarrow$ Model', 'Setup → Model'], ['$\\frac{a+b}{2}$, $E = mc^2$, \\(x_1 \\leq 5\\%\\)', '(a+b)/2, E = mc², x₁ ≤ 5%'], ['$20^\\circ\\text{C}$', '20°C'],
    ['$$\\frac{434}{2} = 217$$', '434/2 = 217'], ['It costs $5 and $6, or $1,000-$2,000.'], ['$HOME and $PATH, $MY_VAR/$OTHER'], ['$\\weird{x}$ stays'], ['C:\\Users\\x and C:\\new'], ['costs $5']]) {
    assert.equal(html(t), `<p>${want || t}</p>`); assert.equal(term(t), want || t); }
  assert.equal(term('`$\\times$`'), '$\\times$'); has('`$\\times$`', '<code>$\\times$</code>'); has('$$\n\\frac{1}{2}\n$$\nend', '<p>1/2</p>', '<p>end</p>'); has('[$x$ a](https://a.se/)', '>x a</a>'); }
// bold and names
has('**bold *and slanted* text**', '<strong>bold <em>and slanted</em> text</strong>');
has('**a** and **b**', '<strong>a</strong> and <strong>b</strong>');
has('__bold__ word', '<strong>bold</strong>');
assert.ok(!html('the file my__init__file').includes('<strong>'), 'a name keeps its underscores');
// tables
const t = has('| a | b |\n|---|---|\n| x \\| y | 2 |', 'x | y'); assert.equal((t.match(/<td/g) || []).length, 2);
// code blocks
const one = s => { const h = html(s).replace(/<\/?span[^>]*>/g, ''); assert.equal((h.match(/<pre/g) || []).length, 1, h); return h; };
assert.ok(one(`${F}python title="a.py"\nprint(1)\n${F}\nafter`).includes('print(1)'));
assert.ok(one(`${F}\`\`markdown\n${F}js\nlet a;\n${F}\n${F}\`\`\nafter`).includes(`${F}js`), 'a block in a block');
assert.ok(one(`${F}js\nlet a = 1;\n${F}js not the end\n${F}\nafter`).includes('not the end'));
assert.ok(one(`~~~\n${F}\n~~~\nafter`).includes(F));
assert.ok(one(`- step\n  ${F}sh run=1\n  - not a list\n  ${F}\n- two`).includes('- not a list'));
assert.ok(one(`${F}js\nstill being written`).includes('still being written'));
assert.ok(!html(`${F}one line${F}`).includes('<pre'), 'marks around one line are no block');
// a long unlucky line does not hold the window up
const t0 = Date.now(); html('https://a.se/' + '('.repeat(4000) + '\n**' + '*a'.repeat(4000)); html('[a](https://a.se/' + '(b'.repeat(3000)); html('**' + 'a'.repeat(20000)); assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
// 2.201: colours in code change nothing of what it says, and nothing gets out of them
const say = h => h.replace(/<\/?span[^>]*>/g, ''), code = (lang, src) => /<pre><code>([\s\S]*)<\/code><\/pre>/.exec(html(`${F}${lang}\n${src}\n${F}`))[1];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
for (const [lang, src, ...parts] of [
  ['python', 'def f(x, y="a \\" # b"):\n    # it\'s "one"\n    return x * 1.5  # end', 'c-key">def<', 'c-fn">f<', 'c-str">&quot;a \\&quot; # b&quot;<', 'c-com"># it&#39;s &quot;one&quot;<', 'c-num">1.5<'],
  ['js', 'const a = `x ${1}\n"y"`; // <img src=x onerror=alert(1)>\n/* "a\n b" */ let b = \'\';', 'c-key">const<', 'c-com">// &lt;img'],
  ['html', '<!-- a "b" --><a href="x">t</a>', 'c-com">&lt;!--', 'c-key">a<', 'c-str">&quot;x&quot;<'],
  ['bash', 'for f in *.txt; do echo "$f#1" ${#f}; done # all', 'c-key">for<', 'c-com"># all<'],
  ['diff', '-a\n+b\n c', 'c-del">-a<', 'c-add">+b<'], ['unknownlang', 'if "a" 1'], ['', 'if "a" 1'], ['python', '"""never closed\n# x'], ['css', 'a { color: #fff; } /* "x */'],
]) { const h = code(lang, src); assert.equal(say(h), esc(src), lang); for (const p of parts) assert.ok(h.includes(p), `${lang}: no ${p} in\n${h}`); assert.equal((h.match(/<span/g) || []).length, (h.match(/<\/span/g) || []).length); }
const c0 = Date.now(); code('python', '"'.repeat(20000) + '\\'.repeat(20000)); code('js', '`'.repeat(1) + 'a\\'.repeat(20000)); code('html', '<'.repeat(30000)); assert.ok(Date.now() - c0 < 2000, 'quick on odd text');
console.log('t179 markdown: all passed');
