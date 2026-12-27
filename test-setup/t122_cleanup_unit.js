// What the 2.122 clean-up fixed: private addresses hidden in IPv6, letters split between two pieces of a program's
// output, pictures no chat shows any more, chats whose answer was cut off, and an empty text in an Excel file.
//   node test-setup/t122_cleanup_unit.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const LIB = path.join(__dirname, '../app/core/lib');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak122-'));

// 1. read_web_page never reaches this computer or the home network, however the address is written.
const { privateIp } = require(path.join(LIB, 'tools.js'));
const asUrl = h => new URL(`http://${h}/`).hostname.replace(/^\[|\]$/g, '');
for (const h of ['127.0.0.1', '192.168.1.1', '[::1]', '[::]', '[::ffff:127.0.0.1]', '[::ffff:192.168.1.1]', '[::ffff:0:10.0.0.1]', '[64:ff9b::127.0.0.1]', '[fe80::1]', '[fd00::1]'])
  assert.ok(privateIp(asUrl(h)), `${h} must be blocked`);
for (const h of ['1.1.1.1', '[2606:4700:4700::1111]', '[::ffff:1.1.1.1]', '[64:ff9b::1.1.1.1]']) assert.ok(!privateIp(asUrl(h)), `${h} is public`);

// 2. Deleting a project with its chats, unused pictures, answers that were cut off.
const store = require(path.join(LIB, 'store.js')).open(dir), images = require(path.join(LIB, 'images.js')).makeImages(dir);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const [shown, orphan] = images.saveAll([PNG, PNG]), there = i => !!images.read(i.id);
const project = store.createProject('P'), a = store.createChat('a', null, project.id), b = store.createChat('b'), c = store.createChat('c');
store.addMessage(a.id, 'user', 'hi'); store.addMessage(a.id, 'assistant', 'hello');
store.addMessage(b.id, 'user', 'look', { images: [shown] });
store.addMessage(c.id, 'user', 'x'); store.addMessage(c.id, 'assistant', ''); store.addMessage(c.id, 'tool', 'result');
assert.deepStrictEqual(store.unanswered().sort(), [b.id, c.id].sort());
assert.deepStrictEqual(store.chatsIn(project.id), [a.id]);
assert.strictEqual(images.sweep(store.imageRefs()).removed, 0, 'a new picture is left alone for a day');
fs.writeFileSync(path.join(dir, 'images', 'mine.png'), 'not named by Oakbloom');
assert.strictEqual(images.sweep(store.imageRefs(), -1).removed, 1);
assert.ok(there(shown) && !there(orphan) && fs.existsSync(path.join(dir, 'images', 'mine.png')));
store.deleteProject(project.id, true);
assert.ok(!store.getChat(a.id) && store.getChat(b.id));

(async () => {
  // 3. An empty shared text in Excel does not move the texts after it.
  const { zip } = require(path.join(LIB, 'office.js')), docs = require(path.join(LIB, 'docs.js'));
  docs.configure(path.join(dir, 'docs'));
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const files = {
    'xl/workbook.xml': `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst ${NS}><si><t>first</t></si><si/><si><t>third</t></si></sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c></row></sheetData></worksheet>`,
  };
  const text = JSON.stringify(await docs.extract('t.xlsx', zip(Object.entries(files))));
  assert.ok(/first/.test(text) && /third/.test(text), 'both texts in their cells: ' + text);

  // 4. å in two pieces stays å (a stand-in for Podman writes one byte, waits, then writes the other).
  if (process.platform !== 'win32') {
    const fake = path.join(dir, 'podman');
    fs.writeFileSync(fake, `#!${process.execPath}\nconst b = Buffer.from('gr\\u00e5'); process.stdout.write(b.subarray(0, 3)); setTimeout(() => process.stdout.write(b.subarray(3)), 150);\n`, { mode: 0o755 });
    process.env.OAK_PODMAN = fake;
    const r = await require(path.join(LIB, 'podman.js')).tool(['x'], { input: 'y'.repeat(1e6) });   // and it never reads what it is sent
    assert.strictEqual(r.out, 'grå');
  }
  // 5. 2.145.2: a script's own exit code comes back, also after "set -e" in a home with Ubuntu's .bash_logout (clear_console fails without a terminal).
  if (process.platform === 'linux') {
    const home = path.join(dir, 'home'); fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, '.bash_logout'), 'if [ "$SHLVL" = 1 ]; then\n    [ -x /bin/false ] && /bin/false -q\nfi\n');
    const run = script => new Promise(done => {
      const src = fs.readFileSync(path.join(LIB, 'workspace.js'), 'utf8'), line = /'bash', '-lc', (`[^`]*`)/.exec(src)[1];
      const b64 = Buffer.from(script).toString('base64');
      require('node:child_process').execFile('bash', ['-lc', new Function('b64', `return ${line}`)(b64)], { env: { HOME: home, PATH: process.env.PATH } }, e => done(e ? e.code : 0));
    });
    assert.strictEqual(await run('set -e; exit 0'), 0, 'exit 0 stays 0'); assert.strictEqual(await run('set -e; exit 7'), 7); assert.strictEqual(await run('false'), 1);
  }
  console.log('clean-up unit passed');
})().catch(e => { console.error(e); process.exit(1); });
