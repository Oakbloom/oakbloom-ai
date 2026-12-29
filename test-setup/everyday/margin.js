// Speed and free card memory with one amount left free: node margin.js OUT.json LABEL
'use strict';
const fs = require('fs'), setup = require('../../app/core/lib/setup'), { othersOnCard } = require('../../app/core/lib/arcangel'), [out, label] = process.argv.slice(2), base = 'http://127.0.0.1:9940', MB = 1048576;
(async () => {
  const hw = await setup.hardware(), total = hw.gpu.vram; let low = Infinity;
  const look = () => { try { low = Math.min(low, total - othersOnCard(hw.gpu.slot, []).card); } catch { /* next time */ } };
  const chat = async (content, max) => {
    const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: setup.MODEL.id, stream: true, max_tokens: max, temperature: 0, reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false }, messages: [{ role: 'user', content }] }) });
    const t = await r.text(); let n = null; for (const m of t.matchAll(/^data: (\{.*)$/gm)) { const j = JSON.parse(m[1]); if (j.error) throw new Error(j.error.message); n = j.timings || n; } if (!r.ok || !n) throw new Error(`${r.status} ${t.slice(0, 200)}`); return n;
  };
  await chat('Reply with just the word: ready', 20); const timer = setInterval(look, 1000); look();
  const words = 'river stone window letter garden engine market winter copper ladder orange signal pocket mirror bridge candle'.split(' '), write = ['Write a 600 word story about a lighthouse keeper who finds a letter.', 'Write a Python class for a bank account with deposits, withdrawals, interest and a history, with comments and five unit tests.'];
  let s = 7; const long = tag => `${tag}\n` + Array.from({ length: 2300 }, (_, i) => { s = s * 48271 % 2147483647; return `Entry ${i}: the ${words[s % 16]} near the ${words[(s >> 5) % 16]} was ${words[(s >> 9) % 16]}.`; }).join('\n') + '\n\nHow many entries are there? Answer with the number.';
  const w = [], r = [];
  for (const q of write) w.push(await chat(q, 800));
  for (const tag of ['List one', 'List two']) r.push(await chat(long(tag), 30));   // another beginning: nothing is remembered from the first
  w.push(await chat(write[0] + ' It is winter.', 800)); clearInterval(timer); look();
  const o = { label, write: w.map(t => t.predicted_per_second), read: r.map(t => [t.prompt_n, t.prompt_per_second]), lowestFreeMB: Math.round(low / MB) };
  fs.writeFileSync(out, JSON.stringify(o)); console.log(JSON.stringify(o));
})().catch(e => { console.error(e.message); process.exit(1); });
