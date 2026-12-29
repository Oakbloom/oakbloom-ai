// 2.209: a program saves under a name that a file from another chat has: that file stays as it was, the new one gets the next free name.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const lw = require('../app/core/lib/lightws.js'), { othersFile } = require('../app/core/lib/agent.js');
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 't218-')), at = f => path.join(ws, f), text = f => fs.readFileSync(at(f), 'utf8');
lw.configure({ root: process.env.OAK_LIGHT_ROOT || '/tmp/t72/root/light', folder: ws });
const left = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('oakbloom-kept-')).length, was = left();
const user = (content, files) => ({ role: 'user', content, data: files ? { files } : {} }), step = (name, args, more) => ({ role: 'tool', content: 'ok', data: { name, args, ok: true, ...more } });
(async () => {
  const js = code => fs.writeFileSync(at('make.mjs'), `import fs from 'node:fs';\n${code}`), run = rows => lw.execute('run_javascript', { file: 'make.mjs', others: othersFile(rows) });
  const plan = [user('Make a loan plan as an Excel file.')];
  fs.writeFileSync(at('loan.xlsx'), 'the old plan'); fs.writeFileSync(at('other.csv'), 'a;b');
  js("fs.writeFileSync('loan.xlsx', 'the new plan'); console.log('saved');");
  let r = await run(plan);
  assert(r.ok, r.text); assert.equal(text('loan.xlsx'), 'the old plan'); assert.equal(text('loan-2.xlsx'), 'the new plan'); assert.deepEqual(r.files, ['loan-2.xlsx']); assert(/loan\.xlsx is a file from another chat.*loan-2\.xlsx/.test(r.text), r.text);
  // again in the same chat: its own file is replaced, no third one
  js("fs.writeFileSync('loan.xlsx', 'a better plan');"); r = await run([...plan, step('run_javascript', { file: 'make.mjs' }, { files: r.files })]);
  assert.equal(text('loan.xlsx'), 'the old plan'); assert.equal(text('loan-2.xlsx'), 'a better plan'); assert(!fs.existsSync(at('loan-3.xlsx')));
  // a name the program puts together, and one it writes half way before it fails
  js("const n = 'oth' + 'er'; fs.writeFileSync(n + '.csv', 'c;d'); throw new Error('half way');"); r = await run(plan);
  assert(!r.ok); assert.equal(text('other.csv'), 'a;b'); assert.equal(text('other-2.csv'), 'c;d');
  // the user named the file, sent it, or this chat made it: changed in place
  for (const rows of [[user('Add a row to other.csv')], [user('Add a row', [{ name: 'other.csv' }])], [user('And a row more'), step('write_file', { path: 'other.csv' })]]) {
    fs.writeFileSync(at('other.csv'), 'a;b'); js("fs.writeFileSync('other.csv', 'a;b;c');"); r = await run(rows); assert.equal(text('other.csv'), 'a;b;c'); assert(!/another chat/.test(r.text)); }
  // the same bytes again, only read, or deleted: nothing to say
  js("fs.writeFileSync('loan.xlsx', fs.readFileSync('loan.xlsx')); fs.rmSync('other-2.csv');"); r = await run(plan); assert(!/another chat/.test(r.text)); assert(!fs.existsSync(at('other-2.csv')));
  if (lw.status().ready) {
    r = await lw.execute('run_python', { code: "open('loan.xlsx', 'w').write('from Python')", others: othersFile(plan) });
    assert(r.ok, r.text); assert.equal(text('loan.xlsx'), 'the old plan'); assert(r.files.some(f => text(f) === 'from Python'), JSON.stringify(r.files));
  } else console.log('(Python is not here: only JavaScript was tried)');
  assert.equal(left(), was, 'no copies are left behind');
  console.log('T218 KEPT FILES PASSED');
})().catch(e => { console.error(e); process.exit(1); });
