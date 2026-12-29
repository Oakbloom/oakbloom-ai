// 2.71: pinned files. The uncensored model comes from a third party (OS-Software), so Oakbloom only uses the exact
// files that were checked by hand on 2026-12-18 (same 70 settings and chat template as Unsloth's own Qwen 4 file,
// only 44 dense weight tables in layers 18-39 changed). Every .gguf in that model's download must have one of these
// sizes and sha256 sums; anything else (a re-upload, a changed or swapped file) is not used.
// Unsloth's own model is not pinned: Unsloth re-uploads fixed files, and a pin would then block Oakbloom's only model.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const PINS = {
  'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:Q4_K_XL': [
    { part: 'model, part 1', bytes: 24719106144, sha256: '527d0266c8b935641a1b0980345493968fd27f6e965b02260b4616108912f702' },
    { part: 'model, part 2', bytes: 11520258240, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' },
    { part: 'picture file', bytes: 902822144, sha256: 'db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e' },
  ],
  // 2.100: the smaller size (UD-IQ4_XS) of the same Heretic v3, sums from the model page's file list (2026-12-21).
  // Part 2 is the same file as Unsloth's own shared part; the picture file is the same as above.
  'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:IQ4_XS': [
    { part: 'model, part 1', bytes: 20516282464, sha256: '40c7bdd2fd62becb73f69e1a2b921892047deff976376091ceba6419f8064e01' },
    { part: 'model, part 2', bytes: 11520258240, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' },
    { part: 'picture file', bytes: 902822144, sha256: 'db3ccef727493272bd338ca87a3e186caaf5fe442118de1c561f7e07ac15a70e' },
  ],
  // 2.105: Gemma 4 12B's uncensored version (OS-Software Heretic v3 of Google's QAT weights, revision 7e1f9bc1), checked by
  // hand on 2026-12-21 (see setup.js GEMMA); sums from the model page's file list. The engine takes one of the picture files.
  'OS-Software/gemma-4-12B-it-qat-q4_0-uncensored-heretic-v3-GGUF:Q4_0': [
    { part: 'model', bytes: 6716356480, sha256: '5f2b07f447116d103eaa9b9a2b2843f6c0c3f35da487f5b8dc40313aa3697778' },
    { part: 'picture file', bytes: 175115360, sha256: 'ee4f362e26b79cc1ed536a889b04ff202c31aabff184fdc94bbdf5eca46d825b' },
    { part: 'picture file (Q8_0)', bytes: 158987360, sha256: '20b1dbcd254cf74c3e561ad69e304d0e34118322d6f7ad2c67ea9cf3d634fe0e' },
  ],
  // 2.107: Gemma 4 E4B's uncensored version (coder3101's Heretic of the QAT weights, converted by SC117, revision a1c4106d),
  // checked by hand on 2026-12-22 (see setup.js GEMMA_SMALL); both files were read in full for these sums.
  'SC117/gemma-4-E4B-it-heretic-QAT-GGUF:Q4_K_XL': [
    { part: 'model', bytes: 4255261568, sha256: '063b60c663f52221172f1b7c1a3d929c423134bef16b3f61fae3c64bc7ff0c30' },
    { part: 'picture file', bytes: 991552320, sha256: '7c9bafa27f82d658eda805c1d82ef62bb0368e1ff75f64f77de58ad318beaaf9' },
  ],
  // 2.117: Muse Glimmer 1.5's uncensored version (nokeep's Unbound, revision 219744f1), checked by hand on 2026-12-23 (see
  // setup.js GLIMMER); sums from the model page's file list. The picture file and the guess-ahead file are Meta's own files.
  'nokeepai/Muse-Glimmer-1.5-30B-Unbound-GGUF:Q4_K': [
    { part: 'model', bytes: 15686273440, sha256: '84a4226172ec421ce4cfe0ae982df59ca85b0378e6aef58868a2a19adda8e04d' },
    { part: 'picture file', bytes: 1664293760, sha256: '7b7ccaf0d05732d42c6c41add16616086cffdf426c7c55b9460db82429da2827' },
    { part: 'guess-ahead file', bytes: 1883980192, sha256: 'f60ab6dee1087d830cea161e8b9aa0190fe4e1dd857a78caa892aa2664f461d2' },
  ],
};

function make({ dataDir, hfCache, pins = PINS, log = () => {} }) {
  const FILE = path.join(dataDir, 'pins.json');   // files already checked: "path|size|mtime" -> sha256
  const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
  const save = o => { try { require('./safefile').write(FILE, JSON.stringify(o, null, 1)); } catch (e) { log(`[pin] ${e.message}`); } };
  const keyOf = f => { const st = fs.statSync(f); return { key: `${f}|${st.size}|${Math.round(st.mtimeMs)}`, size: st.size }; };

  // The .gguf files of a model id in the Hugging Face cache (the quant's own files plus the picture file).
  function files(id) {
    const m = /^([\w.\-]+)\/([\w.\-]+)(?::([\w.\-]+))?$/.exec(id);
    if (!m) return [];
    const repo = path.join(typeof hfCache === 'function' ? hfCache() : hfCache, `models--${m[1]}--${m[2]}`), dir = require('./hubcache').current(repo) || path.join(repo, 'snapshots');   // 2.204: the version in use, not older ones beside it
    const q = m[3] ? new RegExp(`(^|[-_./])${m[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_])`, 'i') : null;
    let list; try { list = fs.readdirSync(dir, { recursive: true }).map(String); } catch { return []; }
    return list.filter(f => /\.gguf$/i.test(f) && (/mmproj/i.test(f) || !q || q.test(f)))
      .map(f => path.join(dir, f)).filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  }

  const sha256 = (f, onBytes) => new Promise((ok, bad) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(f, { highWaterMark: 4 << 20 })
      .on('data', b => { h.update(b); onBytes && onBytes(b.length); }).on('error', bad).on('end', () => ok(h.digest('hex')));
  });

  const pinned = id => !!pins[id];
  const allowed = (id, size, sum) => (pins[id] || []).some(p => p.bytes === size && (sum === undefined || p.sha256 === sum));

  // Without reading the files: 'ok' (all checked earlier and right), 'bad' (a file is known wrong), 'unchecked'
  // (not checked yet), 'none' (no files). A model without a pin is always 'ok'.
  function state(id) {
    if (!pinned(id)) return 'ok';
    const fl = files(id);
    if (!fl.length) return 'none';
    const seen = load();
    let all = true;
    for (const f of fl) {
      let k; try { k = keyOf(f); } catch { return 'unchecked'; }
      if (!allowed(id, k.size)) return 'bad';
      const s = seen[k.key];
      if (s === undefined) all = false;
      else if (!allowed(id, k.size, s)) return 'bad';
    }
    return all ? 'ok' : 'unchecked';
  }

  // Reads every file not checked yet (about 1-3 minutes for 36 GB, once). Returns { ok, bad: [names], checked }.
  async function verify(id, onProgress) {
    if (!pinned(id)) return { ok: true, bad: [], checked: 0 };
    const fl = files(id), seen = load(), bad = [];
    if (!fl.length) return { ok: false, bad: ['(no files)'], checked: 0 };
    const todo = [];
    for (const f of fl) {
      const k = keyOf(f);
      if (!allowed(id, k.size)) { bad.push(path.basename(f)); continue; }
      if (seen[k.key] === undefined) todo.push({ f, ...k });
      else if (!allowed(id, k.size, seen[k.key])) bad.push(path.basename(f));
    }
    const total = todo.reduce((a, t) => a + t.size, 0);
    let done = 0;
    for (const t of todo) {
      const sum = await sha256(t.f, n => { done += n; onProgress && onProgress(done, total); });
      seen[t.key] = sum;
      save(seen);
      if (!allowed(id, t.size, sum)) bad.push(path.basename(t.f));
    }
    if (bad.length) log(`[pin] ${id}: not the checked file: ${bad.join(', ')}`);
    return { ok: !bad.length, bad, checked: todo.length };
  }

  // 2.163: the files are in another folder now ([old path, new path]): what was checked stays checked.
  function moved(pairs) {
    const seen = load(), to = new Map(pairs); let n = 0;
    for (const [k, sum] of Object.entries(seen)) {
      const m = /^(.*)\|(\d+)\|\d+$/.exec(k), f = m && to.get(m[1]);
      if (f) try { const now = keyOf(f); if (now.size === +m[2]) { delete seen[k]; seen[now.key] = sum; n++; } } catch { /* not there: checked again later */ }
    }
    if (n) save(seen);
  }

  return { pinned, files, state, verify, moved };
}

module.exports = { PINS, make };
