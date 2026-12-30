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
// The same with a script, which tells how many bodies there are.
const run = (source, n, ok) => ({ ...step({ source }, 'solidcraft__run_script', ok), content: JSON.stringify({ ok: true, total: { bodies: n, volume_mm3: 1 } }) }), box = 'solid.box({ name: "A" }); solid.box({ name: "B" }); solid.union({ bodies: ["A", "B"] })';
const asks = (rows, source, n) => /beside it/.test(besideOld(rows, 'solidcraft__run_script', { source }, run(source, n).content)), made = [user('a bracket'), run(box, 1), user('make the holes 6 mm')];
assert(asks(made, box, 2), 'a second bracket by script'); assert(asks([user('a'), step(body), user('b')], box, 2), 'the first one by steps'); assert(!asks([user('a bracket')], box, 2), 'the first message');
assert(!asks(made, 'solid.cylinder({ d: 6 }); solid.cut({ a: 1 })', 1), 'a tool body that is used up'); assert(!asks(made, 'parameters.change({ name: "T" })', 1)); assert(!asks([...made, run(box, 2)], box, 3), 'said once');
assert(!asks([...made, step({}, 'solidcraft__new_design')], box, 1)); assert(!asks([user('two feet'), run(box, 2), user('higher')], box, 2), 'as many as before'); assert(asks([user('two feet'), run(box, 2), user('higher')], box, 4));
assert(!besideOld(made, 'solidcraft__run_script', { source: box, dry_run: true }, run(box, 2).content), 'only tried');
assert(!asks(made, `// solid.box(\nparameters.change({})`, 2)); assert(/beside it/.test(besideOld(made, 'solidcraft__run_script', { source: box }, '{"measured":{"bodies":2},"expected":{"bodies":1}}')), 'what was measured counts, not what was expected');
console.log('t224 second body: all passed');
