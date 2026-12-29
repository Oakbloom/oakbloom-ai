// 2.207: a model that takes more than five minutes to load from a slow disk. Node's fetch gives up after five; Oakbloom's own limit is ten.
'use strict';
const assert = require('assert');
process.env.OAK_STALL_FIRST_MS = '700';
const { makeClient } = require('../app/core/lib/llama');
const real = globalThis.fetch; let asked = 0, mode = '';
const late = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('Headers Timeout Error'), { code: 'UND_ERR_HEADERS_TIMEOUT' }) });
const hang = signal => new Promise((ok, no) => { const t = setTimeout(() => no(late()), 150); signal.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true }); });
globalThis.fetch = async (url, o = {}) => {
  if (!/chat\/completions/.test(String(url))) throw new Error('not here');
  asked++;
  if (mode === 'down') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  if (mode === 'never' || asked < 3) return hang(o.signal);
  return new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
};
const c = makeClient('http://127.0.0.1:1'), say = signal => c.streamChat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], onEvent() {}, signal });
(async () => {
  let r = await say(); assert.strictEqual(r.content, 'Hi'); assert.strictEqual(asked, 3, 'asked again until the model was there');
  asked = 0; mode = 'down'; await assert.rejects(say(), /fetch failed/); assert.strictEqual(asked, 1, 'an engine that is not there is not asked again');
  asked = 0; mode = 'never'; await assert.rejects(say(), e => e.stalled && /went silent/.test(e.message)); assert(asked > 1 && asked < 9, 'our own limit ends it: ' + asked);
  const ab = new AbortController(); asked = 0; setTimeout(() => ab.abort(), 200); const t = Date.now(); await assert.rejects(say(ab.signal)); assert(Date.now() - t < 500, 'Stop is heard at once');
  globalThis.fetch = real; console.log('T211 SLOW LOAD PASSED'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
