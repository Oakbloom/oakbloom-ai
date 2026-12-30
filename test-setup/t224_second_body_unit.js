// 2.210: a part built again beside the old one in the same design gets one remark.  node test-setup/t224_second_body_unit.js
'use strict';
const assert = require('node:assert'), { besideOld } = require('../app/core/lib/headway');
const user = t => ({ role: 'user', content: t }), step = (args, name = 'solidcraft__batch', ok = true) => ({ role: 'tool', content: '', data: { name, args, ok } });
const body = { commands: [{ command: 'sketch.create', params: { name: 'a' } }, { command: 'solid.extrude', params: { sketch: 'a', distance: 5, operation: 'new' } }] }, one = { id: 'solid.extrude', params: { operation: 'new' } };
const fresh = { commands: [{ command: 'file.new', params: {} }, ...body.commands] }, join = { id: 'solid.extrude', params: { operation: 'join' } };
const first = [user('a bracket'), step(body)], later = [...first, user('make the holes 6 mm')], says = (rows, args, name = 'solidcraft__batch') => /beside it/.test(besideOld(rows, name, args));
assert(says(later, body)); assert(says(later, one, 'solidcraft__call_command')); assert(says([...later, step({ id: 'design.info' }, 'solidcraft__call_command')], body));
assert(!says([user('a bracket')], body), 'the first part'); assert(!says(first, body), 'two bodies in one message are meant'); assert(!says(later, fresh)); assert(!says(later, join));
assert(!says([...later, step({ id: 'file.new' }, 'solidcraft__call_command')], body)); assert(!says([...later, step(body)], body), 'said once'); assert(!says(later, body, 'cadquery__batch'), 'another program');
assert(!says([user('x'), step(body, undefined, false), user('y')], body), 'the first one failed'); assert(!says(later, null)); assert(!says(later, body, 'run_python'));
console.log('t224 second body: all passed');
