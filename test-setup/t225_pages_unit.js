// 2.210: pages keep what they save, and their earlier versions (lib/pages.js); the Library's list (lib/library.js).
//   node test-setup/t225_pages_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert');
const pages = require('../app/core/lib/pages'), library = require('../app/core/lib/library'), agent = require('../app/core/lib/agent');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak225-')), store = require('../app/core/lib/store').open(dir), P = store.pages;
let n = 0; const t = (what, fn) => { fn(); n++; console.log('ok  ', what); };
const B = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)])), page = (o, refs = []) => ({ files: B(o), refs });

// The script inside the page, in a window whose own localStorage throws, as in a sandboxed frame.
async function inPage(html, saved, keeps, code) {
  const out = pages.serve(html, saved, keeps).toString(), script = /<script>([\s\S]*?)<\/script>/.exec(out)[1], sent = [];
  const w = { queueMicrotask, DOMException, Map, Proxy, Object, String, console, addEventListener() {}, document: {}, parent: { postMessage: m => sent.push(JSON.parse(JSON.stringify(m))) } };
  Object.defineProperty(w, 'localStorage', { configurable: true, get() { throw new Error('sandboxed'); } }); w.window = w;
  vm.createContext(w); vm.runInContext(script, w); const r = vm.runInContext(code, w); await null; await null; return { r, sent, out };
}

(async () => {
  let x = await inPage('<!DOCTYPE html>\n<html lang="sv"><p>å', [['a', '</script><b>å\u2028']], true, `localStorage.setItem('n', 5); localStorage.more = 'x'; localStorage.removeItem('a'); localStorage.setItem('n', '5');
    JSON.stringify([localStorage.getItem('n'), localStorage.n, localStorage.a, localStorage.getItem('a'), localStorage.length, Object.keys(localStorage), localStorage.key(1), 'n' in localStorage, localStorage.none])`);
  t('localStorage works as in a browser', () => assert.deepStrictEqual(JSON.parse(x.r), ['5', '5', null, null, 2, ['n', 'more'], 'more', true, null]));
  t('its changes are told once, together and in order', () => assert.deepStrictEqual(x.sent, [{ oakSave: [['n', '5'], ['more', 'x'], ['a', null]], used: false }]));
  t('the doctype stays first, so the page is not drawn by old rules', () => assert(/^<!DOCTYPE html><script>/.test(x.out) && x.out.endsWith('\n<html lang="sv"><p>å')));
  x = await inPage('<p>', [['a', '</script><b>å\u2028']], true, 'localStorage.a'); t('what was saved comes back whole', () => assert.strictEqual(x.r, '</script><b>å\u2028'));
  x = await inPage('<p>', [['a', '1']], false, 'localStorage.setItem("a", 2); sessionStorage.setItem("s", 1); localStorage.a + sessionStorage.s'); t('an earlier version that is looked at saves nothing', () => assert(x.r === '21' && !x.sent.length));
  x = await inPage('<p>', [], true, 'try { localStorage.setItem("big", "x".repeat(6e6)); "no" } catch (e) { e.name + localStorage.length }'); t('a page that is full gets the error of a browser', () => assert(x.r === 'QuotaExceededError0' && !x.sent.length));
  x = await inPage('<p>', [['a', '1']], true, 'localStorage.clear(); localStorage.b = 2'); t('clear', () => assert.deepStrictEqual(x.sent[0].oakSave, [[null], ['b', '2']]));

  t('saved for one page only', () => { assert(P.save('ws:a.html', [['k', '1'], ['l', '2'], ['l', null]])); assert.deepStrictEqual(P.data('ws:a.html'), [['k', '1']]); assert.deepStrictEqual(P.data('ws:b.html'), []); });
  t('odd things are refused', () => { for (const o of [null, 'x', [['a']], [[1, 'x']], [['a', {}]], [{ a: 1 }]]) assert.strictEqual(P.save('ws:a.html', o), false); });
  t('too much is refused whole', () => { assert.throws(() => P.save('ws:a.html', [['k', '9'], ['big', 'x'.repeat(pages.MAX_DATA)]])); assert.deepStrictEqual(P.data('ws:a.html'), [['k', '1']]); });

  const g = 'ws:game.html', said = () => P.versions(g).map(v => v.said).join('|');
  t('one version for each answer', () => { P.keep(g, page({ 'game.html': 'one' }), { chat: 'c', run: 'r1', said: 'make a game' }); P.keep(g, page({ 'game.html': 'one b' }), { chat: 'c', run: 'r1', said: 'make a game' }); P.keep(g, page({ 'game.html': 'two' }), { chat: 'c', run: 'r2', said: 'faster' }); assert.strictEqual(said(), 'make a game|faster'); });
  t('the last of each answer is the one kept', () => assert.strictEqual(P.files(g, P.versions(g)[0].id)['game.html'].toString(), 'one b'));
  t('unchanged is no version', () => { assert(!P.keep(g, page({ 'game.html': 'two' }), { run: 'r3' })); assert(!P.keep(g, page({ 'game.html': 'one b' }), {}, true)); });
  t('changed by hand between two answers is one', () => { assert(P.keep(g, page({ 'game.html': 'by hand' }), { chat: 'c' }, true)); assert.strictEqual(said(), 'make a game|faster|'); });
  t('the chat hears once that the user went back', () => { P.wentBack(g, P.versions(g)[0].id); assert.deepStrictEqual(P.backs('c'), ['game.html']); assert.deepStrictEqual(P.backs('c'), []); });
  t('not when they went on to the newest again', () => { const v = P.versions(g); P.wentBack(g, v[0].id); P.wentBack(g, v[2].id); assert.deepStrictEqual(P.backs('c'), []); });
  t('at most fifty', () => { for (let i = 0; i < 60; i++) P.keep('ws:m.html', page({ 'm.html': `v${i}` }), { run: `q${i}` }); assert.strictEqual(P.versions('ws:m.html').length, 50); });
  t('what a page loads belongs to it, what lies elsewhere does not', () => assert.deepStrictEqual(pages.refsOf('<link href="s.css?v=2"><script src=./js/app.js></script><script src="https://x.se/a.js"></script><img src="p.png"><script src="../b.js"></script><script src="/c.js">fetch("data.json")'), ['s.css', 'js/app.js', 'data.json']));
  t('and is found by it', () => { P.keep('ws:../Projects/P/i.html', page({ 'i.html': '1' }, ['js/app.js']), { run: 'z' }); assert.deepStrictEqual(P.loading('../Projects/P/js/app.js'), ['ws:../Projects/P/i.html']); assert.deepStrictEqual(P.loading('js/app.js'), []); });
  t('a page is read with its scripts and theirs', () => { const f = { 'i.html': '<script src="js/a.js">', 'js/a.js': 'import x from "./b.js"', 'js/b.js': '1' }, r = pages.read('i.html', k => (f[k] ? Buffer.from(f[k]) : null)); assert.deepStrictEqual(Object.keys(r.files), ['i.html', 'js/a.js', 'js/b.js']); assert.strictEqual(pages.read('no.html', () => null), null); });

  const c = store.createChat('Lists', 'm').id, html = '<!DOCTYPE html><html><head><title>To-do</title></head><body><script>1</script></body></html>'.padEnd(120), key = pages.answerPage(c, html);
  t('a page in an answer is known by its title, so a mended one goes on', () => { assert.strictEqual(key, `chat:${c}:To-do`); assert.notStrictEqual(pages.answerPage(c, '<p>a'), pages.answerPage(c, '<p>b')); });
  store.addMessage(c, 'assistant', `Here:\n\n\`\`\`html\n${html}\n\`\`\``, null);
  const step = (name, d, args = {}) => store.addMessage(c, 'tool', '', { name, ok: true, args, ...d });
  step('write_file', { file: 'old.html' }); step('write_file', { file: 'snake/index.html' }); step('write_file', { file: 'snake/app.js' }); step('look_at_page', { images: [{ id: 'shot.png' }] }, { file: 'snake/index.html' });
  step('write_file', { file: 'x.py' }); step('write_file', { file: 'taken.html', notWritten: true }); step('make_picture', { images: [{ id: 'cat.png' }] }, { prompt: 'a cat' }); step('edit_file', { file: 'x.py' }); store.addMessage(c, 'assistant', 'done', { partFiles: ['a.step', 'gone.step'] });
  const lib = mtime => library.make(store.makers(), { there: f => (f === 'old.html' ? null : /index/.test(f) ? { title: 'Snake', mtime } : {}), part: x => x === 'a.step', image: () => true }), list = lib(Date.now());
  t('the Library: newest first, each thing once, without what is gone', () => assert.deepStrictEqual(list.map(i => `${i.kind} ${i.name}`), ['part a.step', 'other x.py', 'picture a cat', 'page Snake', 'page To-do']));
  t('a page has the picture that was taken when it was checked', () => assert.strictEqual(list[3].shot, 'shot.png'));
  const shot = mtime => lib(mtime).find(i => i.name === 'Snake').shot;
  t('not when the file was changed after that (an earlier version put back)', () => assert.strictEqual(shot(Date.now() + 60000), undefined));
  t('nor when a script beside it was, but another page is another page', () => { step('write_file', { file: 'snake/help.html' }); assert.strictEqual(shot(), 'shot.png'); step('edit_file', { file: 'snake/app.js' }); assert.strictEqual(shot(), undefined); });

  t('2.215: a part the model saved itself through a CAD program, not what it read or what the user said no to, nor a part\'s helper files', () => {
    const cad = (args, d = {}) => step('cq__call_command', d, args), all = () => library.make(store.makers(), { there: () => null, part: () => true, image: () => false }).filter(i => i.kind === 'part').map(i => i.name);
    cad({ id: 'file.export_step', params: { path: '/home/a/Parts/l-bracket.step' } }); cad({ id: 'file.open', params: { path: 'C:\\Parts\\read.step' } }); cad({ id: 'file.export_step', params: { path: 'no.step' } }, { notWritten: true });
    step('cq__batch', {}, { commands: [{ command: 'sketch.create', params: { name: 'export.step' } }, { command: 'file.export_stl', params: { path: 'C:\\Parts\\foot.stl' } }] }); cad({ id: 'design.save', params: { path: '/p/foot.py' } });
    store.addMessage(c, 'assistant', 'done', { partFiles: ['b.step', 'b.py', 'b-features.json'] }); assert.deepStrictEqual(all(), ['b.step', 'foot.stl', 'l-bracket.step', 'gone.step', 'a.step']); });

  P.save(key, [['a', '1']]); store.deleteChat(c); t('a deleted chat takes the data of the pages in its answers', () => assert.deepStrictEqual(P.data(key), []));
  t('tidy: only what is gone, and only after a month', () => { assert.strictEqual(P.tidy(() => true), 0); assert.strictEqual(P.tidy(x => x === 'ws:a.html', 30, Date.now() + 31 * 864e5), 1); assert.deepStrictEqual(P.data('ws:a.html'), []); });
  const msg = agent.toModelMessages([{ role: 'user', content: 'make it blue', data: { pagesBack: ['../Projects/P/i.html'] } }, { role: 'user', content: 'hi', data: null }], null);
  t('the model is told in the message, and only then', () => assert.deepStrictEqual(msg.map(m => m.content), ['make it blue\n\n[The user put i.html back to an earlier version. Read it before changing it.]', 'hi']));
  fs.rmSync(dir, { recursive: true, force: true }); console.log(`t225 pages: ${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
