// test only (2.20.5): an Nvidia laptop on Vulkan; the CUDA step fails (winget: already installed)
Object.defineProperty(process, 'platform', { value: 'win32' });
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: '11th Gen Intel(R) Core(TM) i7-11800H @ 2.30GHz', gpu: { name: 'NVIDIA GeForce RTX 3060 Laptop GPU', vram: 6 * GiB, vendor: 'nvidia' }, gpus: [{ name: 'NVIDIA GeForce RTX 3060 Laptop GPU', vram: 6 * GiB, vendor: 'nvidia' }], freeDisk: 259e9, diskName: 'C' });
s.catalog = async () => []; s.hfSize = async () => null;
e.status = async () => ({ installed: true, verified: true, running: true, version: 'b12970', backend: 'Vulkan', signer: 'Hugging Face' });
e.cudaInstalled = () => false;
e.start = async () => ({ ok: true });
e.install = async (f, o) => {
  f('Getting Nvidia CUDA ready for the fast engine (about 3 GB)…');
  await new Promise(r => setTimeout(r, 800));
  const note = 'Windows still lists Nvidia CUDA as installed, but its files are missing (left over from an earlier removal). Remove the "NVIDIA CUDA" entries under Windows Settings → Apps → Installed apps, then click this button again';
  f(`Nvidia CUDA was not installed (${note}). Using the Vulkan engine instead; it works, but reads text more slowly.`);
  await new Promise(r => setTimeout(r, 800));
  f('Engine installed and verified (signed by Hugging Face).');
  return { cudaNote: note };
};
