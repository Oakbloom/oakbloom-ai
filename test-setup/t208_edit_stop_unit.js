// 2.207: what the user wrote is never lost by an edit, and a search for ACE-Step finds the music tool Oakbloom has.
//   node test-setup/t208_edit_stop_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak208-'));
const s = require('../app/core/lib/store').open(dir);
const texts = c => s.messages(c).map(m => m.content).join('|');

for (const [role, data] of [['assistant', { stopped: true }], ['error', null]]) {
  const c = s.createChat('x', 'm').id; s.addMessage(c, 'user', 'long text', null); s.addMessage(c, role, role === 'error' ? 'no' : '', data);
  a.deepEqual(s.setAside(c, 0, 'short'), []); s.addMessage(c, 'user', 'short', null); s.addMessage(c, role, '', data);
  const v = s.versions(c)[0]; a.equal(`${v.on} ${v.n}/${v.of}`, 'user 2/2');
  s.showVersion(c, v.prev); a.ok(texts(c).startsWith('long text')); a.equal(s.versions(c)[0].of, 2, 'the new text is kept too when the first is shown');
}
// The same text sent again after an error, and an answer that only failed, are no versions.
const c = s.createChat('x', 'm').id, u = s.addMessage(c, 'user', 'q', null); s.addMessage(c, 'error', 'no', null);
a.equal(s.setAside(c, u).length, 1); s.addMessage(c, 'error', 'no', null); a.equal(s.setAside(c, 0, 'q').length, 2); a.deepEqual(s.versions(c), []);

const M = require('../app/core/lib/music');
const mk = root => M.makeMusic({ root, run: async () => ({}), list: M.MODELS });
const root = path.join(dir, 'm'), m = mk(root);
for (const q of ['ace-step', 'ACE-Step 1.5 MCP', 'ace step']) a.match(m.named(q).text, /not downloaded yet/);
for (const q of ['blender', 'step file', 'music', '', undefined]) a.equal(m.named(q), null);
const ace = M.MODELS.find(x => x.id === 'ace'); fs.mkdirSync(path.join(root, 'music', 'models'), { recursive: true });
for (const f of Object.values(ace.files)) { const p = path.join(root, 'music', 'models', f.name); fs.writeFileSync(p, ''); fs.truncateSync(p, f.bytes); }
a.match(m.named('ace-step').text, /with it\. Call make_music/); a.match(m.named('MiniMax Music 3').text, /now with ACE-Step 1\.5/);
fs.rmSync(dir, { recursive: true, force: true });
console.log('t208 edit and stop unit passed');
process.exit(0);
