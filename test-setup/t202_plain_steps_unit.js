// 2.202: a step in plain words (the line in the chat, the card that asks), and short texts cut between words.
'use strict';
const a = require('assert'), { cut, plainLines, cadShort } = require('../app/core/lib/plainsteps');
// cutting
a.strictEqual(cut('the part is far too large for this', 15), 'the part is…'); a.strictEqual(cut('short', 15), 'short'); a.strictEqual(cut('exactly fifteen', 15), 'exactly fifteen'); a.strictEqual(cut(null, 5), '');
for (let n = 10; n < 60; n++) { const t = 'Measured the outline, 40 mm by 30 mm, and nine round holes in two sizes', c = cut(t, n); a(c.length <= n, `${n}: ${c}`); a(t.startsWith(c.replace(/…$/, '')) && /^([\s,.]|$)/.test(t.slice(c.length - 1)), `${n}: ${c}`); }
a.strictEqual(cut('C:\\a\\very\\long\\path\\without\\a\\space\\part.step', 12), 'C:\\a\\very\\l…');
// a plate with holes, in one call
const s = (command, params = {}) => ({ command, params });
const plate = { commands: [s('file.new'), s('sketch.create', { name: 'base', plane: 'XY' }), s('sketch.rectangle.center', { sketch: 'base', center: [0, 0], corner: [20, 15] }), s('solid.extrude', { sketch: 'base', distance: 5, operation: 'new' }),
  s('sketch.create', { name: 'holes', plane: 'XY' }), ...[[-15, -10], [15, -10], [-15, 10], [15, 10]].map(center => s('sketch.circle.center', { sketch: 'holes', center, diameter: '4.5 mm' })), s('solid.extrude', { sketch: 'holes', through_all: true, operation: 'cut' }),
  s('solid.fillet', { edges: [[20, 15, 2]], radius: 2 }), s('file.export_step', { path: 'C:\\Users\\x\\Parts\\plate.step' })] };
a.deepStrictEqual(plainLines('batch', plate), ['Start a new, empty part', 'Make a block of 40 × 30 × 5 mm', 'Cut 4 round holes, 4.5 mm across, all the way through', 'Round an edge, radius 2 mm', 'Save the part as plate.step']);
a.strictEqual(cadShort('batch', plate), 'make a block of 40 × 30 × 5 mm, and 4 more');
// one command by itself; SolidCraft's window uses the same ones
a.deepStrictEqual(plainLines('call_command', { id: 'solid.hole', params: { position: [0, 0, 0], diameter: 3 } }), ['Drill a hole, 3 mm across, all the way through']);
a.deepStrictEqual(plainLines('call_command', { id: 'parameters.change', params: { changes: { width: '41 mm', wall: 3 } } }), ['Change width to 41 mm', 'Change wall to 3 mm']);
a.deepStrictEqual(plainLines('call_command', { id: 'solid.extrude', params: { sketch: 'side', distance: 'wall * 2', operation: 'join' } }), ['Add a shape from the outline “side”, “wall * 2” thick']);
a.deepStrictEqual(plainLines('call_command', { id: 'sketch.create', params: { name: 'side' } }), ['Draw the outline “side”']);
a.strictEqual(cadShort('call_command', { id: 'timeline.delete', params: {} }), 'run timeline delete');
// a block drawn with its hole in it; a circle outside it is not called a hole; nothing is made up when a size is a sum
const drawn = (c, corner = [10, 10]) => plainLines('batch', { commands: [s('sketch.create', { name: 'p' }), s('sketch.rectangle.center', { sketch: 'p', corner }), s('sketch.circle.center', { sketch: 'p', center: c, diameter: 6 }), s('solid.extrude', { sketch: 'p', distance: 8 })] })[0];
require('node:assert').strictEqual(plainLines('batch', JSON.parse(JSON.stringify(plate).replace('"corner":[20,15]', '"size":[40,30]'))).join(), plainLines('batch', plate).join(), 'a rectangle by its size (2.203)');
a.strictEqual(drawn([0, 0]), 'Make a block of 20 × 20 × 8 mm, with a round hole, 6 mm across'); a.strictEqual(drawn([30, 0]), 'Make a shape from the outline “p”, 8 mm thick'); a.strictEqual(drawn([0, 0], ['w / 2', 10]), 'Make a shape from the outline “p”, 8 mm thick');
// many steps, broken calls, other programs
a.strictEqual(plainLines('batch', { commands: Array.from({ length: 20 }, (_, i) => s('parameters.add', { name: `n${i}`, expression: '1 mm' })) }).at(-1), 'and 13 more steps, all under Details');
for (const bad of [null, {}, { commands: null }, { commands: [null, 3] }, { commands: [{ command: 'solid.extrude' }] }, { commands: [{ command: 'solid.fillet', params: [] }] }]) { plainLines('batch', bad); cadShort('batch', bad); }
a.deepStrictEqual(plainLines('move_layer', { layer_name: 'Sky', to: 3, extra: { x: 1 } }), ['layer name: Sky', 'to: 3']); a.strictEqual(cadShort('execute', { command: 'solid.extrude' }), null);
// 2.209, seen with SolidCraft: an outline without a name, steps of the timeline, a picture
a.deepStrictEqual(plainLines('batch', { commands: [s('sketch.create', { name: 'L' }), s('sketch.line', { points: [[0, 0], [40, 0], [40, 4]] }), s('solid.extrude', { distance: 40 })] }), ['Make a shape from the outline “L”, 40 mm thick']);
a.deepStrictEqual(plainLines('call_command', { id: 'solid.extrude', params: { distance: 4, operation: 'cut' } }), ['Cut out the outline just drawn, 4 mm deep']);
a.deepStrictEqual(plainLines('call_command', { id: 'timeline.edit', params: { feature: 'Extrude1', set: { distance: '30 mm', deep: { x: 1 } } } }), ['Change the step “Extrude1”: distance = 30 mm']);
a.deepStrictEqual(plainLines('call_command', { id: 'timeline.delete', params: { feature: 'Extrude2' } }), ['Take away the step “Extrude2”']);
a.deepStrictEqual(plainLines('screenshot', { source: 'model', width: 480 }), ['Take a picture of the part']); a.deepStrictEqual(plainLines('screenshot', { path: 'C:\\x\\p.png' }), ['Take a picture of the part and save it as p.png']);
{ const code = 'import bpy\n' + 'bpy.ops.mesh.primitive_cube_add(size=2)\n'.repeat(4) + 'bpy.context.scene.render.filepath = r"C:\\Users\\jo\\Pictures\\cat.png"\nopen("/home/jo/x.txt")', l = plainLines('execute_blender_code', { code });
  a.deepStrictEqual(l.slice(1), ['names the file or folder: C:\\Users\\jo\\Pictures\\cat.png', 'names the file or folder: /home/jo/x.txt']); a.strictEqual(plainLines('x', { code: 'print("/a/b")' }).length, 1); }
{ const { details } = require('../app/core/lib/plainsteps');   // 2.209: the code itself, line by line, nothing hidden
  a.strictEqual(details({ code: 'import bpy\nx = r"C:\\a"', why: 'look', n: 2 }), 'code:\n  import bpy\n  x = r"C:\\a"\nwhy: look\nn: 2');
  a.strictEqual(details({ commands: [{ type: 'add', params: { script: 'a\r\nb' } }] }), 'commands:\n  1.\n    type: add\n    params:\n      script:\n        a\n        b');
  a.strictEqual(details({ t: 'a\u202eb\rc\u200b', e: '', l: [] }), 't: a\\u202eb\\u000dc\\u200b\ne: \nl: []'); a.strictEqual(details({}), ''); a(/\[\d[\d,]* more characters are not shown here\]$/.test(details({ c: 'x'.repeat(70000) }))); }
console.log('steps in plain words: all passed');
