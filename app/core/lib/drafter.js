// Oakbloom Core - guess-ahead files (2.105). Qwen 4 carries its guessing layers (MTP) inside its own file (gguf.hasMtp).
// Other models have them as a small separate file: the model guesses its next words with it and checks them in one step,
// so the answer is the same and comes sooner. A model that has such a file names it in setup.js ("drafter"). Oakbloom
// downloads it once from its fixed address, checks its sha256, and gives the engine its path (model-draft): the engine
// would only look for it in the model's own download, where the uncensored versions do not have it.
'use strict';
const fs = require('fs'), path = require('path');
const { fetchFile } = require('./download');

function make({ dataDir, models = () => path.join(dataDir, 'drafters') }) {   // models: the folder they are in (2.163: it can change)
  const file = d => path.join(models(), d.name);
  const have = d => { try { return fs.statSync(file(d)).size === d.bytes; } catch { return false; } };
  async function get(d, signal, onProgress = () => {}) {
    if (have(d)) return false;
    try { await fetchFile(d, file(d), signal, done => onProgress(done, d.bytes)); }
    catch (e) { try { fs.mkdirSync(models(), { recursive: true }); fs.writeFileSync(file(d) + '.again', ''); } catch { /* not tried again */ } throw e; }
    fs.rmSync(file(d) + '.again', { force: true });
    return true;
  }
  const failed = d => !have(d) && fs.existsSync(file(d) + '.again');   // 2.127: a download that did not work: fetched at the next start
  const remove = d => { for (const f of [file(d), file(d) + '.part', file(d) + '.again']) fs.rmSync(f, { force: true }); };
  // What the model's settings section should hold to use it.
  const preset = d => ({ 'spec-type': 'draft-mtp', 'spec-draft-n-max': d.ahead, 'model-draft': file(d) });
  return { file, have, get, failed, remove, preset };
}

module.exports = { make };
