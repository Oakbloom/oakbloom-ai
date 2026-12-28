// 2.203: the answer Oakbloom writes itself after a scan build (lib/scansay.js): short, each fact once, one size
// for one hole, in Swedish for a Swedish request. No model, no CAD program.
'use strict';
const path = require('path'), assert = require('assert');
const SS = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'scansay.js')), OT = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'offertext.js'));
let n = 0; const ok = (c, what) => { assert.ok(c, what); n++; };
const levels = { levels: [2, 1], volume: 23975.1, round_holes: [6.47, 6.47], side_holes: [{ d: 9.98, depth: 7.5, through: true }], rounds: [], chamfers: [], drafts: [], faces: 11, kinds: { PLANE: 8, CYLINDER: 3 }, left_out: [],
  patterns: [{ grid: [2, 1], dx: 36, dy: 0, hole_d: 6.47 }], mirror: 1, features: { file: '/p/bracket-levels-features.json', features: 5, sizes: 13, left_out: [] } };
const cmp = 'Places where the scan has shape the model does not match:\n- the pocket on top at x 10, y 4: up to 2.1 mm\n- a rim: up to 0.3 mm\nPlaces where the model has surfaces the scan does not have:\n- the wall at x 0: up to 0.8 mm\n';
const b = { method: 'levels', step: '/p/bracket-levels.step', design: '/p/bracket-levels.py', names: ['top_1', 'top_2', 'hole_1_d', 'pattern_1_dx', 'side_hole_1_d', 'more'], score: { w01: 96.8, w03: 100, w05: 100 }, levels, compare: { text: cmp } };
const en = SS.say(b), sv = SS.say(b, { sv: true });
// One size for one hole, said once, with its spacing in the same place.
ok(/2 × ⌀ 6\.47 mm, 36 mm apart/.test(en), 'the two holes with their spacing');
ok(!/6\.5\b/.test(en) && en.split('6.47').length === 2, 'the hole size once, as measured');
ok(/⌀ 9\.98 mm/.test(en), 'the side hole as measured');
ok(en.split('11 faces').length === 2 && en.split('within 0.5 mm').length === 2, 'faces and closeness said once');
ok(!/run the script|CadQuery script/.test(en) && /tell me which one to change/.test(en), 'no advice to run a script: the user asks for the change');
ok(en.includes('/p/bracket-levels.step') && en.includes('/p/bracket-levels.py') && en.includes('/p/bracket-levels-features.json'), 'the files with their whole paths (the chat shows them as files)');
ok(/the pocket on top at x 10, y 4 \(up to 2\.1 mm\)/.test(en) && !/a rim/.test(en) && /the wall at x 0/.test(en), 'the places from 0.5 mm');
ok(!SS.say(b, { places: false }).includes('pocket'), 'the places can be left out');
ok(en.length < 1300, `short (${en.length} characters)`);
// Swedish for a Swedish request: the everyday job's own rule for "in Swedish".
const swedish = t => (t.match(/\b(och|att|det|är|som|för|på|med|inte|en|av)\b/gi) || []).length > 1.5 * (t.match(/\b(and|the|is|to|of|that|for|with|not|a|it)\b/gi) || []).length;
ok(swedish(sv) && !swedish(en), 'the Swedish text reads as Swedish, the English one does not');
ok(/Delen är byggd och sparad som STEP-fil: \/p\/bracket-levels\.step/.test(sv) && /2 × ⌀ 6\.47 mm, 36 mm isär/.test(sv) && /97 % inom 0.1 mm/.test(sv), 'the same facts in Swedish');
ok(/säg vilket som ska ändras/.test(sv) && /upp till 2\.1 mm/.test(sv), 'the offer and the places in Swedish');
ok(OT.swedish('gör en CAD-del som STEP-fil av skanningen bracket.stl i min Parts-mapp') && !OT.swedish('Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.'), 'which request is Swedish');
// Other builds: sides, cast, skin, a hole circle, what was left out; a build this text does not cover.
const sides = SS.say({ ...b, levels: { ...levels, sides: 3, patterns: [{ n: 4, d: 52.6, hole_d: 6.47 }], round_holes: [6.47, 6.47, 6.47, 6.47], left_out: ['2 small pockets'], rounds_seen: [{ r: 2, edges: 3, mm: 40, inside: true }] }, other: { kind: 'skin', step: '/p/x-skin.step', w05: 99 } });
ok(/Drawn from its three sides/.test(sides) && /4 × ⌀ 6\.47 mm, equally spaced on a circle of ⌀ 52\.6 mm/.test(sides) && !/mirror/.test(sides), 'a sides build with holes on a circle');
ok(/Simplified or left out: 2 small pockets\./.test(sides) && /r 2 mm on 3 inside edges/.test(sides) && /Also saved: a smooth skin over the scan \(99 % within 0\.5 mm\), \/p\/x-skin\.step/.test(sides), 'left out, sharp rounds, the other version');
ok(/Built as a cast part, with 2 straight ribs/.test(SS.say({ ...b, levels: { ...levels, cast: true, ribs: 2 } })), 'a cast part');
ok(/Byggd som en gjuten del, med 1 rak ribba/.test(SS.say({ ...b, levels: { ...levels, cast: true, ribs: 1 } }, { sv: true })), 'a cast part in Swedish');
ok(/smooth skin over the scan/.test(SS.say({ method: 'skin', step: '/p/s.step', score: { w05: 99 }, skin: { faces: 9, side_holes: [{ d: 4 }] } })), 'a skin build');
ok(SS.say({ method: 'pieces', step: '/p/s.step' }) === null && SS.say(null) === null && SS.say({ method: 'levels' }) === null, 'not for other builds or a build without a file');
ok(SS.mm(6.5) === '6.5' && SS.mm(6.466) === '6.47' && SS.mm(10) === '10', 'sizes: two decimals at most');
console.log(`T205 SCAN SAY UNIT TEST PASSED (${n} checks)`);
console.log(en + '\n----\n' + sv);
