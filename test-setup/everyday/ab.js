// The two sizes side by side: node ab.js OUT (what ab.sh wrote). The jobs' files still have to be read by a person.
'use strict';
const fs = require('fs'), path = require('path'), out = process.argv[2], lines = f => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const sum = a => a.reduce((x, y) => x + y, 0), S = {};
// Rounds go in pairs (1 and 2, 3 and 4 ...). PAIRS=1: only pairs that were finished count, so both sizes had the same questions.
const dirs = fs.readdirSync(out).filter(d => /^\d+-(old|new)$/.test(d)).sort((a, b) => parseInt(a) - parseInt(b)), ended = n => dirs.some(d => parseInt(d) === n && fs.existsSync(path.join(out, d, 'done')));
for (const d of dirs) {
  const no = parseInt(d), mate = no % 2 ? no + 1 : no - 1; if (process.env.PAIRS && !(ended(no) && ended(mate))) { console.log(`(${d} is not counted: its pair was not finished)\n`); continue; }
  const s = S[d.split('-')[1]] ||= { q: [], jobs: [], calls: [], slots: [], llama: 0 }, p = path.join(out, d);
  s.q.push(...lines(path.join(p, 'questions.jsonl')));
  let skip = 0; try { skip = +fs.readFileSync(path.join(p, 'before-jobs'), 'utf8'); } catch { /* stopped before the jobs */ }
  s.calls.push(...lines(path.join(p, 'calls.jsonl')).slice(skip));
  try { for (const j of fs.readdirSync(path.join(p, 'jobs'))) { const f = path.join(p, 'jobs', j, 'result.json'); if (fs.existsSync(f)) s.jobs.push(JSON.parse(fs.readFileSync(f))); } } catch { /* no jobs */ }
  try { s.llama += JSON.parse(fs.readFileSync(path.join(p, 'who.json'))).llama; } catch { /* none */ }
  try { s.slots.push(...[...fs.readFileSync(path.join(p, 'arcangel.log'), 'utf8').matchAll(/hot-expert cache (\d+) of/g)].map(m => +m[1])); } catch { /* none */ }
}
const of = (s, t) => { const c = s.calls.filter(c => c.timings), w = sum(c.map(c => c.timings.predicted_n)), think = sum(c.map(c => c.timings.predicted_n * c.think / Math.max(1, c.think + c.text + c.tool))); return t === 'w' ? w : think; };
const row = (name, f) => console.log(`| ${name} | ${['old', 'new'].map(k => (S[k] ? f(S[k]) : '-')).join(' | ')} |`);
console.log('| | Q4_K_M (in use) | Q4_K_XL (new) |\n|---|---|---|');
row('Questions right', s => `${s.q.filter(q => q.ok).length} of ${s.q.length}`);
row('Tokens per question (thinking and answer)', s => Math.round(sum(s.q.map(q => q.tokens || 0)) / s.q.length));
row('Seconds per question', s => (sum(s.q.map(q => q.secs)) / s.q.length).toFixed(1));
row('Jobs that pass their checks', s => `${s.jobs.filter(j => j.ok).length} of ${s.jobs.length}`);
row('Minutes for all jobs', s => (sum(s.jobs.map(j => j.secs)) / 60).toFixed(1));
row('Tokens written in the jobs', s => Math.round(of(s, 'w')));
row('of which thinking, about', s => Math.round(of(s, 't')));
row('Written per second', s => { const c = [...s.q.map(q => [q.tokens, q.tokens / q.speed]), ...s.calls.filter(c => c.timings).map(c => [c.timings.predicted_n, c.timings.predicted_ms / 1000])].filter(x => x[0] && x[1]); return (sum(c.map(x => x[0])) / sum(c.map(x => x[1]))).toFixed(1); });
row('Experts kept on the card', s => s.slots.join(', ') || '-');
row('Answers by llama.cpp instead (must be 0)', s => s.llama);
console.log('\nPer question (right / asked, tokens on average):');
for (const id of [...new Set(Object.values(S).flatMap(s => s.q.map(q => q.id)))]) row(id, s => { const q = s.q.filter(q => q.id === id); return `${q.filter(q => q.ok).length}/${q.length}, ${Math.round(sum(q.map(q => q.tokens || 0)) / q.length)}`; });
// The bar set before the round: more right answers than chance gives. Each question counts by how often it was right with each size; signs are swapped at random.
const ids = [...new Set((S.old || { q: [] }).q.map(q => q.id))], share = (k, id) => sum(S[k].q.filter(q => q.id === id).map(q => +q.ok));
if (S.new && ids.length > 10) { const d = ids.map(id => share("new", id) - share("old", id)), real = sum(d); let as = 0; for (let i = 0; i < 20000; i++) if (Math.abs(sum(d.map(x => (Math.random() < 0.5 ? x : -x)))) >= Math.abs(real)) as++; console.log(`\nNew minus old: ${real} right answers. A difference this big or bigger by chance alone: ${(as / 200).toFixed(0)} %`); }
