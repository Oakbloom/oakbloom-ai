// The user's own folders: listed, searched and read; keys, links that lead out and paths outside are refused.
//   node test-setup/folders_unit.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const LIB = path.join(__dirname, '../app/core/lib');
const f = require(path.join(LIB, 'folders.js'));
f.configure(require(path.join(LIB, 'docs.js')));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-folders-')), mine = path.join(base, 'MyProjects'), out = path.join(base, 'outside');
fs.mkdirSync(path.join(mine, 'notes'), { recursive: true }); fs.mkdirSync(out);
fs.writeFileSync(path.join(mine, 'plan.md'), 'The shed budget is 900.\n');
fs.writeFileSync(path.join(mine, '.env'), 'KEY=hidden-value'); fs.writeFileSync(path.join(mine, 'notes', 'server.key'), 'hidden-value');
fs.writeFileSync(path.join(out, 'other.txt'), 'hidden-value');
const links = process.platform !== 'win32';   // making a link needs special rights on Windows
if (links) { fs.symlinkSync(path.join(out, 'other.txt'), path.join(mine, 'link-out.txt')); fs.symlinkSync(out, path.join(mine, 'dir-out')); }
const F = f.make(() => [{ name: 'MyProjects', path: mine }]);
(async () => {
  const yes = async (name, args, re) => { const r = await F.execute(name, args); assert.ok(r.ok && re.test(r.text), `${name} ${JSON.stringify(args)}: ${r.text}`); };
  const no = async (name, args) => { const r = await F.execute(name, args); assert.ok(!r.ok && !/hidden-value/.test(r.text), `${name} ${JSON.stringify(args)} must be refused: ${r.text}`); };
  await yes('list_folder', {}, /MyProjects/);
  await yes('list_folder', { path: 'MyProjects' }, /plan\.md/);
  await yes('read_local_file', { path: 'MyProjects/plan.md' }, /shed budget/);
  await yes('read_local_file', { path: path.join(mine, 'plan.md') }, /shed budget/);
  await yes('search_folders', { query: 'shed budget' }, /plan\.md/);
  for (const p of ['MyProjects/.env', 'MyProjects/notes/server.key', 'MyProjects/../outside/other.txt', path.join(out, 'other.txt')]) await no('read_local_file', { path: p });
  if (links) { await no('read_local_file', { path: 'MyProjects/link-out.txt' }); await no('list_folder', { path: 'MyProjects/dir-out' }); }
  const r = await F.execute('search_folders', { query: 'hidden-value' }); assert.ok(!/server\.key|\.env|other\.txt/.test(r.text), r.text);
  assert.ok(f.refuseReason(path.parse(mine).root) && f.refuseReason(os.homedir()));
  assert.ok(f.refuseReason(path.join(os.homedir(), '.ssh')));
  console.log('folders unit passed');
})().catch(e => { console.error(e); process.exit(1); });
