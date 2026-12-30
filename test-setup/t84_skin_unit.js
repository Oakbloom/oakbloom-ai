// 2.84: the rule that chooses between the two builds of a scan (pieces from sketches, or the skin). Needs only Node.
'use strict';
const assert = require('assert'), path = require('path');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js'));
const sc = (w05, b05 = w05) => ({ w01: 50, w03: 80, b03: 80, w05, b05 });
// the picker's word decides whether the skin is built at all
assert.strictEqual(BP.wantsSkin({ share: [0.4, 0.4, 0.98], axis: 2, first: 'skin' }, sc(99)), true);
assert.strictEqual(BP.wantsSkin({ share: [0.84, 0.74, 0.91], axis: 2, first: 'slices' }, sc(97)), false, 'slices that fit are not followed by a skin');
assert.strictEqual(BP.wantsSkin({ share: [0.84, 0.74, 0.91], axis: 2, first: 'slices' }, sc(70)), true, 'slices that fit badly are, when a top and bottom view see most of the part');
assert.strictEqual(BP.wantsSkin({ share: [0.5, 0.6, 0.7], axis: 2, first: 'slices' }, sc(70)), false, 'not for a part with much hidden surface');
assert.strictEqual(BP.wantsSkin({ share: [0.84, 0.74, 0.91], axis: 2, first: 'slices' }, null), true, 'no pieces at all');
assert.strictEqual(BP.wantsSkin(null, sc(70)), false);
assert.strictEqual(BP.wantsSkin({ err: 'x' }, sc(70)), false);
// the pieces stay when they are about as close: they are the editable ones
assert.strictEqual(BP.skinWins(sc(99, 98), sc(55, 60)), true, 'the aluminium cover');
assert.strictEqual(BP.skinWins(sc(99, 99), sc(98, 98)), false, 'a gear or plate keeps its named sizes');
assert.strictEqual(BP.skinWins(sc(91, 78), sc(97, 92)), false, 'the race bracket');
assert.strictEqual(BP.skinWins(sc(99), null), true);
assert.strictEqual(BP.skinWins(null, sc(50)), false);
console.log('t84_skin_unit: ok');
