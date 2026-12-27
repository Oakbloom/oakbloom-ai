// test only (2.30.1): Windows PC whose engine is not installed yet, but whose data (chats) was kept. Use with
// OAK_ENGINE_URL pointing at a port where nothing listens, so the engine looks down.
Object.defineProperty(process, 'platform', { value: 'win32' });
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', gpu: { name: 'Intel(R) Arc(TM) B580 Graphics', vram: 12 * GiB, vendor: 'intel' }, gpus: [], freeDisk: 400e9, diskName: 'C' });
s.hfSize = async () => null;
s.catalog = async () => [];
e.status = async () => ({ installed: false, verified: false, running: false, backend: null });
e.start = async () => ({ ok: false, notInstalled: true, error: 'The engine is not installed yet. Open "Setup" to install it.' });
