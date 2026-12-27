// 2.162: the Oakbloom folder moved to another place, on the same disk and on another (lib/home.js).  node test-setup/t162_relocate_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const H = require('../app/core/lib/home');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'oak162r-')), put = (f, t = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const tree = d => fs.readdirSync(d, { recursive: true }).map(String).sort();
let n = 0;
const pc = () => { const d = path.join(top, String(++n)), home = path.join(d, 'Dokument/Oakbloom'); put(path.join(home, 'Workspace/sub/å.txt'), 'mine'); put(path.join(home, 'Videos/film.mp4'), 'v'.repeat(3e6)); put(path.join(home, 'eget.txt'));
  fs.mkdirSync(path.join(home, 'Workspace/empty')); fs.symlinkSync('sub/å.txt', path.join(home, 'Workspace/link')); return { d, home, now: { home, workspace: path.join(home, 'Workspace'), parts: path.join(home, 'Parts') } }; };
(async () => {
  a.equal(H.targetOf('/x/y'), path.resolve('/x/y/Oakbloom')); a.equal(H.targetOf('/x/Oakbloom/'), path.resolve('/x/Oakbloom'));
  for (const other of [false, true]) {              // renamed; copied
    const p = pc(), before = tree(p.home), to = path.join(p.d, 'Disk/Oakbloom'), seen = [];
    const r = await H.relocate(p.now, to, { sameDisk: other ? false : null, onProgress: (x, t) => seen.push([x, t]) });
    a.deepEqual(tree(to), before); a.equal(fs.readFileSync(path.join(to, 'Workspace/link'), 'utf8'), 'mine');
    a.equal(fs.existsSync(p.home), true); if (other) { a.deepEqual(tree(p.home), before, 'the old ones stay until the end'); a.deepEqual(seen.at(-1), [3000005, 3000005]); }
    const f = path.join(p.d, 's.json'); fs.writeFileSync(f, JSON.stringify({ home: p.home, lightFolder: p.now.workspace, connectors: [{ args: [p.now.parts] }], old: path.join(p.home, 'Videos/film.mp4'), next: p.home + ' Workspace' }));
    H.settle(f, r, true); await r.finish(); a.equal(fs.existsSync(p.home), false);
    const s = JSON.parse(fs.readFileSync(f)); a.deepEqual([s.home, s.lightFolder, s.connectors[0].args[0], s.old, s.next, s.homeChosen], [to, path.join(to, 'Workspace'), path.join(to, 'Parts'), path.join(to, 'Videos/film.mp4'), p.home + ' Workspace', true]);
    const again = H.setUp({ settingsFile: f, documents: () => path.join(p.d, 'Dokument') }); a.equal(again.home, to); a.equal(again.moves.length, 3, 'told to the chats after a stop');
    // the disk is not connected: the standard folder for now, the choice stays
    H.told(f); fs.renameSync(to, to + '-away'); const gone = H.setUp({ settingsFile: f, documents: () => path.join(p.d, 'Dokument') });
    a.deepEqual([gone.home, gone.missing], [p.home, to]); a.equal(JSON.parse(fs.readFileSync(f)).home, to);
  }
  // refused, and nothing is touched
  const p = pc(), before = tree(p.d), no = async (to, re, o) => { await a.rejects(H.relocate(p.now, to, o), re); a.deepEqual(tree(p.d), before, String(re)); };
  await no(p.home, /already/); await no(path.join(p.home, 'Videos/Oakbloom'), /inside the one/); await no(path.join(p.d, 'Dokument'), /inside that one/);
  put(path.join(p.d, 'Full/Oakbloom/x')); before.push('Full', 'Full/Oakbloom', 'Full/Oakbloom/x'); before.sort(); await no(path.join(p.d, 'Full/Oakbloom'), /already an Oakbloom folder/);
  // the copying stops half-way, and a rename stops half-way: all is as before
  const fsp = require('node:fs/promises'), copy = fsp.copyFile, ren = fsp.rename; let k = 0;
  fsp.copyFile = (...x) => (++k === 2 ? Promise.reject(new Error('disk gone')) : copy(...x)); await no(path.join(p.d, 'New'), /disk gone/, { sameDisk: false }); fsp.copyFile = copy;
  k = 0; fsp.rename = (...x) => (++k === 3 ? Promise.reject(new Error('EBUSY')) : ren(...x)); await no(path.join(p.d, 'New'), /EBUSY/); fsp.rename = ren;
  // a real other disk, where there is one
  const shm = '/dev/shm'; if (fs.existsSync(shm) && fs.statSync(shm).dev !== fs.statSync(top).dev) { const to = fs.mkdtempSync(path.join(shm, 'oak-')), list = tree(p.home); const r = await H.relocate(p.now, to); await r.finish(); a.deepEqual(tree(to), list); a.ok(!fs.existsSync(p.home)); fs.rmSync(to, { recursive: true }); console.log('another disk too'); }
  fs.rmSync(top, { recursive: true, force: true }); console.log('t162 relocate unit passed');
})().catch(e => { console.error(e); process.exit(1); });
