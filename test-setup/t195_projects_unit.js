// 2.195: every project has its own folder in the Oakbloom folder: which one a chat works in, and that the light workspace keeps to
// it, also with two answers at once.  node test-setup/t195_projects_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const L = f => require('../app/core/lib/' + f), T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oak195-'))), OAK = path.join(T, 'Oakbloom'), WS = path.join(OAK, 'Workspace');
fs.mkdirSync(WS, { recursive: true });
const lib = L('projectdirs.js'), { inside, here, split, mark, marked, clean } = lib, dirs = lib.make({ file: path.join(T, 'pf.json'), home: () => OAK }), ws = L('lightws.js'), tools = L('tools.js');
(async () => {
  // names
  a.equal(dirs.of('p1', 'Games: 3D/2D'), 'Games 3D 2D'); a.equal(dirs.of('p1', 'Renamed'), 'Games 3D 2D', 'a renamed project keeps its folder');
  a.equal(dirs.of('p2', 'games 3d 2d'), 'games 3d 2d (2)'); a.equal(dirs.of('p3', '../..'), 'Project'); a.equal(clean('CON'), 'Project CON'); a.equal(clean('aux.txt'), 'Project aux.txt'); a.equal(clean('Räksmörgås ✨ '), 'Räksmörgås'); a.equal(clean('x'.repeat(59) + ' . y'), 'x'.repeat(59));
  a.equal(dirs.there('p1'), null, 'not made before it is needed'); a.equal(dirs.name('nope'), null);
  // which folder a chat works in
  const row = (name, d) => ({ role: 'tool', data: { name, ok: true, ...d } }), P = { id: 'p1', name: 'x' }, of = (rows, p = P) => dirs.ofChat(rows, p, WS), G = 'Games 3D 2D', user = { role: 'user', data: {} };
  a.equal(of([user]), G); a.equal(of([user], null), null);
  a.equal(of([row('write_file', { file: 'a.html' }), user]), null, 'an older chat in the project: its files are in Workspace');
  a.equal(of([row('write_file', { file: mark('Old', 'a.html') })], null), 'Old', 'moved out of its project: its files are still there');
  a.equal(of([row('run_command', { files: [mark('Old', 'b/c.png')] })]), 'Old');
  a.equal(of([row('write_file', { file: 'a.html', ok: false }), row('write_file', { file: 'a.html', notWritten: true }), row('read_file', { file: 'a.html' })]), G);
  a.equal(of([row('write_file', { file: path.join(OAK, 'Projects', 'Old', 'a.html') })]), 'Old', '"This computer"'); a.equal(of([row('write_file', { file: path.join(WS, 'a.html') })]), null);
  a.equal(of([row('write_file', { file: path.join(T, 'elsewhere.txt') })]), G, 'a file elsewhere says nothing');
  a.equal(split('../Projects/../x'), null); a.equal(split('../Projects/a'), null); a.deepEqual(split(mark('A b', 'c/d.e')), { folder: 'A b', rel: 'c/d.e' });
  a.equal(inside('A', () => marked({ file: '/x/y' })).file, '/x/y'); a.equal(marked({ file: 'y' }).file, 'y');

  // the light workspace
  ws.configure({ root: path.join(T, 'light'), folder: WS, projects: dirs.root() });
  const put = (path, content) => ws.execute('write_file', { path, content }), read = async p => (await ws.execute('read_file', { path: p })).text;
  await put('index.html', 'W');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const job = (f, t) => inside(f, async () => { const r = await put('index.html', t); await wait(20); a.equal(here(), f); a.equal(await read('index.html'), t); a.match(r.text, /^Wrote index\.html /); return r.file; });
  a.deepEqual(await Promise.all([job('A b', '1'), job('C', '2')]), ['../Projects/A b/index.html', '../Projects/C/index.html']);
  a.equal(await read('index.html'), 'W');
  await inside('C', async () => {
    for (const p of ['../A b/index.html', '../Projects/A b/index.html', '../../Workspace/index.html', path.join(WS, 'index.html')]) { a.ok(!(await put(p, 'x')).ok, p); a.ok(!(await ws.execute('read_file', { path: p })).ok, p); }
    a.equal(await read('../Projects/C/index.html'), '2'); a.deepEqual(ws.listNames(), ['index.html']); a.equal((await ws.execute('list_files', {})).text, 'index.html (1 bytes)');
    const e = await ws.execute('edit_file', { path: '~/Workspace/index.html', old_text: '2', new_text: '3' }); a.equal(e.file, '../Projects/C/index.html');
    fs.writeFileSync(path.join(OAK, 'Projects/C/p.js'), "const fs=require('fs');fs.writeFileSync('out.csv','1');for(const f of ['../A b/index.html','../../Workspace/index.html'])try{fs.readFileSync(f);console.log('OPEN')}catch{console.log('shut')}");
    const r = await ws.execute('run_javascript', { file: 'p.js' }); a.equal(r.output, 'shut\nshut', r.text); a.deepEqual(r.files, ['../Projects/C/out.csv']);
    const d = await tools.makeTools({ workspace: ws }).execute('create_document', { path: 'r.docx', markdown: '# Hi' }); a.equal(d.file, '../Projects/C/r.docx', d.text); a.match(d.text, /^Created r\.docx /);
  });
  // the window opens a file by the name in the chat
  a.equal(ws.wsPath('../Projects/A b/index.html'), path.join(OAK, 'Projects/A b/index.html')); a.equal(ws.wsPath('index.html'), path.join(WS, 'index.html'));
  for (const p of ['../Projects/A b/../C/index.html', '../Projects/gone/a.html', '../Projects/../x/y', '../x.html']) a.throws(() => ws.wsPath(p), p);
  if (process.platform !== 'win32') { fs.symlinkSync(WS, path.join(OAK, 'Projects/C/way')); a.throws(() => ws.wsPath('../Projects/C/way/index.html')); }
  a.equal(dirs.there('p1'), null); await inside(G, () => put('a.txt', 'x')); a.equal(dirs.there('p1'), path.join(OAK, 'Projects', G)); dirs.forget('p1'); a.equal(dirs.name('p1'), null);

  // the Full workspace: the command sent to the container
  const calls = [], podman = L('podman.js'), run = podman.run; podman.run = async (args, o = {}) => { calls.push({ args, input: o.input }); return { code: 0, out: '', err: '' }; };
  if (process.platform === 'linux') {
    const full = L('workspace.js'); podman.configure({ workspace: WS, projects: dirs.root(), parts: null });
    const sent = async (f, command) => { calls.length = 0; await inside(f, () => full.execute('run_command', { command })); return Buffer.from(/echo (\S+) \| base64/.exec(calls[0].args.at(-1))[1], 'base64').toString(); };
    a.ok(!/Projects/.test(await sent(null, 'ls ~/Workspace')), 'a chat outside projects: as before');
    a.match(await sent('C', 'ls ~/Workspace "$HOME/Workspace/a b" ~/Workspaces'), /mkdir -p '\/home\/oakbloom\/Projects\/C' && cd [^\n]+\n[^]*'ls \/home\/oakbloom\/Projects\/C "\/home\/oakbloom\/Projects\/C\/a b" ~\/Workspaces'/);
    const s = await sent('A b', "cat ~/Workspace/x '~/Workspace'"); a.match(s, /ln -sfn '\/home\/oakbloom\/Projects\/A b' \/home\/oakbloom\/\.oak-projects\/[0-9a-f]{10}\n/); a.ok(!/cat [^\n]*Projects\/A b/.test(s));
    const w = await inside('A b', () => full.execute('write_file', { path: '~/Projects/A b/s/x.py', content: 'x' })); a.equal(w.file, '../Projects/A b/s/x.py'); a.match(w.text, /^Wrote ~\/Workspace\/s\/x\.py /);
    a.equal(inside('C', () => full.wsPath('/home/oakbloom/Workspace/q')), '/home/oakbloom/Projects/C/q'); a.throws(() => inside('C', () => full.wsPath('../A b/index.html'))); a.throws(() => inside('C', () => full.wsPath('../Projects/A b/index.html')));
    a.equal(full.windowsPathOf('../Projects/A b/index.html'), path.join(OAK, 'Projects/A b/index.html')); a.equal(full.windowsPathOf('index.html'), path.join(WS, 'index.html')); a.throws(() => full.windowsPathOf('../Projects/C/way/index.html')); a.throws(() => full.windowsPathOf('../Projects/gone/x.html'));
    a.ok(podman.runArgs().includes(`${dirs.root()}:/home/oakbloom/Projects:z`));
  }
  podman.run = run; fs.rmSync(T, { recursive: true, force: true });
  console.log('t195 projects unit passed');
})().catch(e => { console.error(e); process.exit(1); });
