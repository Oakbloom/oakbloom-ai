// 2.162: one Oakbloom folder in Documents, and the two older folders moved into it (lib/home.js).  node test-setup/t162_home_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { setUp, told, inOneDrive } = require('../app/core/lib/home');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'oak162h-')); let n = 0, p1;
const pc = () => { const d = path.join(top, String(++n)), docs = path.join(d, 'Dokument'), data = path.join(d, 'data'); fs.mkdirSync(docs, { recursive: true }); fs.mkdirSync(data);
  const file = path.join(data, 'settings.json'); return { docs, data, file, put: (f, t = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }, set: o => fs.writeFileSync(file, JSON.stringify(o)), get: () => JSON.parse(fs.readFileSync(file, 'utf8')), go: () => setUp({ settingsFile: file, documents: () => docs, user: path.join(d, 'anna'), env: { OneDrive: p1 } }) }; };
const P = (p, f) => path.join(p.docs, f);

let p = pc(), r = p.go();   // a new install
a.deepEqual([r.home, r.workspace, r.parts, r.moves], [P(p, 'Oakbloom'), P(p, 'Oakbloom/Workspace'), P(p, 'Oakbloom/Parts'), []]); a.deepEqual(p.go(), r);

p = pc();                   // one that has both older folders, a connector with the parts folder, and chats that name them
p.put(P(p, 'Oakbloom Workspace/sub/å.txt'), 'mine'); p.put(P(p, 'Oakbloom Parts/plate.step'), 'step');
p.set({ model: 'm', lightFolder: P(p, 'Oakbloom Workspace'), connectors: [{ name: 'CadQuery', args: ['x.py', '--allow-path', P(p, 'Oakbloom Parts')], cwd: P(p, 'Oakbloom Parts/a') }] });
const st = require('../app/core/lib/store').open(p.data), c = st.createChat('Part', 'm'), id = c.id || c;
st.addMessage(id, 'tool', `Saved ${P(p, 'Oakbloom Parts')}/plate.step`, { design: P(p, 'Oakbloom Parts/plate.py') }); st.addMessage(id, 'user', 'Oakbloom Parts är bra', {});
r = p.go(); st.moved(r.moves);
a.equal(fs.readFileSync(P(p, 'Oakbloom/Workspace/sub/å.txt'), 'utf8'), 'mine'); a.ok(fs.existsSync(P(p, 'Oakbloom/Parts/plate.step'))); a.deepEqual(fs.readdirSync(p.docs), ['Oakbloom']);
const s = p.get(); a.equal(s.model, 'm'); a.equal(s.lightFolder, r.workspace); a.equal(s.connectors[0].args[2], r.parts); a.equal(s.connectors[0].cwd, path.join(r.parts, 'a'));
const m = st.messages(id); a.equal(m[0].content, `Saved ${r.parts}/plate.step`); a.equal(m[0].data.design, path.join(r.parts, 'plate.py')); a.equal(m[1].content, 'Oakbloom Parts är bra');
a.equal(p.go().moves.length, 2, 'stopped before the chats knew: told again'); told(p.file); a.equal(p.get().folderMoves, undefined); r = p.go(); a.deepEqual(r.moves, [], 'only once');

p = pc(); p.put(P(p, 'Oakbloom Parts/x.stl')); r = p.go(); a.ok(fs.existsSync(P(p, 'Oakbloom Parts/x.stl')), 'a new copy of Oakbloom does not take the folders of another');
p = pc(); p.put(P(p, 'Oakbloom Workspace/a')); p.put(P(p, 'Oakbloom/Workspace/b')); p.set({ lightFolder: P(p, 'Oakbloom Workspace') }); r = p.go(); a.equal(r.workspace, P(p, 'Oakbloom Workspace'), 'never merged: the old one stays in use');
p = pc(); p.put(P(p, 'Eget/a')); p.set({ lightFolder: P(p, 'Eget') }); r = p.go(); a.equal(r.workspace, P(p, 'Eget'), 'a folder the user chose stays');
p = pc(); p.put(P(p, 'Oakbloom Workspace/a')); p.put(P(p, 'Oakbloom Parts/b')); p.set({ lightFolder: P(p, 'Oakbloom Workspace') });   // refused, then possible
const real = fs.renameSync; fs.renameSync = (x, y) => { if (/Oakbloom (Workspace|Parts)$/.test(x)) throw new Error('EBUSY'); return real(x, y); };
r = p.go(); fs.renameSync = real; a.deepEqual([r.workspace, r.parts, r.moves], [P(p, 'Oakbloom Workspace'), P(p, 'Oakbloom Parts'), []]); r = p.go(); a.equal(r.moves.length, 2); a.ok(fs.existsSync(P(p, 'Oakbloom/Workspace/a')) && fs.existsSync(P(p, 'Oakbloom/Parts/b')));
// Stopped between the moves and the settings: found again, with the parts.
p = pc(); p.put(P(p, 'Oakbloom/Workspace/a')); p.put(P(p, 'Oakbloom/Parts/b')); p.set({ lightFolder: P(p, 'Oakbloom Workspace'), x: P(p, 'Oakbloom Parts/b') });
r = p.go(); a.equal(r.workspace, P(p, 'Oakbloom/Workspace')); a.equal(r.moves.length, 2); a.equal(p.get().x, P(p, 'Oakbloom/Parts/b'));
// Documents in OneDrive: the home folder; older folders in it stay where they are and in use.
for (const [f, yes] of [['C:\\Users\\A\\OneDrive\\Documents', true], ['C:\\Users\\A\\OneDrive - Firma AB\\Dokument', true], ['C:\\Users\\A\\Documents', false], ['/home/a/OneDriveX/b', false]]) a.equal(inOneDrive(f, {}), yes, f);
p = pc(); p1 = p.docs; r = p.go(); const home = path.join(path.dirname(p.docs), 'anna/Oakbloom'); a.deepEqual([r.home, r.workspace], [home, path.join(home, 'Workspace')]); a.deepEqual(p.go(), r);
p = pc(); p1 = p.docs; p.put(P(p, 'Oakbloom Workspace/a')); p.put(P(p, 'Oakbloom Parts/b')); p.set({ lightFolder: P(p, 'Oakbloom Workspace') });
for (let i = 0; i < 2; i++) { r = p.go(); a.deepEqual([r.home, r.workspace, r.parts, r.moves], [path.join(path.dirname(p.docs), 'anna/Oakbloom'), P(p, 'Oakbloom Workspace'), P(p, 'Oakbloom Parts'), []]); }
p = pc(); p1 = p.docs; const user = path.join(path.dirname(p.docs), 'anna'); p.put(P(p, 'Oakbloom Workspace/a')); p.put(path.join(user, 'Documents/Oakbloom Parts/b')); p.set({ lightFolder: P(p, 'Oakbloom Workspace') });
r = p.go(); a.equal(r.parts, path.join(user, 'Oakbloom/Parts')); a.ok(fs.existsSync(path.join(r.parts, 'b')), 'parts outside OneDrive move in');
fs.rmSync(top, { recursive: true, force: true }); console.log('t162 home unit passed');
