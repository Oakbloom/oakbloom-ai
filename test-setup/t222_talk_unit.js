// 2.210: talk mode speaks while the answer is written, and its instruction stands on the spoken message.  node test-setup/t222_talk_unit.js
'use strict';
const assert = require('node:assert'), path = require('node:path');
const { speakableText, settled, nextAloud } = require('../app/core/ui/aloud.js');
const agent = require('../app/core/lib/agent');

// Written letter by letter, everything is said once, in order, and nothing that is not finished.
const say = (md, step = 1, idle = true) => { const out = []; let said = '', c = 0;
  for (let i = 0; i <= md.length + step; i += step) for (;;) { const done = i >= md.length, n = nextAloud(md.slice(0, i), done, said, c, idle); if (!n) break; out.push(n.piece); said = n.said; c++; }
  return out; };
const answers = ['Hej! Midsommarafton är den 25 juni 2027. Det är en fredag. Vill du ha en påminnelse?',
  'It costs 3.50 kr, i.e. almost nothing.\n\n- **First.** Do this? Yes\n- Then that\n1. One. Two\n2. Three\n\n## A heading\nThe [Dr. X](https://a.b/c. d) said "no." Then he left…  And  more',
  'Look:\n\n| a. b | c. d |\n|---|---|\n| 1. x | 2 |\n\nThat was the table.\n```js\nconst a = 1. ;\n```\nAnd `x. y` ends here', 'No end', '', 'A. B. C. ' + 'word '.repeat(80) + 'end.'];
const flat = t => t.replace(/\s+/g, ' ').trim();
for (const md of answers) for (const step of [1, 3, 17]) for (const idle of [true, false]) assert.equal(flat(say(md, step, idle).join(' ')), flat(speakableText(md)), `${step} ${JSON.stringify(md.slice(0, 40))}`);
assert.equal(nextAloud('Hej! Det blir en fin dag i morgon. Och', false, '', 0, true).piece, 'Hej! Det blir en fin dag i morgon.', 'the first sentence at once'); assert.equal(nextAloud('Hej! Det', false, '', 0, true), null, 'not one word and then silence');
assert.equal(nextAloud('Hej', false, '', 0, true), null); assert.equal(nextAloud('Hej', true, '', 0, true).piece, 'Hej');
assert.equal(nextAloud('Hej! Ja. ', false, 'Hej!', 1, false), null, 'a short piece waits while another plays');
assert.equal(settled('One. Two [a. b'), 'One.'); assert.equal(settled('One.\nTwo 1. 5'), 'One.\n');
// The answer is taken back and written again: the same start is not said twice, a new one is.
assert.equal(nextAloud('', false, 'One. Two.', 2, true), null); assert.equal(nextAloud('One. ', false, 'One. Two.', 2, true), null);
assert.equal(nextAloud('One. Three. ', false, 'One. Two.', 2, true).piece, 'Three.'); assert.equal(nextAloud('Other words. ', false, 'One. Two.', 2, true).piece, 'Other words.');

// A voice that takes about as long to make as to say (a laptop), three pieces ahead as speakLive does it: how long it is silent in between.
const silence = (text, over, per) => { let t = 0, said = '', count = 0, q = [], end = 0, playing = false, mk = null, quiet = 0, begun = false, pace = per;
  for (; t < 200; t += 0.05) {
    const md = text.slice(0, Math.floor(t * 50)), done = md.length >= text.length; if (playing && t >= end) playing = false; if (mk && t >= mk.at) { q.push(mk.sec); mk = null; }
    if (!playing && q.length) { end = t + q.shift(); playing = begun = true; }
    const hand = q.reduce((a, b) => a + b, 0) + (playing ? end - t : 0), n = !mk && q.length < 3 ? nextAloud(md, done, said, count, hand < 3, count ? hand / pace : 0) : null;
    if (n) { said = n.said; count++; const took = over + per * n.piece.length; pace = took / n.piece.length; mk = { at: t + took, sec: 0.3 + 0.067 * n.piece.length }; }
    if (begun && !playing) { if (done && !mk && !q.length) return quiet; quiet += 0.05; }
  } return Infinity; };
for (const text of ['Hej! En värmepump flyttar värme från luften ute till luften inne, ungefär som ett kylskåp baklänges. Den drar mindre el än ett element, ofta bara en tredjedel. När det är riktigt kallt ute blir den lite sämre, men de flesta fungerar bra ner till femton minusgrader. Vill du veta vad en kostar?',
  'The bridge opened in 1937 and was then the longest suspension bridge in the world. It took four years to build. Its orange colour was chosen so that ships could see it in the fog. Around a hundred thousand cars cross it every day. You can also walk or cycle over it, and on a clear day the view of the city is wonderful.'])
  assert(silence(text, 0.8, 0.055) < 1, `silent for ${silence(text, 0.8, 0.055).toFixed(1)} s`);

// The instruction: on the message, in full once, the same for good; the system prompt is the same with and without talk mode.
const at = '2026-12-30 08:00:00', row = (id, role, content, data) => ({ id, role, content, data: data || {}, at });
const rows = [row(1, 'user', 'Hi there'), row(2, 'assistant', 'Hello.'), row(3, 'user', 'What is a heat pump?', { talk: true }), row(4, 'assistant', 'A pump.'), row(5, 'user', 'And how loud?', { talk: true })];
const m = agent.toModelMessages(rows, null, { stamp: true }).map(x => x.content);
assert(!/out loud/.test(m[0]) && /I said this out loud/.test(m[2]) && /\[said out loud/.test(m[4]) && !/I said this/.test(m[4]) && /\[sent /.test(m[2]));
assert.deepEqual(agent.toModelMessages(rows.slice(0, 3), null, { stamp: true }).map(x => x.content), m.slice(0, 3), 'an earlier message does not change');
const sys = t => agent.systemPrompt([], new Date(2026, 11, 30), null, null, false, 'm', null, t); assert.equal(sys(true), sys(false));
console.log('t222 talk: all passed');
