// test only (2.7.10): clean Nvidia PC, engine not installed, CUDA install with progress
Object.defineProperty(process, 'platform', { value: 'win32' });
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: '13th Gen Intel(R) Core(TM) i9-13900HX', gpu: { name: 'NVIDIA GeForce RTX 4070 Laptop GPU', vram: 8 * GiB, vendor: 'nvidia' }, gpus: [{ name: 'NVIDIA GeForce RTX 4070 Laptop GPU', vram: 8 * GiB, vendor: 'nvidia' }], freeDisk: 109e9, diskName: 'C' });
s.catalog = async () => [];
e.status = async () => ({ installed: false, verified: false, running: false });
e.start = async () => ({ ok: false, error: 'not installed' });
e.install = async (f, o) => {
  f('Getting Nvidia CUDA ready for the fast engine (about 3 GB)…');
  await new Promise(r => setTimeout(r, 1500));
  f('Downloading Nvidia CUDA (about 3 GB)…');
  for (let i = 1; i <= 8; i++) { await new Promise(r => setTimeout(r, 700)); o.onProgress(i * 0.38 * GiB, 3.05 * GiB); }
  f('Installing Nvidia CUDA. Windows asks for permission: click Yes (if you see no prompt, look for a flashing shield on the taskbar). This takes a few minutes…');
  await new Promise(r => setTimeout(r, 60000));
  return {};
};
