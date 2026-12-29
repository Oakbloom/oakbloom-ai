// 2.208: a picture that a connected program saved during a step (a render in Blender) is shown to the model, which had only
// read "executed successfully" and described a picture it had never seen.   node t212_saved_picture_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const mcp = require('../app/core/lib/mcp'), { savedPicture } = mcp;
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-pic-')), parts = path.join(T, 'My Parts'), other = path.join(T, 'other');
fs.mkdirSync(parts); fs.mkdirSync(other);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const old = path.join(parts, 'old.png'); fs.writeFileSync(old, PNG); fs.utimesSync(old, 1e9, 1e9);
(async () => {
  const since = Date.now() - 20;
  assert.strictEqual(savedPicture({ code: `print("${old.replace(/\\/g, '/')}")` }, '', since, parts), null, 'an old picture is left alone');
  fs.writeFileSync(path.join(other, 'notes.png'), 'no picture at all');
  assert.strictEqual(savedPicture({ code: `x = "${path.join(other, 'notes.png').replace(/\\/g, '\\\\')}"` }, '', since, parts), null, 'only real pictures');
  // Named in the code (with a space in the folder, and with \\ as Python writes a Windows path), in the answer, or only new in Parts.
  const f = path.join(other, 'my ball.png'); fs.writeFileSync(f, PNG);
  assert.strictEqual(savedPicture({ code: `import bpy\nbpy.context.scene.render.filepath = r"${f}"\nbpy.ops.render.render(write_still=True)` }, 'ok', since, parts).name, 'my ball.png');
  assert.strictEqual(savedPicture({ code: `p = "${f.replace(/\\/g, '\\\\')}"` }, 'ok', since, parts).name, 'my ball.png');
  assert.strictEqual(savedPicture({}, `Saved: '${f}'`, since, '').name, 'my ball.png');
  assert.strictEqual(savedPicture({}, 'ok', since, parts), null);
  fs.writeFileSync(path.join(parts, 'render.png'), PNG);
  assert.strictEqual(savedPicture({}, 'ok', since, parts).name, 'render.png');
  assert.strictEqual(savedPicture({ a: '\\\\server\\share\\x.png' }, '', since, ''), null);
  fs.unlinkSync(path.join(parts, 'render.png'));

  // Through a real program (the fake one over stdio), whose call saves a picture.
  const all = [{ id: 'x', name: 'Paint', command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')], enabled: true, ask: 'never' }];
  const c = mcp.make({ getConnectors: () => all, partsDir: parts });
  const chat = await c.forChat('chat1'), name = chat.fullDefs().map(d => d.function.name).find(n => /execute$/.test(n));
  const go = a => chat.execute(name, a, new AbortController().signal);
  const plain = await go({ command: 'solid.box' }); assert.ok(plain.ok && !plain.image, plain.text);
  const target = path.join(parts, 'shot.png'); setTimeout(() => fs.writeFileSync(target, PNG), 150);
  const shown = await go({ command: 'slow', params: { ms: 600, file: target } });
  assert.ok(shown.image && shown.image.equals(PNG), shown.text); assert.match(shown.text, /shot\.png is shown to you\. The screenshot follows\.$/);
  c.stopAll();

  // The refusal names whose question it was: the model sent the user to Blender for a prompt that does not exist there.
  assert.match(fs.readFileSync(path.join(__dirname, '../app/core/lib/agent.js'), 'utf8'), /Oakbloom's own question in this chat, so this was not done\. \$\{who\.name\} itself asked nothing/);
  try { fs.rmSync(T, { recursive: true, maxRetries: 20, retryDelay: 100 }); } catch { /* Windows: the program that was stopped still stands in it */ } console.log('saved picture unit passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
