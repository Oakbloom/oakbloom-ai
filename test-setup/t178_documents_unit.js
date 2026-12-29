// 2.178 "This computer": documents made where the user works, reading documents and pictures, searching a folder, a folder's own
// instructions, "yes to all" for one folder; and the PDF writer. Linux and Windows, only Node.  node test-setup/t178_documents_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 't178-'))), HOME = path.join(T, 'home'), WORK = path.join(HOME, 'work');
fs.mkdirSync(path.join(WORK, 'sub'), { recursive: true }); process.env.HOME = HOME; process.env.USERPROFILE = HOME;
const C = require('../app/core/lib/computer'), docs = require('../app/core/lib/docs'), { makeTools } = require('../app/core/lib/tools'), { makePdf } = require('../app/core/lib/pdf'), { blocks, spans } = require('../app/core/lib/markdown');
const agent = require('../app/core/lib/agent'), { wantsPicture } = require('../app/core/lib/pictures');
docs.configure(T);
const names = t => t.definitions().map(d => d.function.name);

(async () => {
  // ---- the PDF writer: the text comes back out of it, letters, tables, links and pages included.
  const md = '# Årsrapport 2026\n\nHej **världen**, 5 € och “citat” [här](https://example.com/a(b)?q=å).\n\n| Vad | Kr |\n|:-:|-:|\n| Hyra | 1 200 |\n\n- [x] klart\n\n```\nlet (a) = "\\\\";\n```\n';
  let r = makePdf(md), text = (await docs.extract('a.pdf', r.buffer, { full: true })).text;
  assert.strictEqual(r.pages, 1); for (const w of ['Årsrapport 2026', 'världen', '5 €', '“citat”', 'Hyra', '1 200', 'let (a) = "\\\\";']) assert(text.includes(w), `${w} is missing in:\n${text}`);
  assert(r.buffer.includes('/URI (https://example.com/a\\(b\\)?q=%C3%A5)'), 'the link');
  r = makePdf(`${md}\n\\pagebreak\n${'Many words in a row. '.repeat(900)}\n\n| a | b |\n|--|--|\n${'| x | long cell text |\n'.repeat(90)}\n| ${'tall '.repeat(5000)} | y |`);
  assert(r.pages > 6); text = (await docs.extract('b.pdf', r.buffer, { full: true })).text; assert.strictEqual((text.match(/tall/g) || []).length, 5000, 'nothing falls off a page');
  assert(text.includes(`${r.pages} / ${r.pages}`));
  // Its table of contents (xref) points at the objects.
  const raw = r.buffer.toString('latin1'), at = +/startxref\n(\d+)/.exec(raw)[1]; raw.slice(at).split('\n').slice(3).filter(l => / 00000 n $/.test(l)).forEach((l, i) => assert(raw.startsWith(`${i + 1} 0 obj`, +l.slice(0, 10)), `object ${i + 1}`));
  assert.throws(() => makePdf('Привет'), /Western European letters.*\.docx/); assert(makePdf('').pages === 1 && makePdf('Klart ✓ → 😀 ok').pages === 1);
  assert.deepStrictEqual(blocks('| a | b |\n|:-:|--|\n| 1 | 2 |').map(b => b.type), ['table']); assert.deepStrictEqual(blocks('- a\n- b\n\ntext').map(b => b.type), ['item', 'item', 'para']);
  assert.deepStrictEqual(spans('a **b** `c`').map(s => s.text), ['a ', 'b', ' ', 'c']);

  // ---- documents in this mode
  const pc = C.make({ dataDir: path.join(T, 'data') }), terminal = { cwd: WORK, run: async () => ({ code: 0, out: '', why: '', cwd: WORK, secs: 0 }) };
  let w = pc.forChat('c1', { terminal, title: () => 'Test' }), t = makeTools({ web: false, workspace: w });
  assert(!names(t).includes('create_document') && names(t).includes('search_files'), 'the document tool costs nothing until it is needed');
  let v = t.version, x = await t.execute('write_file', { path: 'a.docx', content: 'text' });
  assert(!x.ok && /create_document/.test(x.text) && names(t).includes('create_document') && t.version !== v, 'a Word file written as text: the right tool joins'); assert.strictEqual(await w.question('write_file', { path: 'a.docx', content: 'text' }), null);
  w = pc.forChat('c1', { terminal, said: 'Gör en faktura till Anna' }); t = makeTools({ web: false, workspace: w }); assert(names(t).includes('create_document'));
  for (const s of ['write me a report', 'budget 2027', 'eine Tabelle', 'make a PDF', 'Skriv ett brev', 'årsrapporten']) assert(C.ABOUT_DOCUMENTS.test(s), s);
  for (const s of ['my wifi is slow', 'installera drivrutinen', 'keyword search', 'reportage']) assert(!C.ABOUT_DOCUMENTS.test(s), s);
  const run = async (name, a, how) => { const q = await w.question(name, a); if (q && how) { if (how === 'all') w.allowAll(q.all); w.allow(name, a, q); } return { q, r: await t.execute(name, name === 'create_document' ? { ...a, typedTotals: true } : a) }; };
  const slashes = f => f.replace(/\\/g, '/'), doc = { path: 'plan.docx', title: 'Plan', markdown: 'Hello **you**' };
  x = await run('create_document', doc); assert(!x.r.ok && /not allowed/.test(x.r.text) && !fs.existsSync(path.join(WORK, 'plan.docx')), 'no yes, no file');
  assert(x.q.title === 'Make this file?' && x.q.file === path.join(WORK, 'plan.docx') && /# Plan\n\nHello/.test(x.q.detail) && x.q.all === WORK, JSON.stringify(x.q));
  // A yes for one document is not a yes for another text under the same name.
  w.allow('create_document', doc, await w.question('create_document', doc)); assert(!(await t.execute('create_document', { ...doc, markdown: 'other' })).ok);
  x = await run('create_document', doc, 'yes'); assert(x.r.ok && x.r.file === slashes(path.join(WORK, 'plan.docx')) && x.r.text.startsWith('Saved '), x.r.text);
  x = await t.execute('read_file', { path: 'plan.docx' }); assert(x.ok && /# Plan/.test(x.text) && /Hello you/.test(x.text), x.text);
  // the same once more: no question and nothing written; not when another program changed the file
  { const again = path.join(WORK, 'plan.docx'), at = fs.statSync(again).mtimeMs; x = await run('create_document', doc); assert(!x.q && x.r.ok && /nothing was written/.test(x.r.text) && fs.statSync(again).mtimeMs === at, x.r.text);
    const was = fs.readFileSync(again); fs.appendFileSync(again, 'x'); assert(await w.question('create_document', doc)); fs.writeFileSync(again, was); }
  x = await run('create_document', { ...doc, markdown: 'Second' }, 'yes'); assert(x.q.title === 'Replace this file?' && x.r.ok); assert(/\[Copy of the earlier file: .*plan\.docx\]/.test(x.r.text), x.r.text); assert(/copy made first: .*plan\.docx/.test(fs.readFileSync(pc.LOG, 'utf8')), 'the earlier one is kept');
  assert(/keeps a copy/.test(x.q.note), 'the card says that a copy is kept');
  // 2.204: a file of the user's that this chat never looked into is not written over, and the user is not asked
  { const tool = (name, args, more) => ({ role: 'tool', content: 'x', data: { ok: true, name, args, ...more } }), un = (rows, a = doc, n = 'create_document') => w.unread(n, a, rows), said = [{ role: 'user', content: 'change plan.docx', data: {} }];
    assert(/have not read it in this chat/.test(un(said)) && /plan\.docx is there already/.test(un([...said, tool('search_files', { query: 'plan.docx' }), tool('create_document', doc, { ok: false, notWritten: true })])));
    for (const r of [tool('read_file', { path: '~/plan.docx' }), tool('read_file', { path: 'plan.docx' }, { ok: false }), tool('run_command', { command: 'python3 -c "open(\'plan.docx\')"' }), tool('run_command', { command: 'python3 make.py' }, { files: ['sub/plan.docx'] }), tool('create_document', doc), { role: 'user', content: 'x', data: { files: [{ name: 'plan.docx' }] } }]) assert.strictEqual(un([...said, r]), '', JSON.stringify(r));
    assert.strictEqual(un(said, { ...doc, path: 'new.docx' }), ''); assert.strictEqual(un(said, { path: 'plan.docx' }, 'read_file'), ''); assert(un(said, { path: 'plan.docx', content: 'x' }, 'write_file')); }
  { const q = await w.question('create_document', doc); fs.writeFileSync(path.join(WORK, 'plan.docx'), 'theirs'); w.allow('create_document', doc, q); assert(/changed by another/.test((await t.execute('create_document', doc)).text)); }
  x = await run('create_document', { path: 'sub/b.xlsx', sheets: [{ name: 'Jan', rows: [['What', 'Kr'], ['Rent', 100], ['Food', 50], ['Total', 150]] }] }, 'yes');
  assert(/## Jan\nWhat {2}\| {2}Kr/.test(x.q.detail) && x.r.ok, x.r.text); x = await t.execute('read_file', { path: 'sub/b.xlsx' }); assert(/Rent,100/.test(x.text), x.text);
  for (const [p, re] of [['s.pptx', /Slide one/], ['s.pdf', /Slide one/]]) { x = await run('create_document', { path: p, markdown: '# Slide one\n- a' }, 'yes'); assert(x.r.ok, x.r.text); assert(re.test((await t.execute('read_file', { path: p })).text)); }
  assert.strictEqual(await w.question('create_document', { path: 'x.docx' }), null); assert(/markdown/.test((await t.execute('create_document', { path: 'x.docx' })).text));
  // A page asked for through create_document is the text file it is, with the same question.
  x = await run('create_document', { path: 'p.html', markdown: '<h1>x</h1>' }); assert(x.q && !x.r.ok && !fs.existsSync(path.join(WORK, 'p.html')));
  { const a = { path: 'p.html', markdown: '<h1>x</h1>' }; w.allow('create_document', a, await w.question('create_document', a)); assert((await t.execute('create_document', a)).ok && fs.existsSync(path.join(WORK, 'p.html'))); }
  assert(pc.mine(path.join(WORK, 'p.html')) && !pc.mine(path.join(WORK, 'other.html')) && !pc.mine('p.html') && !pc.mine(path.join(WORK, 'sub', '..', '..', 'x')), 'only files made here can be opened by the chat');

  // ---- "yes to all": plain files in this folder, in this chat, and nothing else
  fs.mkdirSync(path.join(WORK, '.git')); fs.writeFileSync(path.join(HOME, 'other.txt'), 'x');
  const wants = async (name, a) => !!(await w.question(name, a)), one = p => ({ path: p, content: 'new' });
  assert(await wants('write_file', one('n1.txt'))); x = await run('write_file', one('n1.txt'), 'all'); assert(x.r.ok);
  assert(!await wants('write_file', one('n2.txt')) && !await wants('write_file', one('sub/deep/n.js')) && !await wants('create_document', { ...doc, path: 'n.docx' })); assert((await t.execute('write_file', one('n2.txt'))).ok);
  for (const p of ['.git/hooks/pre-commit', '.env', 'sub/.envrc', '../other.txt', '~/x.txt', path.join(T, 'y.txt')]) assert(await wants('write_file', one(p)), `${p} is still asked about`);
  assert(await wants('run_command', { command: 'rm n2.txt' })); fs.symlinkSync(HOME, path.join(WORK, 'out'), 'junction'); assert(await wants('write_file', one('out/x.txt')), 'a link that leads out');
  assert(await pc.forChat('c2', { terminal }).question('write_file', one('n3.txt')), 'another chat is asked');
  { const h = pc.forChat('c3', { terminal: { ...terminal, cwd: HOME } }), q = await h.question('write_file', one('z.txt')); assert(q && q.all === null, 'never the whole home folder'); }

  // ---- reading
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); fs.writeFileSync(path.join(WORK, 'pic.png'), png);
  x = await t.execute('read_file', { path: 'pic.png' }); assert(x.ok && x.image.equals(png));
  fs.writeFileSync(path.join(WORK, 'long.txt'), Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join('\n'));
  { let from = 1, all = ''; for (let i = 0; i < 9; i++) { x = await t.execute('read_file', { path: 'long.txt', from_line: from }); const m = /\n\[Lines \d+-(\d+) of 5000\. Read on with from_line (\d+)\.\]$/.exec(x.text); all += (all ? '\n' : '') + (m ? x.text.slice(0, m.index) : x.text); if (!m) break; from = +m[2]; } assert.strictEqual(all, fs.readFileSync(path.join(WORK, 'long.txt'), 'utf8'), 'a long file can be read to its end, without holes'); }

  // ---- searching: never asks, never shows what may be secret
  fs.writeFileSync(path.join(WORK, '.env'), 'needle=1'); fs.writeFileSync(path.join(WORK, 'server.key'), 'needle'); fs.mkdirSync(path.join(WORK, 'node_modules')); fs.writeFileSync(path.join(WORK, 'node_modules', 'm.js'), 'needle'); fs.writeFileSync(path.join(WORK, 'sub', 'code.js'), 'a\nfind the Needle here\n');
  assert.strictEqual(await w.question('search_files', { query: 'needle' }), null); x = await t.execute('search_files', { query: 'needle' });
  assert(/sub\/code\.js:2: find the Needle here/.test(x.text) && !/server\.key|\.env|node_modules/.test(x.text) && /left out/.test(x.text), x.text);
  assert(/code\.js/.test((await t.execute('search_files', { query: '*.js' })).text)); assert(/Nothing found/.test((await t.execute('search_files', { query: 'zzzz' })).text)); assert(!(await t.execute('search_files', { query: 'x', path: 'nowhere' })).ok);

  // ---- the folder's own instructions
  assert(!/instructions in/.test(w.rules())); fs.writeFileSync(path.join(WORK, 'AGENTS.md'), 'Always use tabs.'); w = pc.forChat('c1', { terminal }); assert(/AGENTS\.md; follow them[^\n]*\nAlways use tabs\./.test(w.rules()));
  { const d = pc.forChat('c4', { terminal: { ...terminal, cwd: path.join(WORK, 'sub') } }).rules(); assert(/Always use tabs/.test(d) && d.includes(`working in ${path.join(WORK, 'sub')}`), 'also from a folder inside the project'); }
  fs.writeFileSync(path.join(WORK, 'AGENTS.md'), 'y'.repeat(30000)); w = pc.forChat('c1', { terminal }); assert(w.rules().length < 10500 && /left out/.test(w.rules()));

  // ---- pictures: the line about them only when the user speaks of one
  assert(wantsPicture('rita en katt') && wantsPicture('make a logo') && !wantsPicture('my wifi is slow') && !wantsPicture('disk image tool'.replace('image', 'imaging')));
  const sys = said => agent.systemPrompt([...t.definitions(), agent.APP_HELP], new Date(), null, null, false, 'm', null, false, null, '', null, w.rules(), said); assert(!/photos or artwork/.test(sys('hi')) && /photos or artwork/.test(sys('draw a cat')) && !/Open button/.test(sys('hi')));
  fs.rmSync(T, { recursive: true, force: true }); console.log('T178 DOCUMENTS TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
