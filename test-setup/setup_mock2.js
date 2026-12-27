// test only (2.4): pretend to be Windows with an Arc B580; the engine is the fake on 9931
Object.defineProperty(process, 'platform', { value: 'win32' });
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', gpu: { name: 'Intel(R) Arc(TM) B580 Graphics', vram: 12 * GiB, vendor: 'intel' }, gpus: [], freeDisk: 400e9, diskName: 'C' });
s.hfSize = async id => (/Qwen4/.test(id) ? 32.04e9 : null);
s.catalog = async () => [
  { id: 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', family: 'Gemma 4', name: 'Gemma 4 12B', params: '12B', vision: true, quant: 'Q4_0', bytes: 7219673216 },
  { id: 'ggml-org/gpt-oss-120b-GGUF:mxfp4', family: 'GPT-OSS', name: 'GPT-OSS 120B', params: '120B', vision: false, quant: 'mxfp4', bytes: 63387346464 },
];
const realRestart = e.restart;
e.restart = async f => { console.log('[mock] engine restart'); await fetch('http://127.0.0.1:9931/test/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return realRestart(f); };
