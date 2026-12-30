// 2.204: the answer Oakbloom writes itself after a scan build (lib/scansay.js): short, each fact once, one size
// for one hole, in Swedish for a Swedish request. No model, no CAD program.
'use strict';
const path = require('path'), assert = require('assert');
const SS = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'scansay.js')), OT = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'offertext.js'));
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
ok(!/run the script|CadQuery script/.test(en) && /tell me which size to change/.test(en), 'no advice to run a script: the user asks for the change');
ok(en.includes('/p/bracket-levels.step') && en.includes('/p/bracket-levels.py') && en.includes('/p/bracket-levels-features.json'), 'the files with their whole paths (the chat shows them as files)');
ok(/the pocket on top at x 10, y 4 \(up to 2\.1 mm\)/.test(en) && !/a rim/.test(en) && /the wall at x 0/.test(en), 'the places from 0.5 mm');
ok(!SS.say(b, { places: false }).includes('pocket'), 'the places can be left out');
ok(en.length < 1300, `short (${en.length} characters)`);
// Swedish for a Swedish request: the everyday job's own rule for "in Swedish".
const swedish = t => (t.match(/\b(och|att|det|är|som|för|på|med|inte|en|av)\b/gi) || []).length > 1.5 * (t.match(/\b(and|the|is|to|of|that|for|with|not|a|it)\b/gi) || []).length;
ok(swedish(sv) && !swedish(en), 'the Swedish text reads as Swedish, the English one does not');
ok(/Delen är byggd och sparad som STEP-fil: \/p\/bracket-levels\.step/.test(sv) && /2 × ⌀ 6\.47 mm, 36 mm isär/.test(sv) && /97 % inom 0.1 mm/.test(sv), 'the same facts in Swedish');
ok(/säg vilket mått som ska ändras/.test(sv) && /upp till 2\.1 mm/.test(sv), 'the offer and the places in Swedish');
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
// The places are not sizes: the answer says so. And a later part that is clearly worse is said to be worse.
ok(/They are not sizes that I can change/.test(en) && /De är inte mått som jag kan ändra/.test(sv), 'the listed places are not offered as changes');
const built = { step: '/p/bracket-levels.step', w03: 90 };
ok(/further from the scan than the first build \(64 % against 90 % within 0\.3 mm\), so the change has not worked\. The first build is untouched: \/p\/bracket-levels\.step/.test(SS.worse({ w03: 64.2, model: '/p/part_fixed.stl' }, built)), 'a rebuilt part that is much worse is said to be so');
ok(/längre från skanningen/.test(SS.worse({ w03: 64, model: 'C:\\p\\part_fixed.stl' }, built, true)), 'in Swedish too');
ok(SS.worse({ w03: 87, model: '/p/part_fixed.stl' }, built) === '' && SS.worse({ w03: 60, model: '/p/bracket-levels.stl' }, built) === '' && SS.worse(null, built) === '' && SS.worse({ w03: 60, model: '/p/x.stl' }, null) === '', 'not for a part about as close, the build itself, or without an own build');
// What the build left out, in Swedish; what was cut in afterwards is named.
const svl = SS.say({ ...b, levels: { ...levels, wide_ends: 9, lip_rooms: 1, left_out: ['10 outline pieces follow the scan instead of clean lines and arcs', 'pressed-in lettering or marks (12 mm2)', 'something new'], features: { ...levels.features, left_out: ['5 rounded or chamfered edges'] } } }, { sv: true });
ok(/10 konturbitar följer skanningen i stället för rena linjer och bågar; präglad text eller märken \(12 mm²\); something new\./.test(svl) && /Inte med där: 5 rundade eller fasade kanter\./.test(svl), 'the left-out words in Swedish, an unknown one as it is');
ok(/Utskuret efteråt, som skanningen visar dem: 9 vidare håländar, 1 utrymme under en kant\./.test(svl) && /Cut in afterwards, as the scan shows them: 1 wider hole end\./.test(SS.say({ ...b, levels: { ...levels, wide_ends: 1 } })), 'wider hole ends and rooms under a lip are named');
console.log(`T205 SCAN SAY UNIT TEST PASSED (${n} checks)`);
{ const b0 = { step: '/p/a-levels.step', w03: 93.1, w05: 94.2, volume: 62650.2 };
  { const t = SS.same(b0, { ...b0 }, false, ['size_x', 'hole_1_d']); ok(t.startsWith('**Nothing was changed.**') && t.includes(b0.step) && /I add to that part when you say where/.test(t) && /size_x, hole_1_d\.$/.test(t) && t.length < 420, 'the same part built again: only that is said, and what can be done'); }
  ok(/^\*\*Ingenting ändrades\.\*\*/.test(SS.same(b0, { ...b0 }, true)), 'in Swedish too');
  ok(SS.same(b0, { ...b0, w03: 95 }) === '' && SS.same(b0, { ...b0, step: '/p/b-levels.step' }) === '' && SS.same(b0, { ...b0, volume: 62700 }) === '' && SS.same(null, b0) === '', 'not for another part, and not for the first build');
  ok(/x 3\.03 till 41\.0 /.test(SS.places('Places where the scan has shape the model does not match\n- x 3.03 to 41.0 mm, top: up to 2.1 mm', true).join(' ')) && /x 3\.03 to 41\.0 /.test(SS.places('Places where the scan has shape the model does not match\n- x 3.03 to 41.0 mm, top: up to 2.1 mm').join(' ')), 'ranges in the places are Swedish in a Swedish answer'); }
{ const sy = n => SS.say({ method: 'levels', step: '/p/a-levels.step', design: '/p/a-levels.py', names: n, faces: 20, score: { w03: 95, w05: 97, w01: 90 }, kinds: {}, info: {} }, {}) || '';
  ok(/moves that wall only: holes and cuts stay where they are\./.test(sy(['size_x', 'top_1'])) && !/moves that wall only/.test(sy(['top_1', 'hole_1_d'])), 'with wall sizes among the names the answer says that holes do not follow a wall'); }
{ // 2.213: the note for a part built from pieces, in Swedish
  const b = { design: '/p/x-pieces.py', names: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'], clean: null }, c = require('../addons/scan-to-cad/lib/bestpart.js').checksNote({ bodies: 1, closed: true, volume: 192612, scanVolume: 192961, flex: { ok: true, name: 'h2' } }, true);
  const x = SS.pieces(b, c);
  ok(/namngivna mått \(h1, h2, h3, h4, h5, h6, …\) i \/p\/x-pieces\.py/.test(x) && /en hel solid; volym 192\s612 mm³ \(skanningen 192\s961 mm³, -0,2 %\); en ändring av h2 bygger om delen\./.test(x) && !/undefined|\b(the|with|saved)\b/.test(x), 'the pieces note in Swedish: ' + x);
}
console.log(en + '\n----\n' + sv);
