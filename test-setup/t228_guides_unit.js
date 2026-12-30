// 2.213 the form for a picture, a video or a song (ui/guides.js): every example gives a whole message, the limits are the same as in the tools
// that get the text, and each tip belongs to a model that is there. Only Node.   node test-setup/t228_guides_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '../app/core', f), 'utf8'), src = read('ui/guides.js'), pics = read('lib/pictures.js'), music = read('lib/music.js');
const node = { querySelector: () => node, replaceWith() {}, addEventListener() {} }; global.MutationObserver = class { observe() {} };
const { G, LIMIT, build } = new Function('$', 'lineIcon', `${src}; return Guides;`)(() => node, () => node);

for (const [k, n] of [['picture', 3000], ['video', 4000], ['scenes', 6000]]) { assert.strictEqual(LIMIT[k], n); assert(pics.includes(`.slice(0, ${n})`), `pictures.js cuts ${k} somewhere else`); }
assert(music.includes(`DESCRIBE = ${LIMIT.style};`) && music.includes(`describe: ${LIMIT.styleLong},`) && music.includes(`lyrics.length > ${LIMIT.lyrics}`), 'music.js has other limits');
const known = [...pics.matchAll(/^\s+(\w+): \{\s*id: '(\w+)'/gm)].map(m => m[2]), ids = Object.values(G).flatMap(g => g.models.map(m => m.id));
for (const id of ids) { assert((pics + music).includes(`id: '${id}'`), `no model ${id}`); assert(Object.values(G).some(g => g.tips.filter(t => t[2].split(' ').includes(id)).length >= 3), `tips for ${id}`); }
for (const id of known) assert(ids.includes(id), `${id} has no guide`);
for (const g of Object.values(G)) for (const [x, by, who] of g.tips) assert(x && typeof by === 'string' && who.split(' ').every(id => ids.includes(id)), x);

for (const [k, g] of Object.entries(G)) {
  for (const m of g.models) assert(g.examples.some(e => e[1].model === m.id), `an example for ${m.id}`);
  for (const [name, v] of g.examples) { const r = build(k, { ...g.empty, ...v }); assert(!r.miss && !r.warn, `${name}: ${r.miss} ${r.warn}`); assert(!/undefined|null|NaN|\.\./.test(r.text), r.text); }
  for (const m of g.models) assert(build(k, { ...g.empty, model: m.id }).miss, `${m.id}: an empty form can't be sent`);
}
const one = (k, i, more) => build(k, { ...G[k].empty, ...G[k].examples[i][1], ...more });
assert.strictEqual(one('photo', 0).text, 'Make a picture, landscape. Use this description as it is, with every detail. Only translate what is not in English.\n\nA realistic photo. An old fisherman with a grey beard and a dark blue wool cap mends a green net, on a wooden pier by the sea. Low golden evening sun. Close up, blurred background. Warm colours.');
const long = one('video', 2).text; assert.strictEqual((long.match(/^Scene \d: A man of about 30/gm) || []).length, 3, 'who it is stands in every scene');
assert(/^Say what happens in seconds 5 to 10/.test(one('video', 2, { scene2: '' }).miss));
const lyrics = G.music.examples[0][1].lyrics; assert(one('music', 0).text.endsWith(lyrics), 'lyrics letter for letter'); assert(/at most \d+ seconds/.test(one('music', 1).text));
assert(/cut at 1500/.test(one('music', 0, { mood: 'x'.repeat(1600) }).warn) && !one('music', 1, { mood: 'x'.repeat(1600) }).warn && /cut at 5000/.test(one('music', 1, { mood: 'x'.repeat(5100) }).warn));
assert(/ACE-Step is the better/.test(one('music', 1, { lang: 'Swedish' }).warn)); assert(/becomes 180/.test(one('music', 1, { seconds: '400' }).warn));
assert(/warm, hopeful mood;/.test(one('music', 1).text) && !/end mood/.test(one('music', 1, { mood: 'It begins alone and unsure in the cold rain, and grows safe and certain at the end' }).text));
console.log('T228 GUIDES UNIT PASSED');
