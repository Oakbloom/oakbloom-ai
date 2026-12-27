// test only (2.30.1): models whose files are gone. Use with HOME pointing at a fake home whose
// .cache/huggingface/hub holds some of the fake engine's models, and OAK_CHECK_FILES=1.
// "Download" writes the file into that fake cache, as the real engine would.
Object.defineProperty(process, 'platform', { value: 'win32' });
const fs = require('fs'), path = require('path');
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', gpu: { name: 'Intel(R) Arc(TM) B580 Graphics', vram: 12 * GiB, vendor: 'intel' }, gpus: [], freeDisk: 400e9, diskName: 'C' });
s.hfSize = async () => null;
s.catalog = async () => [];
e.status = async () => ({ installed: true, verified: true, version: 'b12970', running: true, port: 9932, llamaApp: false, backend: 'Vulkan' });
s.downloadModel = async (base, id, signal, onProgress) => {
  const [org, rest] = id.split('/'); const [repo, quant] = rest.split(':');
  const dir = path.join(e.HF_CACHE, `models--${org}--${repo}`, 'snapshots', 'abc123');
  for (let i = 1; i <= 4; i++) { onProgress({ done: i * 0.25 * GiB, total: GiB }); await new Promise(r => setTimeout(r, 600)); }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${repo.replace(/-GGUF$/, '')}-${quant}.gguf`), 'gguf');
  console.log('[mock] downloaded', id);
};
