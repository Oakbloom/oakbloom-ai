// 2.163: the models in a folder of the user's choice (lib/modelhome.js): on the same disk, another one, one without links;
// files of other programs, a stop halfway, a folder that has models already, and the record of checked files.
//   node test-setup/t163_modelhome_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const H = require('../app/core/lib/modelhome'), pin = require('../app/core/lib/pin');
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'oak163-')), boxes = [box];
const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); };
const read = f => fs.readFileSync(f), has = f => fs.existsSync(f), big = crypto.randomBytes(9e6), big2 = crypto.randomBytes(3e6);
const OURS = 'maker/Own-GGUF:Q4', THEIRS = 'maker/Shared-GGUF:Q4';
let linksHere = true; try { fs.symlinkSync('x', path.join(box, 'l')); fs.rmSync(path.join(box, 'l')); } catch { linksHere = false; }   // Windows without developer mode
let n = 0;
function setUp() {
  const d = path.join(box, `pc ${++n}`), where = { root: path.join(d, 'root'), dataDir: path.join(d, 'data'), hub: path.join(d, 'hub') };
  const model = (repo, blob, bytes) => {
    const m = path.join(where.hub, repo), snap = path.join(m, 'snapshots/abc/m-Q4.gguf');
    if (linksHere) { put(path.join(m, 'blobs', blob), bytes); fs.mkdirSync(path.dirname(snap), { recursive: true }); fs.symlinkSync(path.join('..', '..', 'blobs', blob), snap); } else put(snap, bytes);
    put(path.join(m, 'refs/main'), 'abc');
  };
  model('models--maker--Own-GGUF', 'b1', big); model('models--maker--Shared-GGUF', 'b2', big2); model('models--else--Unknown', 'b3', Buffer.from('u'));
  put(path.join(where.root, 'pictures/models/p.gguf'), big2); put(path.join(where.root, 'pictures/state.json'), '{}');
  put(path.join(where.root, 'speech/models/s.gguf'), 's'); put(path.join(where.dataDir, 'listen/models/l.bin'), 'l'); put(path.join(where.dataDir, 'drafters/d.gguf'), 'd');
  return { d, where, std: H.places('', where) };
}
const who = { repos: [OURS, THEIRS], own: [OURS] };
async function move(from, to, base, opt = {}, plan = who) {
  fs.mkdirSync(to.chat, { recursive: true });
  const links = opt.links ?? await H.canLink(to.chat), steps = await H.plan(from, to, { ...plan, links });
  await H.copy(steps, H.emptied(to, base, steps), opt);
  return { steps, clear: () => H.clear(steps, H.emptied(from, opt.fromBase || '', steps)) };
}
const snap = (p, m) => path.join(p.chat, `models--maker--${m}-GGUF/snapshots/abc/m-Q4.gguf`);
function whole(p, w) {
  assert(read(snap(p, 'Own')).equals(big) && read(snap(p, 'Shared')).equals(big2), `${w}: the chat models`);
  assert(read(path.join(p.pictures, 'p.gguf')).equals(big2) && has(path.join(p.speech, 's.gguf')) && has(path.join(p.listening, 'l.bin')) && has(path.join(p.ahead, 'd.gguf')), `${w}: the others`);
  assert.strictEqual(String(read(path.join(p.chat, 'models--maker--Own-GGUF/refs/main'))), 'abc');
}
(async () => {
  try {
    // there and back: second names (same disk), real copies, and a disk without links
    for (const [w, opt] of [['same disk', {}], ['copies', { hardLinks: false }], ['a disk without links', { hardLinks: false, links: false }]]) {
      const { d, where, std } = setUp(), base = H.targetOf(path.join(d, 'Stor disk')), to = H.places(base, where), seen = [];
      const m = await move(std, to, base, { ...opt, onProgress: (a, b) => seen.push([a, b]) });
      whole(std, `${w}, before the old ones go`); whole(to, w);
      assert.strictEqual(await m.clear(), 0);
      whole(to, `${w}, after`);
      assert(!has(path.join(std.chat, 'models--maker--Own-GGUF')) && !has(std.pictures) && !has(std.ahead) && has(path.join(where.root, 'pictures/state.json')), `${w}: the old files are gone`);
      assert(read(snap(std, 'Shared')).equals(big2) && has(path.join(std.chat, 'models--else--Unknown')) && !has(path.join(to.chat, 'models--else--Unknown')), `${w}: other programs keep theirs`);
      if (opt.links === false) assert(fs.lstatSync(snap(to, 'Own')).isFile() && !has(path.join(to.chat, 'models--maker--Own-GGUF/blobs')), 'plain files, once');
      const last = seen.pop(); assert.strictEqual(last[0], last[1]); assert.strictEqual(last[1] > 0, opt.hardLinks === false, 'copied only where it must');
      put(path.join(to.chat, '.locks/x'), '');
      const back = await move(to, std, '', { ...opt, links: linksHere, fromBase: base }, {}); assert.strictEqual(await back.clear(), 0); whole(std, `${w}, back`); assert(!has(base), `${w}: nothing is left of the folder`);
    }
    console.log('ok: there and back, on the same disk, another one and one without links; other programs keep theirs');

    if (process.platform === 'linux' && fs.existsSync('/dev/shm')) {
      const other = fs.mkdtempSync('/dev/shm/oak163-'); boxes.push(other);
      const { where, std } = setUp(), base = H.targetOf(other), to = H.places(base, where), m = await move(std, to, base); await m.clear(); whole(to, 'a real other disk');
      assert.notStrictEqual(fs.statSync(to.chat).dev, fs.statSync(std.chat).dev); console.log('ok: a real other disk');
    }

    { // stopped halfway, and a disk that fails: as if nothing had happened
      const { d, where, std } = setUp(), base = H.targetOf(d), to = H.places(base, where), ctl = new AbortController();
      await assert.rejects(move(std, to, base, { hardLinks: false, signal: ctl.signal, onProgress: a => { if (a > 9e6) ctl.abort(); } }), e => e.stopped === true);
      assert(!has(base)); whole(std, 'stopped');
      const old = fs.promises.statfs; fs.promises.statfs = async () => ({ bavail: 1, bsize: 4096 });
      try { await assert.rejects(move(std, to, base, { hardLinks: false }), /not enough room/); } finally { fs.promises.statfs = old; }
      assert(!has(base)); whole(std, 'no room');
      // killed while copying: a half file is never taken for a model, and the next try goes on
      put(snap(to, 'Own') + H.TEMP, 'half'); const m = await move(std, to, base, { hardLinks: false }); whole(to, 'after a kill'); assert(!has(snap(to, 'Own') + H.TEMP)); await m.clear();
      // a file that is not in the new place is not deleted from the old one
      const q = setUp(), b2 = H.targetOf(q.d), t2 = H.places(b2, q.where), k = await move(q.std, t2, b2, { hardLinks: false }); fs.rmSync(path.join(t2.pictures, 'p.gguf')); assert.strictEqual(await k.clear(), 1); assert(read(path.join(q.std.pictures, 'p.gguf')).equals(big2));
      console.log('ok: stopped, no room, killed: the models are always whole in one place');
    }

    { // a folder with models from an earlier Oakbloom: used, not copied again, and what differs is renewed
      const { d, where, std } = setUp(), base = H.targetOf(d), to = H.places(base, where);
      put(path.join(to.pictures, 'p.gguf'), big2); put(path.join(to.speech, 's.gguf'), 'x'); put(path.join(to.chat, 'models--a--Old/snapshots/1/o.gguf'), 'o'); let total = 0;
      const m = await move(std, to, base, { hardLinks: false, onProgress: (a, b) => { total = b; } }); await m.clear(); whole(to, 'joined');
      assert(total < big.length + big2.length + 100 && String(read(path.join(to.speech, 's.gguf'))) === 's' && has(path.join(to.chat, 'models--a--Old/snapshots/1/o.gguf')));
      console.log('ok: a folder that has models already');
    }

    { // files checked by their SHA-256 are not read again
      const { d, where, std } = setUp(), base = H.targetOf(d), to = H.places(base, where), sha256 = crypto.createHash('sha256').update(big).digest('hex'); let hub = std.chat;
      const P = pin.make({ dataDir: where.dataDir, hfCache: () => hub, pins: { [OURS]: [{ part: 'model', bytes: big.length, sha256 }] } });
      assert((await P.verify(OURS)).ok);
      const m = await move(std, to, base, { hardLinks: false, links: false }); hub = to.chat; assert.strictEqual(P.state(OURS), 'unchecked');
      P.moved(m.steps.map(s => [s.also || s.src, s.dst])); assert.strictEqual(P.state(OURS), 'ok'); console.log('ok: checked files stay checked');
    }

    // where it may be
    assert.strictEqual(H.targetOf(path.join(box, H.NAME)), path.join(box, H.NAME));
    assert(H.refuse('/mnt/a#b/x') && H.refuse('D:\\Språk\\x', { win: true }) && !H.refuse('/mnt/språk/x', { win: false }) && !H.refuse('D:\\AI\\Oakbloom Models', { win: true }));
    assert.strictEqual(H.refuse(path.join(box, 'in', 'x'), { win: false, keepOut: [[path.join(box, 'in'), 'no']] }), 'no'); assert.strictEqual(H.refuse(path.join(box, 'inside'), { win: false, keepOut: [['', 'no'], [path.join(box, 'in'), 'no']] }), null);
    console.log('\nT163 MODEL HOME PASSED');
  } finally { for (const b of boxes) fs.rmSync(b, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
