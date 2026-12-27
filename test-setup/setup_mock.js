// test only: pretend to be Windows with an Arc B580 and a running Llama app
Object.defineProperty(process, 'platform', { value: 'win32' });
const s = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/setup.js');
const GiB = 1024 ** 3;
s.hardware = async () => ({ ram: 32 * GiB, cpu: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz', gpu: { name: 'Intel(R) Arc(TM) B580 Graphics', vram: 12 * GiB, vendor: 'intel' }, gpus: [], freeDisk: 400e9, diskName: 'C' });
s.llamaApp = async () => ({ installed: true, version: '0.16.0.0', publisher: 'CN=7A8EFDE7-961A-450B-8621-B1FB9E42071B', family: 'HuggingFaceInc.LlamaApp_abc', kind: 'Store', source: 'Microsoft Store' });
s.hfSize = async id => (/Qwen4/.test(id) ? 19.7e9 : null);
s.catalog = async () => [
  { id: 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', family: 'Gemma 4', name: 'Gemma 4 12B', params: '12B', vision: true, quant: 'Q4_0', bytes: 7219673216 },
  { id: 'ggml-org/Qwen3.6-35B-A3B-GGUF:Q4_K_M', family: 'Qwen 3.6', name: 'Qwen 3.6 35B-A3B', params: '35B-A3B', vision: true, quant: 'Q4_K_M', bytes: 20419565568 },
  { id: 'ggml-org/gpt-oss-120b-GGUF:mxfp4', family: 'GPT-OSS', name: 'GPT-OSS 120B', params: '120B', vision: false, quant: 'mxfp4', bytes: 63387346464 },
];
s.stopLlama = async () => { console.log('[mock] stopLlama'); await fetch('http://127.0.0.1:9931/test/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); };
