// Questions with one right answer, asked with the model's own thinking: node questions.js OUT.jsonl [TIMES] [http://127.0.0.1:9940]
// The answers are worked out here, not written down, so a wrong key cannot blame the model.
'use strict';
const fs = require('fs'), [out, times = '3', base = 'http://127.0.0.1:9940'] = process.argv.slice(2), MODEL = process.env.OAK_MODEL || 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M';
const day = 864e5, days = (Date.UTC(2027, 10, 5) - Date.UTC(2026, 2, 17)) / day;
let nums = 0; for (let n = 10000; n < 100000; n++) if (n % 4 === 0 && new Set(String(n)).size === 5) nums++;
const sites = ['Malmo', 'Lund', 'Ystad', 'Kalmar'], kinds = ['bolts', 'paint', 'cable'];
const rows = Array.from({ length: 36 }, (_, i) => [`2026-0${1 + i % 6}-${String(1 + i * 5 % 27).padStart(2, '0')}`, sites[i * 7 % 4], kinds[(i * 5 + (i >> 2)) % 3], 100 + i * 137 % 890]);
const table = rows.filter(r => r[2] === 'cable' && r[1] !== 'Lund' && r[0] >= '2026-03').reduce((a, r) => a + r[3], 0);
const sentence = 'The seventeen engineers here seldom needed eleven new wheels before Wednesday evening';
const perms = a => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
// Five talks in slots 1 to 5
const talks = perms(['A', 'B', 'C', 'D', 'E']).filter(p => { const s = x => p.indexOf(x) + 1; return s('A') < s('C') && Math.abs(s('B') - s('D')) === 1 && s('E') !== 1 && s('E') !== 5 && s('C') === s('E') + 1 && s('D') > s('B') && s('A') !== 1; });
if (talks.length !== 1) throw new Error(`the puzzle has ${talks.length} answers: ${talks.map(t => t.join(''))}`);
const f = n => { let a = [1], i = 0; while (a.length < n) { a.push(a[i] + (a.length % 3)); if (a.length % 2) i++; } return a; };
const steinmetz = 5000 - 2 * Math.PI * 2.25 * 10 + 16 / 3 * 3.375;
let loan = 85000; for (let m = 0; m < 12; m++) loan = loan * 1.005 - 2500;
const Q = [
  ['days', 'How many days are there from 17 March 2026 to 5 November 2027 (the first day not counted, the last one counted)?', days],
  ['digits', 'How many five-digit numbers have five different digits and are divisible by 4?', nums],
  ['table', `Here is a list of deliveries (date, site, goods, amount):\n${rows.map(r => r.join(', ')).join('\n')}\n\nWhat is the total amount of cable delivered from 1 March 2026 on to all sites except Lund?`, table],
  ['letters', `How many times does the letter e (small or capital) occur in this sentence: "${sentence}"?`, sentence.match(/e/gi).length],
  ['talks', 'Five talks A, B, C, D and E fill the slots 1 to 5, one each. A is before C, but A is not first. D comes right after B. E is neither first nor last, and C comes right after E. Write the order as five letters without spaces.', talks[0].join('')],
  ['code', 'What does this Python program print?\n\na = [1]\ni = 0\nwhile len(a) < 12:\n    a.append(a[i] + len(a) % 3)\n    if len(a) % 2:\n        i += 1\nprint(sum(a))', f(12).reduce((a, b) => a + b, 0)],
  ['holes', 'A steel block is 10 x 10 x 50 mm. Two round holes of 3 mm diameter go right through its 10 mm sides, one along x and one along y; their axes cross at right angles in the middle of the block. What volume is left, in cubic millimetres, with one decimal?', steinmetz, 0.06],
  ['loan', 'A loan of 85,000 kr has 6 % yearly interest, charged as 0.5 % each month on what is left. After each month\'s interest I pay 2,500 kr. How much is left right after the 12th payment, rounded to whole kronor?', Math.round(loan), 1],
];
const right = (q, text) => { const m = [...text.matchAll(/ANSWER:\s*\**\s*([^\n*]+)/gi)].pop(); if (!m) return false; if (typeof q[2] === 'string') return m[1].replace(/[^A-Z]/g, '') === q[2]; const v = parseFloat(m[1].replace(/(\d)[ ,\u00a0\u202f](?=\d{3}(?!\d))/g, '$1').replace(/^[^\d-]+/, '')); return Math.abs(v - q[2]) <= (q[3] || 1e-9); };
module.exports = { Q, right };
if (require.main === module) (async () => {
  const chat = async (content, max) => {
    const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: MODEL, stream: true, max_tokens: max, messages: [{ role: 'user', content }] }) });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
    const o = { think: '', text: '', end: '', timings: null }, dec = new TextDecoder(); let buf = '';
    for await (const d of r.body) { buf += dec.decode(d, { stream: true }); for (let i; (i = buf.indexOf('\n')) >= 0;) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!/^data: *\{/.test(l)) continue; const j = JSON.parse(l.slice(5)); if (j.error) throw new Error(j.error.message); const w = (j.choices || [])[0]; if (w) { o.think += (w.delta || {}).reasoning_content || ''; o.text += (w.delta || {}).content || ''; o.end = w.finish_reason || o.end; } o.timings = j.timings || o.timings; } }
    return o;
  };
  await chat('Reply with just the word: ready', 200);     // loads the model, not counted
  const ask = process.env.SET ? require(`./${process.env.SET}.js`).pack(+process.env.PACK || 1) : Q;
  for (let n = 0; n < +times; n++) for (const q of ask) {
    const at = Date.now(), a = await chat(`${q[1]}\n\nEnd with a line "ANSWER: " and only the answer.`, 16000), secs = (Date.now() - at) / 1000, ok = right(q, a.text);
    const r = { id: q[0], ok, key: q[2], secs, tokens: a.timings ? a.timings.predicted_n : null, speed: a.timings ? a.timings.predicted_per_second : null, end: a.end, think: a.think, text: a.text };
    fs.appendFileSync(out, JSON.stringify(r) + '\n'); console.log(`${ok ? 'right' : 'WRONG'} ${q[0]} ${secs.toFixed(0)} s ${r.tokens} tokens ${a.end}`);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
