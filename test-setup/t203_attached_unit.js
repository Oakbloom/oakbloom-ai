// 2.203: the attached files themselves in the chat's folder (lib/attached.js), what the model is told, and what goes with a deleted chat.
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't203-')), L = p => require('../app/core/lib/' + p);
const A = L('attached'), root = path.join(T, 'Workspace'); fs.mkdirSync(root); A.configure(path.join(T, 'data'));
(async () => {
  const xlsx = Buffer.from([0x50, 0x4b, 3, 4, 0, 255, 1]);
  A.keep('hours.xlsx', '## Sheet: A\nAda,40', xlsx);
  const give = (files, chat, o = {}) => A.stamp(files, { chat, root, ...o });
  const [h, s, cad, wav, short, old] = give([{ name: 'hours.xlsx', text: '## Sheet: A\nAda,40' }, { name: 'sales.csv', text: 'a,b\n1,2\n' }, { name: 'p.stl', text: '[3D/CAD file…]' }, { name: 'talk.mp3', text: 'hi' }, { name: 'Pasted text.txt', text: 'short' }, { name: 'not kept.docx', text: 'words' }], 'c1');
  assert.deepStrictEqual([h.at, s.at, cad.at, wav.at, short.at, old.at], ['attached/hours.xlsx', 'attached/sales.csv', undefined, undefined, undefined, undefined]);
  assert(!fs.existsSync(path.join(root, 'attached')), 'nothing in the folder for a question about a file');
  assert.strictEqual(give([{ name: 'sales.csv', text: 'a,b\n1,2\n' }], 'c1')[0].at, 'attached/sales.csv', 'the same file in the same chat');
  const other = give([{ name: 'Sales.csv', text: 'other' }], 'c2')[0]; assert.strictEqual(other.at, 'attached/Sales (2).csv', 'another file of that name');
  assert.strictEqual(give([{ name: '../../x\u202e/..\\etc:pass|wd.txt', text: 'z' }], 'c1')[0].at.split('/').length, 2, 'a name never leaves the folder');
  assert.strictEqual(give([{ name: 'con.txt', text: 'z' }], 'c1')[0].at, 'attached/_con.txt');
  assert(path.isAbsolute(give([{ name: 'n.txt', text: 'n' }], 'c3', { full: true })[0].at));
  // in place from the first step, once an answer, and never over what was done to it since
  const rows = [{ role: 'user', content: 'x', data: { files: [h, s, cad] }, at: '2026-12-28 10:00:00' }], ran = [];
  const base = { get version() { return 7; }, definitions: () => [], execute: async n => { ran.push([n, fs.readdirSync(path.join(root, 'attached')).sort().join()]); return { ok: true }; } };
  const write = (p, b) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), b); };
  const ws = () => A.into(base, { files: () => A.filesIn(rows), write });
  assert.strictEqual(ws().version, 7); await ws().execute('run_python', {});
  assert.deepStrictEqual(ran, [['run_python', 'hours.xlsx,sales.csv']]); assert(fs.readFileSync(path.join(root, h.at)).equals(xlsx), 'the bytes as they were');
  fs.writeFileSync(path.join(root, s.at), 'changed'); await ws().execute('run_python', {}); assert.strictEqual(fs.readFileSync(path.join(root, s.at), 'utf8'), 'changed');
  // another chat with the same file: the same place while the file is as it was, its own once it was changed, and put back when it was deleted
  assert.strictEqual(give([{ name: 'hours.xlsx', text: '## Sheet: A\nAda,40' }], 'c9')[0].at, 'attached/hours.xlsx'); assert.strictEqual(give([{ name: 'sales.csv', text: 'a,b\n1,2\n' }], 'c9')[0].at, 'attached/sales (3).csv');
  fs.rmSync(path.join(root, h.at)); assert.strictEqual(give([{ name: 'hours.xlsx', text: '## Sheet: A\nAda,40' }], 'c9')[0].at, 'attached/hours.xlsx'); await ws().execute('run_python', {}); assert(fs.existsSync(path.join(root, h.at)));
  assert.strictEqual(A.into(null, {}), null); assert(/files are there: attached\/hours\.xlsx, attached\/sales\.csv\. Open them/.test(ws().attached())); assert.strictEqual(A.into(base, { files: () => [], write }).attached(), '');
  // a deleted chat takes along the copy that is still as it was, not the changed one
  const gone = L('chatfiles').filesOf({ chats: [rows], others: () => [], workspace: root, projects: path.join(T, 'Projects'), parts: T, made: { pathOf: () => null }, copyOf: () => null, original: A.bin });
  assert.deepStrictEqual(gone, [path.join(root, 'attached', 'hours.xlsx')]);
  // 2.204: a picture sent in the message is a file too, for the steps and for a document; two of them have a name each, and it goes with the chat
  { const jpg = Buffer.from([255, 216, 255, 1]), png = Buffer.from([137, 80, 78, 71]), read = id => ({ 'a.jpg': jpg, 'b.jpg': png })[id] || null;
    const pics = A.stampPictures([{ id: 'a.jpg' }, { id: 'b.jpg' }, { id: 'gone.jpg' }], read, { chat: 'c5', root });
    assert.deepStrictEqual(pics.map(p => p.at), ['attached/picture.jpg', 'attached/picture (2).jpg', undefined]); assert.deepStrictEqual(A.stampPictures(pics.slice(0, 1), () => { throw new Error('not again'); }, { chat: 'c5', root }), pics.slice(0, 1));
    const row = [{ role: 'user', content: 'Put these in a PDF', data: { images: pics } }], w = A.into({ ...base, readBytes: async p => fs.readFileSync(path.join(root, p)) }, { files: () => A.filesIn(row), write });
    assert((await w.readBytes('attached/picture (2).jpg')).equals(png), 'there for a document without another step first');
    const said = L('agent').toModelMessages(row, () => 'data:image/jpeg;base64,xx')[0].content.map(p => p.text || '').join(''); assert.strictEqual(said, 'Put these in a PDF\n\n[Saved as attached/picture.jpg, attached/picture (2).jpg]');
    assert.deepStrictEqual(L('chatfiles').filesOf({ chats: [row], others: () => [], workspace: root, projects: path.join(T, 'Projects'), parts: T, made: { pathOf: () => null }, copyOf: () => null, original: A.bin }).sort(), ['picture (2).jpg', 'picture.jpg'].map(n => path.join(root, 'attached', n))); }
  // kept as long as a message names it
  const bins = () => fs.readdirSync(path.join(T, 'data', 'attached')).filter(n => n.endsWith('.bin')).length, n = bins();
  assert.strictEqual(A.sweep(new Set(), 1e9), 0); assert.strictEqual(A.sweep(new Set([h.orig, s.orig]), -1), n - 2); assert.strictEqual(bins(), 2);
  const DB = path.join(T, 'db'); fs.mkdirSync(DB);
  fs.rmSync(T, { recursive: true, force: true }); console.log('T203 ATTACHED FILES PASSED');
})().catch(e => { console.error(e); process.exit(1); });
{ const src = require('node:fs').readFileSync(__dirname + '/../app/core/lib/agent.js', 'utf8'), fn = new Function('require', src.slice(src.indexOf('function withFiles('), src.indexOf('const IMAGE_CHARS')) + '; return withFiles;')(n => require('../app/core/lib/' + n));
  const f = (name, at) => ({ name, text: 'T', ...(at ? { at } : {}) });
  assert.strictEqual(fn('q', [f('a.xlsx')]), '<file name="a.xlsx">\nT\n</file>\n\nq', 'older messages read as they did');
  assert(/310,50 in line 3, which is 310\.50.*\)\n\nq$/.test(fn('q', [{ name: 's.csv', text: 'M,A\nJan,1250.00\nMar,"310,50"\n' }])));
  assert.strictEqual(fn('q', [f('a.csv', 'attached/a.csv')]), '<file name="a.csv" saved_at="attached/a.csv">\nT\n</file>\n\nq');
  assert(/<\/file>\n\n\(To change this file, change the saved one with run_python and openpyxl .*\)\n\nq$/.test(fn('q', [f('a.XLSX', 'attached/a.XLSX')])));
  assert(/such a file.*openpyxl, python-docx/.test(fn('q', [f('a.xlsx', 'x'), f('b.docx', 'y')]))); }
assert(/unpackArchive\([^\n]*extractDir/.test(require('node:fs').readFileSync(__dirname + '/../app/core/lib/light-runner.mjs', 'utf8')), 'packages never unpack into the user\'s folder');
