// 2.162: what the model makes is saved in the user's Oakbloom folder (lib/made.js).  node test-setup/t162_made_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { makeMade, nameFor } = require('../app/core/lib/made');
a.equal(nameFor('A red boat, at sunrise', 'Video'), 'A red boat');
a.equal(nameFor('  ..../../etc/passwd', 'Picture'), 'etc passwd', 'never a way out of the folder');
a.equal(nameFor('Räksmörgås på "Örnsköldsvik"\nmer', 'Picture'), 'Räksmörgås på Örnsköldsvik');
a.equal(nameFor('', 'Speech'), 'Speech'); a.equal(nameFor('...', 'Speech'), 'Speech'); a.equal(nameFor('con', 'Picture'), 'con Picture');
const long = nameFor('word '.repeat(40), 'Video'); a.ok(long.length <= 60 && /word$/.test(long), long);
a.equal(nameFor('x'.repeat(200), 'Video').length, 60);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak162-')), own = path.join(dir, 'own'); fs.mkdirSync(own);
  const images = require('../app/core/lib/images').makeImages(own), file = path.join(own, 'made.json');
  const open = () => makeMade({ file, source: images.source, folder: async k => path.join(dir, k) });
  let m = open();
  const png = t => { const id = crypto.randomUUID() + '.png'; fs.writeFileSync(path.join(own, 'images', id), t); return id; };
  const p1 = png('1'), p2 = png('2');
  const [f1, f2] = await Promise.all([m.keep(p1, 'An oak'), m.keep(p2, 'An oak')]);
  a.equal(f1, path.join(dir, 'Pictures/An oak.png')); a.equal(f2, path.join(dir, 'Pictures/An oak (2).png')); a.equal(fs.readFileSync(f2, 'utf8'), '2');

  // a video: its name is known at once, the file comes when a window has made the MP4
  const avi = path.join(dir, 'x.avi'); fs.writeFileSync(avi, 'avi'); const clip = images.saveClip(avi).id, fv = await m.keep(clip, 'A boat');
  a.equal(fv, path.join(dir, 'Videos/A boat.mp4')); a.ok(!fs.existsSync(fv));
  const other = path.join(dir, 'y.avi'); fs.writeFileSync(other, 'avi'); a.equal(path.basename(await m.keep(images.saveClip(other).id, 'A boat')), 'A boat (2).mp4', 'a name that is waited for is taken');
  images.putClip(clip, Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp'), Buffer.alloc(200)])); await m.ready(clip); a.ok(fs.existsSync(fv));
  a.equal(await m.find(clip), fv);

  // after a restart; a file moved away is saved anew, one that was changed is left alone
  m = open(); fs.writeFileSync(f1, 'changed'); a.equal(await m.find(p1), f1); a.equal(fs.readFileSync(f1, 'utf8'), 'changed');
  fs.rmSync(f2); a.equal(await m.find(p2), f2); a.ok(fs.existsSync(f2));
  // made before 2.162: saved when asked for; gone altogether: null
  a.equal(await m.find(png('3'), 'Old one'), path.join(dir, 'Pictures/Old one.png')); a.equal(await m.find(crypto.randomUUID() + '.png', 'x'), null);
  // a chat is deleted: forgotten here, but the user's files stay
  m.tidy(new Set([p2.split('.')[0]]), -1); a.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), [p2]); a.ok(fs.existsSync(f1));
  // a folder that cannot be written: the failure is told, and the next one still works
  fs.writeFileSync(path.join(dir, 'Sound'), ''); const wav = images.saveSound(Buffer.from('w')).id; await a.rejects(m.keep(wav, 'Hi')); fs.rmSync(path.join(dir, 'Sound')); a.ok(fs.existsSync(await m.find(wav, 'Hi')));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('t162 made unit passed');
})().catch(e => { console.error(e); process.exit(1); });
