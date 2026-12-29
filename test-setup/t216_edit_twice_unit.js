// 2.209: the same change of a picture is not made twice in one answer.   node t216_edit_twice_unit.js
'use strict';
const assert = require('node:assert'), { editedTwice: f } = require('../app/core/lib/agent');
const did = i => [{ name: 'edit_picture', ok: true, args: { instruction: i } }], a = 'Change the bicycle to blue, keep everything else exactly the same.';
assert.ok(f(did(a), { instruction: a }, 'Now make the bicycle blue, and keep everything else the same.'));
assert.ok(f(did(a), { instruction: 'Change the bicycle to blue and keep everything else the same.' }, 'make it blue'));
assert.ok(!f(did(a), { instruction: 'Add snow on the roof of the house, keep the bicycle blue.' }, 'blue bicycle, and snow on the roof'));
assert.ok(!f(did(a), { instruction: a }, 'Give me three versions with a blue bicycle')); assert.ok(!f([], { instruction: a }, 'blue'));
assert.ok(!f([{ ...did(a)[0], ok: false }], { instruction: a }, 'blue'), 'one that failed may be tried again'); console.log('edit twice unit passed');
