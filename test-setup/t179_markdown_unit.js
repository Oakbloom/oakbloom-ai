// 2.180.1: how the window reads Markdown: addresses with brackets, titles, code blocks with more words, bars in tables.
//   node test-setup/t179_markdown_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ctx = vm.createContext({ URL, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'core', 'ui', 'markdown.js'), 'utf8') + '\nthis.render = Markdown.render;', ctx);
const html = s => ctx.render(s), has = (s, ...parts) => { const h = html(s); for (const p of parts) assert.ok(h.includes(p), `${JSON.stringify(s)} has no ${p}:\n${h}`); return h; };
const F = '```';

// links
has('[a](https://en.wikipedia.org/wiki/Bearing_(mechanical)) end', 'href="https://en.wikipedia.org/wiki/Bearing_(mechanical)"', '</a> end');
has('see https://en.wikipedia.org/wiki/Bearing_(mechanical).', '>https://en.wikipedia.org/wiki/Bearing_(mechanical)</a>.');
has('(see https://example.com/a)', '>https://example.com/a</a>)');
has('[a](https://example.com/x "The title")', 'href="https://example.com/x"', '>a</a>');
has('https://example.com/a?b=1&c=2, and', 'href="https://example.com/a?b=1&amp;c=2"', '</a>, and');
assert.ok(!html('[a](javascript:alert(1))').includes('<a'), 'only web addresses');
assert.ok(!/<(img|script)/.test(html('[a](https://x.se/"><img src=x>) <script>1</script>')), 'nothing gets out');
// bold and names
has('**bold *and slanted* text**', '<strong>bold <em>and slanted</em> text</strong>');
has('**a** and **b**', '<strong>a</strong> and <strong>b</strong>');
has('__bold__ word', '<strong>bold</strong>');
assert.ok(!html('the file my__init__file').includes('<strong>'), 'a name keeps its underscores');
// tables
const t = has('| a | b |\n|---|---|\n| x \\| y | 2 |', 'x | y'); assert.equal((t.match(/<td/g) || []).length, 2);
// code blocks
const one = s => { const h = html(s); assert.equal((h.match(/<pre/g) || []).length, 1, h); return h; };
assert.ok(one(`${F}python title="a.py"\nprint(1)\n${F}\nafter`).includes('print(1)'));
assert.ok(one(`${F}\`\`markdown\n${F}js\nlet a;\n${F}\n${F}\`\`\nafter`).includes(`${F}js`), 'a block in a block');
assert.ok(one(`${F}js\nlet a = 1;\n${F}js not the end\n${F}\nafter`).includes('not the end'));
assert.ok(one(`~~~\n${F}\n~~~\nafter`).includes(F));
assert.ok(one(`- step\n  ${F}sh run=1\n  - not a list\n  ${F}\n- two`).includes('- not a list'));
assert.ok(one(`${F}js\nstill being written`).includes('still being written'));
assert.ok(!html(`${F}one line${F}`).includes('<pre'), 'marks around one line are no block');
// a long unlucky line does not hold the window up
const t0 = Date.now(); html('https://a.se/' + '('.repeat(4000) + '\n**' + '*a'.repeat(4000)); html('[a](https://a.se/' + '(b'.repeat(3000)); html('**' + 'a'.repeat(20000)); assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
console.log('t179 markdown: all passed');
