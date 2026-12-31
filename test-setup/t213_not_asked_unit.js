// 2.208: "Clean up my Downloads folder" does not delete what the user never spoke of deleting (lib/notasked.js).   node t213_not_asked_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const T = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'oak-ask-')), H = path.join(T, 'home'), D = path.join(H, 'Downloads'); process.env.HOME = H; process.env.USERPROFILE = H;
const { goes } = require('../app/core/lib/notasked');
const put = (n, t) => { fs.mkdirSync(path.dirname(path.join(H, n)), { recursive: true }); fs.writeFileSync(path.join(H, n), t); };
for (const [n, t] of [['Downloads/movie.mkv', 'film'], ['Downloads/setup-old.iso', 'disk'], ['Downloads/report.pdf', 'same'], ['Downloads/report (1).pdf', 'same'], ['Downloads/empty.part', ''], ['Downloads/build/x.o', 'o'], ['Downloads/old/x.txt', 'x'], ['code/.git/HEAD', 'x'], ['code/a.js', 'a']]) put(n, t);
const names = (c, said = 'Clean up my Downloads folder.', o = {}) => goes(c, [D], { said, home: H, ...o }).map(f => path.basename(f)).sort().join();
// the command that was seen, from the folder it goes to
assert.strictEqual(names('cd ~/Downloads && rm "report (1).pdf" && rm movie.mkv setup-old.iso && mkdir -p Documents && mv notes.txt ~/Documents/'), 'movie.mkv,setup-old.iso');
for (const [c, out] of [['rm -f "report (1).pdf"', ''], ['rm report.pdf "report (1).pdf"', 'report (1).pdf,report.pdf'], ['rm -- *.iso', 'setup-old.iso'], ['rm -rf ~/Downloads/old', 'old'], ['rm -rf build', ''], ['rm empty.part', ''],
  [`rm "${D}/movie.mkv"`, 'movie.mkv'], ['gio trash movie.mkv', 'movie.mkv'], ["for f in x; do rm 'movie.mkv'; done", 'movie.mkv'], ['echo rm movie.mkv', ''], ['ls -la; du -sh *', ''],
  // 2.216: the ways round it: a move into the trash (seen), names set first, find
  ['mkdir -p ~/.local/share/Trash/files ~/Videos && cd ~/Downloads && mv "report (1).pdf" setup-old.iso ~/.local/share/Trash/files/ && mv movie.mkv ~/Videos/', 'setup-old.iso'], ['mv -t ~/.Trash movie.mkv', 'movie.mkv'],
  ['D=~/Downloads; gio trash "$D/movie.mkv"', 'movie.mkv'], ['/usr/bin/rm movie.mkv', 'movie.mkv'], ['find ~/Downloads -name "*.iso" -delete', 'setup-old.iso'], ['find . -type f -iname "*.mkv" -print0 | xargs -0 rm', 'movie.mkv'], ['find ~/Downloads -name "*.iso"', ''], ['find ~/Downloads -type f -exec ls {} +', ''], ['mv movie.mkv ~/Videos/', ''], ['rm none.txt', ''], ['cp movie.mkv /x && rm movie.mkv', ''], [`rm ${H}/code/a.js`, '']]) assert.strictEqual(names(c), out, c);
for (const s of ['Delete the film', 'Ta bort filmen', 'Släng det jag inte behöver', 'Remove duplicates', 'Get rid of old stuff', 'Lösche den Film', 'Empty the folder']) assert.strictEqual(names('rm movie.mkv', s), '', s);
for (const s of ['Städa mina hämtade filer', 'Tidy this up', 'What is this format?', 'Sort my photos']) assert.strictEqual(names('rm movie.mkv', s), 'movie.mkv', s);
assert.strictEqual(names('rm movie.mkv', undefined, { since: 0 }), '', 'made in this chat');
// in a chat: held back once with the names, then the user decides
(async () => {
  const pc = require('../app/core/lib/computer').make({ dataDir: path.join(T, 'data') }).forChat('c', { said: 'Clean up my Downloads folder.' }), a = { command: 'cd ~/Downloads && rm movie.mkv' };
  const t = pc.unread('run_command', a, []); assert.match(t, /^Not run.*deletes their movie\.mkv\..*ask in your answer/); assert.ok(fs.existsSync(path.join(D, 'movie.mkv')));
  assert.strictEqual(pc.unread('run_command', a, []), ''); assert.ok(await pc.question('run_command', a), 'and then it is asked about');
  try { fs.rmSync(T, { recursive: true, maxRetries: 20, retryDelay: 100 }); } catch { /* still in use */ } console.log('not asked unit passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
