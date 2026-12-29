// 2.184: which files go to the trash with a chat (lib/chatfiles.js), and the trash itself on this system (gio on Linux, the
// Recycle Bin on Windows).  node test-setup/t184_chat_files_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { filesOf, tidyFolders } = require('../app/core/lib/chatfiles');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const base = process.platform === 'win32' ? os.homedir() : os.tmpdir();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(base, 'oak184-'))), data = path.join(dir, 'data'), home = path.join(dir, 'Oakbloom'), workspace = path.join(home, 'Workspace'), parts = path.join(home, 'Parts');
  for (const d of [path.join(data, 'images'), workspace, parts, path.join(home, 'Pictures')]) fs.mkdirSync(d, { recursive: true });
  const images = require('../app/core/lib/images').makeImages(data), made = require('../app/core/lib/made').makeMade({ file: path.join(data, 'made.json'), source: images.source, folder: async k => path.join(home, k) });
  const store = require('../app/core/lib/store').open(data);
  const list = ids => filesOf({ chats: ids.map(id => store.allMessages(id).sort((x, y) => x.id - y.id)), others: () => [...store.otherMessages(ids)].map(r => ({ ...r, folder: r.project && 'Games' })), workspace, projects: path.join(home, 'Projects'), parts, made, copyOf: images.source }).map(f => path.relative(home, f).split(path.sep).join('/'));
  const ws = (n, t = n) => { const f = path.join(workspace, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  const tool = (c, name, args, more = {}) => store.addMessage(c, 'tool', 'x', { name, args, ok: true, ...more });
  const ask = (c, t) => store.addMessage(c, 'user', t);
  const picture = async (c, title) => { const id = crypto.randomUUID() + '.png'; fs.writeFileSync(path.join(data, 'images', id), title); await made.keep(id, title); tool(c, 'make_picture', { prompt: title }, { images: [{ id, type: 'image/png' }] }); return id; };

  // the user's own files, there before the chat
  fs.mkdirSync(path.join(home, 'Projects/Games'), { recursive: true }); fs.writeFileSync(path.join(home, 'Projects/Games/mine.txt'), 'mine'); ws('mine.csv'); ws('mine.txt'); ws('old.csv'); fs.writeFileSync(path.join(parts, 'scan.stl'), 'scan'); fs.writeFileSync(path.join(home, 'Pictures/holiday.png'), 'h');
  await wait(3100);
  const A = store.createChat('A').id, B = store.createChat('B').id;
  ask(A, `Look [3D/CAD file from the user, saved by Oakbloom at: ${path.join(parts, 'scan.stl')}]`);
  await picture(A, 'boat'); const changed = await picture(A, 'changed one'), shared = await picture(A, 'shared');
  fs.writeFileSync(made.pathOf(changed), 'painted over by the user');
  tool(B, 'edit_picture', {}, { images: [{ id: shared, type: 'image/png' }] });
  ws('game/index.html'); tool(A, 'write_file', { path: 'game/index.html' }, { file: 'game/index.html' });
  ws('report.docx'); tool(A, 'create_document', { path: '~/Workspace/report.docx' }, { file: 'report.docx' });
  ws('chart.png'); ws('mine.csv', 'changed by a program'); tool(A, 'run_python', { file: 'plot.py' }, { files: ['chart.png', 'mine.csv'] });
  tool(A, 'read_file', { path: 'mine.txt' }); ws('mine.txt', 'edited'); tool(A, 'edit_file', { path: 'mine.txt' }, { file: 'mine.txt' });
  ws('taken.txt'); tool(A, 'write_file', { path: 'taken.txt' }, { notWritten: true });
  ws('data.txt'); tool(A, 'write_file', { path: 'data.txt' }, { file: 'data.txt' }); tool(B, 'run_python', { code: "x = 1\nopen('data.txt')" });
  ws('a.txt'); tool(A, 'write_file', { path: 'a.txt' }, { file: 'a.txt' }); ask(B, 'see data.txt and extra.txt');      // "a.txt" is only part of longer names there
  fs.writeFileSync(path.join(dir, 'pc.txt'), 'x'); tool(A, 'write_file', { path: path.join(dir, 'pc.txt') }, { file: path.join(dir, 'pc.txt') });   // "This computer"
  // 2.194: "This computer" in the Oakbloom folder: a new file counts, one that was there before does not
  const inWs = path.join(workspace, 'tetris/index.html'); ws('tetris/index.html'); { const t = Date.parse(store.allMessages(A).at(-1).at.replace(' ', 'T') + 'Z') / 1000 - 0.008; fs.utimesSync(inWs, t, t); /* the file's clock can lag a little */ } tool(A, 'write_file', { path: inWs }, { file: inWs }); ws('old.csv', 'written over'); tool(A, 'write_file', { path: path.join(workspace, 'old.csv') }, { file: path.join(workspace, 'old.csv') });
  tool(A, 'write_file', { path: '../../pc.txt' }, { file: '../../pc.txt' });
  fs.writeFileSync(path.join(parts, 'lid.step'), 's'); fs.writeFileSync(path.join(parts, 'lid.py'), 's'); fs.writeFileSync(path.join(parts, 'other.step'), 's');
  tool(A, 'file.export', { path: path.join(parts, 'lid.step'), scan: path.join(parts, 'scan.stl') });
  store.addMessage(A, 'assistant', 'done', { partFiles: ['lid.py', 'scan.stl'] });
  if (process.platform !== 'win32') { fs.writeFileSync(path.join(dir, 'far.txt'), 'x'); fs.symlinkSync(path.join(dir, 'far.txt'), path.join(workspace, 'link.txt')); fs.symlinkSync(dir, path.join(workspace, 'way')); for (const f of ['link.txt', 'way/far.txt']) tool(A, 'write_file', { path: f }, { file: f }); }
  const all = ['Parts/lid.py', 'Parts/lid.step', 'Pictures/boat.png', 'Workspace/a.txt', 'Workspace/chart.png', 'Workspace/game/index.html', 'Workspace/report.docx', 'Workspace/tetris/index.html'];
  a.deepEqual(list([A]), all);
  a.deepEqual(list([B]), [], 'a chat that only used them has none');
  a.deepEqual(list([A, B]), [...all, 'Pictures/shared.png', 'Workspace/data.txt'].sort(), 'both chats go: what they share goes too');
  // a branch shows the same files: they stay until it goes too
  const u = store.allMessages(A).find(m => m.role === 'user'), br = store.branch(A, u.id);
  a.deepEqual(list([A]), []); a.deepEqual(list([A, br.id]), all); store.deleteChat(br.id);
  // another chat that names a file the Windows way uses it too
  const W = store.createChat('W').id; ask(W, 'open Workspace\\game\\index.html'); a.deepEqual(list([A]), all.filter(f => !/game/.test(f))); store.deleteChat(W);
  // changed by the user afterwards
  await wait(1700); ws('report.docx', 'my own words'); a.deepEqual(list([A]), all.filter(f => !/report/.test(f)));

  // 2.195: in a project's folder: another project's index.html is not this one; a chat in the same project that names it uses it
  const pr = store.createProject('Games'), G = store.createChat('G', null, pr.id).id, pf = (n, t = 'x') => { const f = path.join(home, 'Projects/Games', n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return f; };
  pf('index.html'); tool(G, 'write_file', { path: 'index.html' }, { file: '../Projects/Games/index.html' }); tool(G, 'read_file', { path: 'mine.txt' }); pf('mine.txt'); tool(G, 'write_file', { path: 'mine.txt' }, { file: '../Projects/Games/mine.txt' });
  const pc = pf('pc/a.html'); tool(G, 'write_file', { path: pc }, { file: pc }); pf('../Other/x.html'); tool(G, 'write_file', { path: 'x' }, { file: '../Projects/../x.html' });
  ask(B, 'index.html'); const g = ['Projects/Games/index.html', 'Projects/Games/pc/a.html']; a.deepEqual(list([G]), g);
  const H = store.createChat('H', null, pr.id).id; ask(H, 'change index.html'); a.deepEqual(list([G]), g.slice(1)); store.deleteChat(H);
  ask(B, 'see Projects/Games/index.html'); a.deepEqual(list([G]), g.slice(1), 'named in full'); store.deleteChat(G);

  // the trash
  if (process.platform === 'linux') { process.env.HOME = dir; process.env.XDG_DATA_HOME = path.join(dir, 'share'); }
  const { trash } = require('../app/core/lib/platform'), odd = path.join(workspace, "å 'x' $(1) & [y].txt"); fs.writeFileSync(odd, 'x');
  const files = [...list([A]).map(f => path.join(home, f)), odd], gone = await trash([...files, path.join(workspace, 'mine.txt')].slice(0, -1));
  a.deepEqual(gone, files); a.ok(files.every(f => !fs.existsSync(f))); a.ok(fs.existsSync(path.join(workspace, 'mine.txt')));
  if (process.platform === 'linux') a.equal(fs.readdirSync(path.join(dir, 'share/Trash/files')).length, files.length, 'they lie in the trash');
  if (process.platform === 'win32') {
    const names = require('node:child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (New-Object -ComObject Shell.Application).Namespace(10).Items() | % { $_.ExtendedProperty('System.Recycle.DeletedFrom') + '\\' + $_.Name }"], { encoding: 'utf8' });
    for (const f of files) a.ok(names.includes(path.join(path.dirname(f), path.parse(f).name)), `${f} is in the Recycle Bin:\n${names}`);
  }
  tidyFolders(gone, workspace); a.ok(!fs.existsSync(path.join(workspace, 'game')) && fs.existsSync(workspace), 'its empty folder went, Workspace stays');
  a.deepEqual(await trash([]), []);
  if (process.platform === 'win32') process.exitCode = 0; else fs.rmSync(dir, { recursive: true, force: true });
  console.log('t184 chat files unit passed');
})().catch(e => { console.error(e); process.exit(1); });
