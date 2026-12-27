// test only (2.18): a new PC with an Arc B580 12 GB and 32 GB: no engine, no models yet
Object.defineProperty(process, 'platform', { value: 'win32' });
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', gpu: { name: 'Intel(R) Arc(TM) B580 Graphics', vram: 12 * GiB, vendor: 'intel' }, gpus: [], freeDisk: 400e9, diskName: 'C' });
s.hfSize = async () => null;
s.catalog = async () => [];
let installed = false;
e.status = async () => ({ installed, verified: installed, running: installed, backend: installed ? 'Vulkan' : null });
const realStart = e.start;
e.start = async f => installed ? realStart(f) : { ok: false, error: 'not installed' };
e.install = async (f) => { f('Downloading the engine…'); await new Promise(r => setTimeout(r, 1500)); installed = true; f('Engine installed and verified (signed by Hugging Face).'); return {}; };
