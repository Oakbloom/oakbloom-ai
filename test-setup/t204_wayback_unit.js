// 2.204: the way back after a command that renamed, moved or deleted files (lib/wayback.js), with real commands in a home folder of its own (Linux and Windows).
//   node test-setup/t204_wayback_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
// a pattern after -LiteralPath matches nothing on Windows, so such a command is not run
{ const { literalStar: f } = require('../app/core/lib/computerwin'); assert(f('Remove-Item -LiteralPath "C:\\old logs\\*"')); assert(f("del -literalpath 'a?.txt' -Force"));
  for (const c of ['Remove-Item -Path "C:\\x\\*"', 'Remove-Item -LiteralPath "C:\\x\\a.txt"; ls *', 'Get-Item -LiteralPath "\\\\?\\C:\\x"', 'ls -LiteralPath $p | ? { $_ }']) assert(!f(c), c); }
if (process.platform === 'win32') {
  // the same with PowerShell commands; the recycle bin is looked into through the shell
  const T = fs.mkdtempSync(path.join(fs.realpathSync.native(os.homedir()), 't204-')), D = path.join(T, "Pictures o'x"), W = require('../app/core/lib/wayback'), store = path.join(T, 'undo');
  const ps = (c, cwd = D) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', c], { cwd, encoding: 'utf8' });
  const all = () => fs.readdirSync(D, { recursive: true }).filter(n => fs.statSync(path.join(D, n)).isFile()).sort().map(n => `${n}=${fs.readFileSync(path.join(D, n), 'utf8')}`).join('\n');
  const reset = () => { fs.rmSync(D, { recursive: true, force: true }); fs.mkdirSync(path.join(D, 'sub'), { recursive: true }); for (const n of ['IMG_1.png', 'IMG_2.png', 'a b.txt', "it's.txt", 'sub/x.txt']) fs.writeFileSync(path.join(D, n), n); };
  const run = async c => { const was = await W.before(c, D, { home: T, store }); ps(c); return W.after(was, Date.now() + 1e6); };
  (async () => { try {
    for (const c of ["Get-ChildItem *.png | Rename-Item -NewName { '2026-05-02_' + $_.Name }", 'New-Item -ItemType Directory new | Out-Null; Move-Item *.txt new', "mv IMG_1.png t; mv IMG_2.png IMG_1.png; mv t IMG_2.png", 'ren sub other']) {
      reset(); const old = all(), said = await run(c), m = /made by Oakbloom: (powershell .*)\n/.exec(said); assert(m, `${c}: ${said}`); assert.notStrictEqual(all(), old);
      const out = ps(m[1], T); assert(/Left: 0\./.test(out), out); assert.strictEqual(all(), old, c); assert(!fs.existsSync(path.join(D, 'new')) && !fs.existsSync(path.join(D, 'other')));
    }
    // deleted: in the recycle bin with its place, and back from there, the newest of two with one name
    for (const c of ["Remove-Item 'a b.txt'; del sub -Recurse", "Add-Type -AssemblyName Microsoft.VisualBasic; foreach ($f in 'a b.txt', 'sub\\x.txt') { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(\"$pwd\\$f\", 'OnlyErrorDialogs', 'SendToRecycleBin') }"]) {
      reset(); fs.writeFileSync(path.join(D, 'a b.txt'), `new for ${c.length}`); const old = all(), said = await run(c), m = /made by Oakbloom: (powershell .*)\n/.exec(said);
      assert(/The deleted 2 files are in the recycle bin/.test(said) && m, said); assert(!fs.existsSync(path.join(D, 'a b.txt')) && !fs.existsSync(path.join(D, 'sub', 'x.txt')), 'still deleted');
      const out = ps(m[1], T); assert(/Put back: 2\. Left: 0\./.test(out), out); assert.strictEqual(all(), old, c); assert(/Left: 2\./.test((() => { try { return ps(m[1], T); } catch (e) { return String(e.stdout); } })()), 'nothing is written over');
    }
    // a folder deleted whole, the way a click on Delete does it, and with the command that names the recycle bin (seen on a laptop: no undo at all)
    for (const [n, c] of ["$s = New-Object -ComObject Shell.Application; $s.Namespace(\"$pwd\").ParseName('Old').InvokeVerb('delete'); Start-Sleep -Seconds 2", "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(\"$pwd\\Old\", 'OnlyErrorDialogs', 'SendToRecycleBin')"].entries()) {
      reset(); const O = path.join(D, 'Old'); fs.mkdirSync(path.join(O, 'in'), { recursive: true }); for (const f of ['1.txt', '2.txt', 'in/3.txt']) fs.writeFileSync(path.join(O, f), f + n);
      const old = all(), said = await run(c); if (fs.existsSync(O)) { console.log(`not deleted here, so not tried: ${c.slice(0, 60)}`); assert(n === 0); continue; }
      const m = /made by Oakbloom: (powershell .*)\n/.exec(said); assert(/The deleted 3 files are in the recycle bin\./.test(said) && m, said);
      const out = ps(m[1], T); assert(/Put back: 3\. Left: 0\./.test(out), out); assert.strictEqual(all(), old, c);
    }
    // 200 at once, with long names: more than a command line holds
    reset(); const many = path.join(D, 'many'); fs.mkdirSync(many); for (let i = 0; i < 200; i++) fs.writeFileSync(path.join(many, `${'a rather long name å '.repeat(4)}${i}.txt`), String(i));
    { const said = await run('Remove-Item many -Recurse'), m = /made by Oakbloom: (powershell .*)\n/.exec(said); assert(/The deleted 200 files are in the recycle bin/.test(said) && m, said); assert(!fs.existsSync(many), 'deleted');
      const t0 = Date.now(), out = ps(m[1], T); assert(/Put back: 200\. Left: 0\./.test(out), out); assert.strictEqual(fs.readdirSync(many).length, 200); console.log(`200 put back in ${Date.now() - t0} ms`); fs.rmSync(many, { recursive: true }); }
    // the recycle bin cannot be used: the files stay, and it is said
    { reset(); const P = process.env.PATH, was = await W.before('del sub -Recurse', D, { home: T, store }); fs.rmSync(path.join(D, 'sub'), { recursive: true }); process.env.PATH = T; let said;
      try { said = await W.after(was, Date.now() + 1e6); } finally { process.env.PATH = P; } assert(/^\n\[?.*Not deleted: /s.test(said) && fs.existsSync(path.join(D, 'sub', 'x.txt')), said); }
    assert.strictEqual(await W.before('Get-ChildItem', D, { home: T, store }), null);
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
  console.log('T204 WAY BACK PASSED'); process.exit(0); })().catch(e => { console.error(e); process.exit(1); });
  return;
}
if (process.platform !== 'linux') { console.log('skipped'); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't204-')), HOME = path.join(T, "home o'x"), D = path.join(HOME, 'Pictures'); process.env.HOME = HOME; delete process.env.XDG_DATA_HOME;
const W = require('../app/core/lib/wayback'), store = path.join(T, 'undo'), sh = (c, cwd = D) => execFileSync('bash', ['-c', c], { cwd, encoding: 'utf8' });
const all = d => sh('find . -type f -not -path "*/.*" -printf "%P " -exec cat {} \\; | sort', d), put = (n, t) => { fs.mkdirSync(path.dirname(path.join(HOME, n)), { recursive: true }); fs.writeFileSync(path.join(HOME, n), `${t || n}\n`); };
const reset = () => { fs.rmSync(HOME, { recursive: true, force: true }); for (const n of ['IMG_1.png', 'IMG_2.png', 'a b.txt', "it's.txt", 'sub/x.txt']) put(`Pictures/${n}`); put('Documents/note.txt'); };
const run = async (c, cwd = D, since = Date.now() + 1e6) => { const was = await W.before(c, cwd, { home: HOME, store }); sh(c, cwd); return W.after(was, since); };
const undo = said => { const m = /made by Oakbloom: (bash .*)\n/.exec(said); assert(m, said); return sh(m[1], '/'); };
const trash = () => { try { return fs.readdirSync(path.join(HOME, '.local/share/Trash/files')).sort(); } catch { return []; } };
(async () => {
// two steps renamed files: the second one's answer names both ways back, and after one of them the other is still told
{ const l = [], b = n => `\n[Undo for the file this step renamed or moved, made by Oakbloom: bash /u/undo-2026122900000${n}-abcd.sh\nTell the user this command]`;
  assert.strictEqual(W.chain(l, 'mv a b', b(1), true), ''); assert(/newest first: bash \/u\/undo-20261229000002-abcd\.sh; bash \/u\/undo-20261229000001-abcd\.sh\]/.test(W.chain(l, 'mv c d', b(2), true)));
  assert(/Not undone yet, .*0001-abcd/.test(W.chain(l, 'bash /u/undo-20261229000002-abcd.sh', '', true))); assert.strictEqual(W.chain(l, 'ls', '', true), ''); assert(/Not undone/.test(W.chain(l, 'bash /u/undo-20261229000001-abcd.sh', '', false))); assert.strictEqual(W.chain(l, 'bash /u/undo-20261229000001-abcd.sh', '', true), ''); assert.strictEqual(l.length, 0); }
// out of their folder without a word about it
{ const H = fs.mkdtempSync(path.join(os.tmpdir(), 't204o-')); fs.mkdirSync(path.join(H, 'p')); fs.writeFileSync(path.join(H, 'p/a.png'), 'a'); const w = await W.before('mv p/a.png b.png', H, { home: H, store: path.join(H, '.undo') }); fs.renameSync(path.join(H, 'p/a.png'), path.join(H, 'b.png')); const said = await W.after(w, Date.now() + 1e6);
  assert(said.includes(`1 file is not in ${path.join(H, 'p')} any more, but in ${H}.`), said);
  // 2.206: a folder that the command names is where it was meant to go
  fs.mkdirSync(path.join(H, 'Videos')); fs.writeFileSync(path.join(H, 'p/m.mkv'), 'm'); const w2 = await W.before('mv p/m.mkv Videos/', H, { home: H, store: path.join(H, '.undo') }); fs.renameSync(path.join(H, 'p/m.mkv'), path.join(H, 'Videos/m.mkv'));
  const said2 = await W.after(w2, Date.now() + 1e6); assert(/m\.mkv -> \.\.\/Videos\/m\.mkv/.test(said2) && !/any more, but in/.test(said2), said2); fs.rmSync(H, { recursive: true }); }
// going on from names that came out wrong: back to the start first; not after they were undone
{ const l = [], b = (n, bad, now = 'a -> %b') => `\n[Undo for the file this step renamed or moved, made by Oakbloom: bash /u/undo-2026122900000${n}-abcd.sh\nTheir names now: ${now}. Tell the user these, not what${bad ? '\nThis went wrong: a new name has a piece of the pattern in it' : ''}]`;
  W.chain(l, 'mv a %b', b(1, true), true); assert(/this step went on from them\. Put everything back first, newest first: bash \S+2-abcd\.sh; bash \S+1-abcd\.sh\. Then/.test(W.chain(l, 'mv %b c%b', b(2, false, 'x -> y; %b -> c%b'), true)));
  { const k = []; W.chain(k, 'mv', b(1, true, 'DSC_1.png -> _DSC_1.png'), true); assert(!/went on/.test(W.chain(k, 'mv', b(2, false, '_DSC_1.png -> 2026-07-14_DSC_1.png'), true)));
    const j = []; W.chain(j, 'mv', b(1, true, 'DSC_1.png -> _DSC_1.png'), true); assert(/went on/.test(W.chain(j, 'mv', b(2, false, '_DSC_1.png -> 2026-07-14__DSC_1.png'), true))); }
  W.chain(l, 'bash /u/undo-20261229000002-abcd.sh; bash /u/undo-20261229000001-abcd.sh', '', true); assert.strictEqual(l.length, 0); assert.strictEqual(W.chain(l, 'mv a b', b(3), true), ''); assert(!/went on/.test(W.chain(l, 'mv c d', b(4), true))); }
// a folder that a command put in the trash whole: one thing there, and back with all that is in it
{ let ok = true; reset(); put('Pictures/Old/1.txt'); put('Pictures/Old/2.txt'); put('Pictures/Old/in/3.txt'); const old = all(D); let said = ''; try { said = await run('gio trash Old "a b.txt"'); } catch (e) { ok = false; console.log(`gio trash does not work here, not tried: ${String(e.message).split('\n')[1]}`); }
  if (ok) { assert(/The deleted 4 files are in the trash\./.test(said), said); const out = undo(said); assert(/Put back: 4\. Left: 0\./.test(out), out); assert.strictEqual(all(D), old); assert(!trash().length); } }
// a pattern that was not filled in is called wrong
{ const H = fs.mkdtempSync(path.join(os.tmpdir(), 't204p-')); for (const n of ['a.png', '50% off.txt']) fs.writeFileSync(path.join(H, n), n);
  for (const [c, bad] of [["mkdir '%(' && mv a.png '%(/D_a.png'", true], ["mv '%(/D_a.png' a.png; mv '50% off.txt' 'half% off.txt'", false], ['mv a.png b.png', false], ['mv b.png :DateTimeOriginal', true], ['mv :DateTimeOriginal "2026:07:14 11:15:00+02:00_b.png"', true], ['mv 2026* "Meeting 10:30.png"', false], ['mv Meeting* 2026-07-14_.14', true], ['mv 2026* a.png; mv a.png a.PNG', false]]) { const w = await W.before(c, H, { home: H, store: path.join(H, '.undo') }); execFileSync('bash', ['-c', c], { cwd: H }); const said = await W.after(w, Date.now() + 1e6); assert.strictEqual(/This went wrong: a new name has a piece of the pattern in it/.test(said), bad, c + said); }
  fs.rmSync(H, { recursive: true }); }
// a folder that the command goes into, from the home folder: what was sorted into new folders there is found again
{ const H = fs.mkdtempSync(path.join(os.tmpdir(), 't204h-')), L = path.join(H, 'Loads'); fs.mkdirSync(L); for (const n of ['a.png', 'b.pdf']) fs.writeFileSync(path.join(L, n), n);
  const c = `cd ${L} && mkdir -p Pics Docs && mv *.png Pics/ && mv *.pdf Docs/`, w = await W.before(c, H, { home: H, store: path.join(H, '.undo') }); execFileSync('bash', ['-c', c], { cwd: H }); const said = await W.after(w, Date.now() + 1e6);
  assert(/2 files this step renamed or moved/.test(said), said); execFileSync('bash', [/bash (\S+\.sh)/.exec(said)[1]]); assert.deepStrictEqual(fs.readdirSync(L).sort(), ['a.png', 'b.pdf']); fs.rmSync(H, { recursive: true }); }
for (const [c, cwd] of [
  ['for f in *.png; do mv "$f" "2026-05-02_$f"; done'], ['mv IMG_1.png t; mv IMG_2.png IMG_1.png; mv t IMG_2.png'], ['mkdir -p "New one" && mv *.txt "New one/"'], ['mv sub other'],
  [`mv "$HOME/Pictures/a b.txt" ~/Documents/`, HOME], [`python3 -c "import os; os.rename('IMG_1.png', 'z.png')"`], ['mv IMG_1.png IMG_3.png; rm -f IMG_9.png'],
]) { reset(); const old = all(HOME), said = await run(c, cwd); assert.notStrictEqual(all(HOME), old, c); const out = undo(said); assert(/Left: 0\./.test(out), out); assert.strictEqual(all(HOME), old, c); assert(!fs.existsSync(path.join(D, 'New one')) && !fs.existsSync(path.join(D, 'other'))); }
// one that cannot go back is left, and nothing is written over
reset(); let said = await run('mv IMG_1.png b.png'); put('Pictures/IMG_1.png', 'new'); assert.throws(() => undo(said)); assert.strictEqual(sh('cat IMG_1.png b.png'), 'new\nPictures/IMG_1.png\n');
// deleted: in the trash with its place, two of one name too; the chat's own files, hidden ones and moved ones are not
reset(); said = await run("rm 'a b.txt' && rm -r sub"); assert(/The deleted 2 files are in the trash/.test(said), said); assert.deepStrictEqual(trash(), ['a b.txt', 'x.txt']); const both = said;
assert(fs.readFileSync(path.join(HOME, '.local/share/Trash/info/a b.txt.trashinfo'), 'utf8').includes(`Path=${HOME.split('/').map(encodeURIComponent).join('/')}/Pictures/a%20b.txt\n`));
put('Pictures/a b.txt', 'again'); await run('rm "a b.txt"'); assert.deepStrictEqual(trash(), ['a b.2.txt', 'a b.txt', 'x.txt']);
put('Pictures/a b.txt', 'third'); assert.throws(() => undo(both)); assert(fs.existsSync(path.join(D, 'sub/x.txt'))); assert.strictEqual(sh('cat "a b.txt"'), 'third\n'); fs.rmSync(path.join(D, 'a b.txt')); assert.throws(() => undo(both)); assert.strictEqual(sh('cat "a b.txt"'), 'Pictures/a b.txt\n'); assert.deepStrictEqual(trash(), ['a b.2.txt']); said = await run('rm sub/x.txt'); assert(/Put back: 1\. Left: 0/.test(undo(said))); await run('rm sub/x.txt "a b.txt"');
assert.strictEqual(await run('rm IMG_1.png', D, 0), ''); assert.strictEqual(trash().length, 3); await run(`mkdir -p ${T}/far && mv IMG_2.png ${T}/far/ && rm -f nothing`); assert.strictEqual(trash().length, 3);
// led astray: far down in a new folder, written anew elsewhere, outside the home folder, changed and renamed. All are found, and the way back is right
fs.writeFileSync(path.join(T, 'anew.py'), 'import sys, os\nfor a in sys.argv[1:]:\n    open(os.path.basename(a), "w").write(open(a).read()); os.remove(a)\n');
for (const [c, cwd, wrong] of [
  ['d="%Y-%m-$HOME/Pictures" && mkdir -p "$d" && python3 -c "import sys, shutil; [shutil.move(a, sys.argv[1]) for a in sys.argv[2:]]" "$d" "$HOME"/Pictures/*.png', HOME, true],
[`python3 ${T}/anew.py "$HOME"/Pictures/*.png`, HOME],
  [`mkdir -p ${T}/away && mv *.png ${T}/away/`], ['echo more >> IMG_1.png; mv IMG_1.png new.png', D, null, true],
]) { reset(); const old = all(HOME); said = await run(c, cwd); assert.strictEqual(/This went wrong/.test(said), !!wrong, said); const out = undo(said); assert(/Left: 0\./.test(out), out); if (!/echo more/.test(c)) assert.strictEqual(all(HOME), old, c); else assert(fs.existsSync(path.join(D, 'IMG_1.png'))); }
reset(); said = await run('for f in *.png; do mv "$f" "_$f"; done'); assert(/_IMG_1\.png only got a sign in front/.test(said) && !/This went wrong/.test(said), said); undo(said); assert(!/sign in front/.test(await run('mv IMG_1.png 2026-05-02_IMG_1.png')));
// a new name, a new time and another folder, by a program; and one that also writes in the file: the originals were kept
fs.writeFileSync(path.join(T, 'both.py'), 'import sys, os\nfor k, a in enumerate(sys.argv[2:]):\n    open("2026-05-0%d_" % k, "w").write(open(a).read() + sys.argv[1]); os.remove(a)\n');
for (const [more, line] of [['', /renamed or moved/], ['tag', /2 files are no longer in .*Pictures, and Oakbloom did not find them under another name \(IMG_1\.png, IMG_2\.png\)\. It kept the originals in the trash\./]]) { reset(); const old = all(D); said = await run(`python3 ${T}/both.py "${more}" ~/Pictures/*.png`, HOME); assert(line.test(said), said); assert(/Left: 0\./.test(undo(said))); assert.strictEqual(all(D), old); }
// a script that takes files away: in the trash; where no second name could be taken it is said, but not of files the chat made itself
reset(); fs.writeFileSync(path.join(T, 'away.py'), 'import os; [os.unlink(f) for f in ("IMG_1.png", "IMG_2.png")]'); said = await run(`python3 ${T}/away.py`); assert(/kept the originals in the trash/.test(said), said); undo(said); assert(fs.existsSync(path.join(D, 'IMG_1.png')));
{ const link = fs.promises.link; fs.promises.link = async () => { throw new Error('another disk'); }; reset(); said = await run(`python3 ${T}/away.py`); fs.promises.link = link; } assert(/2 files are no longer in .*Pictures, and Oakbloom did not find where they went \(IMG_1.png, IMG_2.png\)\. Look for them/.test(said), said); assert(!/made by Oakbloom/.test(said));
{ const l = []; W.chain(l, 'x', said, true); W.chain(l, 'mv a b', '\nmade by Oakbloom: bash /u/undo-20261229000001-abcd.sh', true); assert(/does not cover the files that were not found/.test(W.chain(l, 'mv c d', '\nmade by Oakbloom: bash /u/undo-20261229000002-abcd.sh', true))); }
reset(); assert.strictEqual(await run(`python3 ${T}/away.py`, D, 0), '');
// nothing moved: nothing said, and nothing left behind
for (const c of ['echo x > new.txt', 'python3 -c "print(1)"', 'sed -i s/x/y/ sub/x.txt; rm -f no', 'cp sub/x.txt c.txt']) { reset(); assert.strictEqual(await run(c), '', c); }
assert(!fs.readdirSync(store).some(n => n.startsWith('links-'))); assert.strictEqual(await W.before('ls -la', D, { home: HOME, store }), null);
  // through a chat on the computer: said in the step's result and in its log; a folder's name is found
  reset(); const L = n => require('../app/core/lib/' + n), pc = L('computer').make({ dataDir: path.join(T, 'data') }).forChat('c', { said: 'x' });
  const step = async command => { const a = { command }; pc.allow('run_command', a, await pc.question('run_command', a)); return (await pc.execute('run_command', a)).text; }, old = all(D);
  undo(await step(`cd '${D.replace(/'/g, `'\\''`)}' && mv IMG_1.png c.png`)); assert.strictEqual(all(D), old);
  assert(/The deleted file is in the trash/.test(await step('rm IMG_2.png'))); assert(/made by Oakbloom: bash/.test(fs.readFileSync(path.join(T, 'data/computer/changes.log'), 'utf8')));
  await step('echo x > mine.txt'); assert(!/trash/.test(await step('rm mine.txt')), 'the chat\'s own file');
  // pictures by a pattern: what really came out; photos to mail in a .tar.gz
  { fs.writeFileSync(path.join(T, 'convert'), '#!/bin/bash\necho x > ./-0\n', { mode: 0o755 }); reset(); fs.mkdirSync(path.join(T, 'home2'), { recursive: true });
    const t = await step(`cd '${D.replace(/'/g, `'\\''`)}' && PATH="${T}:$PATH" convert *.png -resize 50% small/`); assert(/New files from this step: 1 \((?:.*\/)?-0\)\./.test(t), t);
    const mail = L('computer').make({ dataDir: path.join(T, 'data') }).forChat('m', { said: 'Pack the photos so I can mail them' }), a = { command: `tar -czf ${T}/p.tar.gz -C ${T} away.py` }; mail.allow('run_command', a, await mail.question('run_command', a)); assert(/Make a \.zip instead \((?:zip -r|python3 -m zipfile)/.test((await mail.execute('run_command', a)).text)); assert(!/\.zip instead/.test(await step(`tar -czf ${T}/q.tar.gz -C ${T} away.py`))); }
  // a workbook that a script saves again, named inside the script only: a copy first; not for one that only reads
  { fs.writeFileSync(path.join(D, 'hours.xlsx'), 'old'); fs.utimesSync(path.join(D, 'hours.xlsx'), 1e9, 1e9); const go = t => { fs.writeFileSync(path.join(D, 'fix.py'), t); return step(`cd '${D.replace(/'/g, `'\\''`)}' && python3 fix.py`); };
    assert(!/hours\.xlsx/.test((await go("print(open('hours.xlsx').read())")).split('Output')[1] || '')); assert(/\[Copies made before this step: .*hours\.xlsx/.test(await go("class W:\n    def save(s, f): open(f, 'w').write('new')\nW().save('hours.xlsx')")));
    // 2.208: also when the chat stands in another folder and the command goes there first (no copy was made, and the new heading stayed plain)
    fs.mkdirSync(path.join(T, 'else'), { recursive: true }); fs.writeFileSync(path.join(D, 'hours.xlsx'), 'old');
    const far = L('computer').make({ dataDir: path.join(T, 'data') }).forChat('far', { said: 'x', base: path.join(T, 'else') }), b = { command: `cd '${D.replace(/'/g, `'\\''`)}' && cp hours.xlsx h.bak && python3 fix.py` };
    far.allow('run_command', b, await far.question('run_command', b)); assert(/\[Copies made before this step: .*hours\.xlsx/.test((await far.execute('run_command', b)).text)); }
  // a question, and a command that changes programs; and one that skips the check of who made it
  { const ask = async (said, command) => ((await L('computer').make({ dataDir: path.join(T, 'data') }).forChat('q', { said }).question('run_command', { command })) || { warn: [] }).warn.join(' ');
    assert(/You asked a question/.test(await ask('Hi\nIs my computer up to date?', 'sudo dnf upgrade -y'))); for (const t of ['Can you install VLC?', 'Update my computer.', 'What is VLC? Install it.']) assert(!/You asked a question/.test(await ask(t, 'sudo dnf upgrade -y')), t);
    for (const [c, on] of [['ls /etc; sudo dnf upgrade -y x', 1], ['cd /tmp && sudo dnf install -y ./a.rpm', 1], ['sudo dnf distro-sync -y', 1], ['dnf upgrade --assumeno', 0], ['cd /tmp && dnf download x | tail -3 && rpm -qi x', 0], ['sudo rpm -Uvh x', 1]]) assert.strictEqual(/You asked a question/.test(await ask('Is it up to date?', c)), !!on, c);
    assert(/Nobody checks who made it/.test(await ask('x', 'sudo dnf install -y /tmp/lib-1.rpm'))); assert(!/Nobody checks/.test(await ask('x', 'sudo dnf install -y vlc')));
    for (const [c, on] of [['chmod +x a.sh && ls -laR b', 0], ['chmod u+x -R b', 1], ['rm a.txt; ls -R b', 0], ['rm -f -r b', 1]]) assert.strictEqual(/many files at once|deletes files/.test(await ask('x', c)), !!on, c);
    assert(!/Nobody checks/.test(await ask('x', 'rpm -qip a.rpm')));
    assert(/genuine/.test(await ask('x', 'sudo rpm -U --nosignature a.rpm'))); assert(/genuine/.test(await ask('x', 'curl -sSk https://x.y/a -o a'))); assert(!/genuine/.test(await ask('x', 'curl -s https://x.y/k -o k'))); }
  // exiftool and a date that is not there: the file's own time, once it says so (a made-up exiftool)
  { fs.mkdirSync(path.join(T, 'pb')); fs.writeFileSync(path.join(T, 'pb/exiftool'), '#!/bin/bash\ncase "$1" in -a) echo "Warning: No writable tags set from a.png";; -b) echo "2026:07:14 10:00:00";; -c) echo "    2 image files updated";; *) echo "    2 image files read";; esac\n', { mode: 0o755 });
    for (const [o, on] of [['-a', true], ['-d', true], ['-b', false], ['-c', false]]) assert.strictEqual(/they carry none/.test(await step(`PATH="${T}/pb:$PATH" exiftool ${o} -DateTimeOriginal nothing`)), on, o); }
  // a Python without the library for workbooks: the app's own steps are named, once and only then
  assert(/openpyxl is not needed: read_file .* create_document/.test(await step(`echo "ModuleNotFoundError: No module named 'openpyxl'" >&2; exit 1`))); assert(!/is not needed/.test(await step(`echo "ModuleNotFoundError: No module named 'numpy'" >&2; exit 1`)));
  // two steps, both undone: the second answer names both, running one tells of the other, and an undo has no undo of its own
  reset(); { const pc2 = L('computer').make({ dataDir: path.join(T, 'data') }).forChat('d', { said: 'x' }), go = async command => { const a = { command }; pc2.allow('run_command', a, await pc2.question('run_command', a)); return (await pc2.execute('run_command', a)).text; };
    const o = all(D); await go(`cd '${D.replace(/'/g, `'\\''`)}' && mv IMG_1.png :x.png`); const t = await go('mv IMG_2.png d.png'), both = /newest first: (bash \S+\.sh); (bash \S+\.sh)\]/.exec(t); assert(both, t);
    const u = await go(both[1]); assert(/Put back: 1/.test(u) && u.includes(both[2]) && !/made by Oakbloom/.test(u), u); assert(!/Not undone/.test(await go(both[2]))); assert.strictEqual(all(D), o); }
  assert(/\/sub\n/.test(`${(await L('searchfiles').searchFiles({ query: 'sub', folder: D, mayRead: () => true })).text.replace(/\/\n/g, '\n')}\n`));
  fs.rmSync(T, { recursive: true, force: true }); console.log('T204 WAY BACK PASSED'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
