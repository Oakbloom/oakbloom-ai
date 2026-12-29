// Oakbloom Core - the model folder's own bookkeeping (2.204). The engine keeps every version of a model's files in
// models--<maker>--<name>/snapshots/<version>, and refs/main names the version it uses.
//
// Until 2.204 the engine asked Hugging Face at every model load whether there was a new version, and fetched it at once: the
// first question after that downloaded 33 GB with nothing said (seen 2026-12-29, engines b12970 and b13499). On Linux only files
// that changed are fetched (versions share them through links). On Windows a version holds the files themselves, so there a mere
// edit of the model's text page was enough: Unsloth's Qwen 4 IQ4_XS had not changed since 7 December. Now models.ini says offline = 1 for all models (engine.start), so loading only uses
// what is there; a download the user asks for in Setup still works with it. As --offline or LLAMA_ARG_OFFLINE it would not.
//
// refs/main moves to the new version BEFORE its files are there. A download that was stopped half way therefore hides the
// whole version beside it ("model not found"). usable() names the whole one again.
'use strict';
const fs = require('node:fs'), path = require('node:path');

const PART = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i;
const helper = f => /mmproj/i.test(f);

// The whole models of one version: each file name once, a split one only when every part is there (existsSync follows links).
function whole(dir) {
  let list; try { list = fs.readdirSync(dir, { recursive: true }).map(String); } catch { return { models: [], helpers: 0 }; }
  const here = new Set(list.filter(f => /\.gguf$/i.test(f) && fs.existsSync(path.join(dir, f))));
  const models = [];
  for (const f of here) {
    if (helper(f) || require('./setup').isSidecar(path.basename(f))) continue;
    const m = PART.exec(f);
    if (!m) { models.push(f); continue; }
    if (+m[2] !== 1) continue;
    let all = true;
    for (let i = 2; i <= +m[3]; i++) if (!here.has(f.replace(PART, `$1-${String(i).padStart(5, '0')}-of-$3.gguf`))) all = false;
    if (all) models.push(f);
  }
  return { models, helpers: [...here].filter(helper).length };
}

const read = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };

// The version refs/main names, when its folder is there (null: not known).
function current(repoDir) {
  const v = read(path.join(repoDir, 'refs', 'main'));
  return /^[\w.\-]+$/.test(v) && fs.existsSync(path.join(repoDir, 'snapshots', v)) ? path.join(repoDir, 'snapshots', v) : null;
}

// Every model in the folder whose named version lacks a whole model, while another has one: that one is named again. A version
// that has the model but not its picture file, which the older one has, counts as half fetched too. No file is removed.
function usable(hub, log = () => {}) {
  const mended = [];
  let repos; try { repos = fs.readdirSync(hub).filter(d => d.startsWith('models--')); } catch { return mended; }
  for (const repo of repos) try {
    const dir = path.join(hub, repo), ref = path.join(dir, 'refs', 'main'), now = read(ref);
    if (!now) continue;
    const had = whole(path.join(dir, 'snapshots', now));
    const others = fs.readdirSync(path.join(dir, 'snapshots')).filter(v => v !== now)
      .map(v => ({ v, at: fs.statSync(path.join(dir, 'snapshots', v)).mtimeMs, ...whole(path.join(dir, 'snapshots', v)) })).filter(o => o.models.length)
      .sort((a, b) => b.at - a.at);
    const better = !had.models.length ? others.find(o => o.helpers) || others[0] : had.helpers ? null : others.find(o => o.helpers && o.models.some(m => had.models.includes(m)));
    if (!better) continue;
    require('./safefile').write(ref, better.v);
    log(`[engine] ${repo.slice(8).replace('--', '/')}: version ${now.slice(0, 8)} is not whole, using ${better.v.slice(0, 8)}`);
    mended.push({ repo, from: now, to: better.v });
  } catch (e) { log(`[engine] ${repo}: ${e.message}`); }
  return mended;
}

module.exports = { whole, current, usable };
