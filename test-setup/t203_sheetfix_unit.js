// 2.203: a workbook a program saved (lib/sheetfix.js): results of its formulas written in, the look of new cells beside the user's own;
// and a long table in a message (lib/longtable.js). The workbooks are written here as openpyxl writes them.
const assert = require('node:assert'), L = p => require('../app/core/lib/' + p), { zip } = L('office'), { unzip } = L('docs'), S = L('sheetfix');
const styles = '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="4"><font><name val="Calibri"/><sz val="11"/></font><font><name val="Calibri"/><b val="1"/><sz val="11"/></font><font><b val="1"/></font><font><b/><color rgb="FFFF0000"/></font></fonts><cellXfs count="8"><xf numFmtId="0"/><xf numFmtId="0" fontId="1"/><xf numFmtId="2"/><xf numFmtId="164"/><xf numFmtId="0" fontId="1" fillId="2"/><xf numFmtId="4" fontId="1"/><xf numFmtId="0" fontId="2"/><xf numFmtId="0" fontId="3"/></cellXfs></styleSheet>';
const book = (rows, more = []) => zip([['xl/workbook.xml', '<workbook><sheets><sheet name="Hours" sheetId="1" r:id="rId1"/></sheets></workbook>'], ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/></Relationships>'],
  ['xl/styles.xml', styles], ['xl/sharedStrings.xml', '<sst><si><t>Name</t></si><si><t>Hours</t></si><si><t>Start</t></si><si><t>Ada &amp; co</t></si><si><t>Bo</t></si><si><t>Pay</t></si><si><t>Total</t></si></sst>'],
  ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r}</row>`).join('')}</sheetData></worksheet>`], ...more]);
const old = ['<c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c><c r="C1" s="1" t="s"><v>2</v></c>', '<c r="A2" t="s"><v>3</v></c><c r="B2" s="2"><v>40</v></c><c r="C2" s="3"><v>46143</v></c>', '<c r="A3" t="s"><v>4</v></c><c r="B3" s="2"><v>17.5</v></c><c r="C3" s="3"><v>46144</v></c>'];
const made = [old[0] + '<c r="D1" t="s"><v>5</v></c>', old[1] + '<c r="D2"><f>B2*168</f><v></v></c>', old[2] + '<c r="D3"><f>B3*185</f><v /></c>', '<c r="A4" t="s"><v>6</v></c><c r="B4"><f>SUM(B2:B3)</f><v/></c><c r="C4"><f>TODAY()</f><v></v></c><c r="D4" s="1"><f>SUM(D2:D3)</f><v></v></c>'];
const xml = b => unzip(b).text('xl/worksheets/sheet1.xml'), mine = book(old), got = S.finish(book(made), [mine]), x = xml(got.buffer);
assert(x.includes('<c r="D1" t="s" s="1"><v>5</v></c>'), 'the heading like its neighbour');
assert(x.includes('<c r="D2" s="2"><f>B2*168</f><v>6720</v></c>') && x.includes('<c r="D3" s="2"><f>B3*185</f><v>3237.5</v></c>'), 'a sum beside a date looks like the number before it');
assert(x.includes('<c r="B4" s="2"><f>SUM(B2:B3)</f><v>57.5</v></c>'), 'a new row like the one above'); assert(x.includes('<c r="C4"><f>TODAY()</f><v></v></c>'), 'not known here: left alone, and no date look');
assert(x.includes('<c r="D4" s="1"><f>SUM(D2:D3)</f><v>9957.5</v></c>'), 'a look the program gave stays'); assert(x.startsWith(xml(book(old)).slice(0, 60)));
assert.strictEqual(got.note, "The formulas give B4 = 57.5, D4 = 9957.5, D2 = 6720, D3 = 3237.5. New cells beside the user's got the same look as their neighbours (4).");
// bold copied from the neighbour and its colour forgotten: the whole look; a number format or a font of its own: left alone
const top = old[0].replace(/ s="1"/g, ' s="4"'), part = S.finish(book([top + '<c r="D1" s="1" t="s"><v>5</v></c>', old[1] + '<c r="D2" s="5"><f>B2*168</f><v></v></c>', old[2]]), [book([top, ...old.slice(1)])]), px = xml(part.buffer);
assert(px.includes('<c r="D1" s="4" t="s">') && px.includes('<c r="D2" s="5"><f>B2*168</f><v>6720</v></c>'), px);
for (const [look, want] of [[6, 4], [7, 7]]) assert(xml((S.finish(book([top + `<c r="D1" s="${look}" t="s"><v>5</v></c>`, old[1] + '<c r="D2"><f>B2*2</f><v/></c>', old[2]]), [book([top, ...old.slice(1)])])).buffer).includes(`<c r="D1" s="${want}" t="s">`), 'Font(bold=True) is less than the heading, a red one is not');
const plain = S.finish(book(made), []); assert(xml(plain.buffer).includes('<c r="D1" t="s"><v>5</v></c>') && !/look/.test(plain.note), 'a file of its own keeps its own look');
assert.strictEqual(S.finish(got.buffer, [mine]), null, 'done once'); assert(!S.finish(mine, [mine]).note);
const st = unzip(got.buffer).text('xl/styles.xml'); assert(st.includes('<font><b val="1"/><sz val="11"/><name val="Calibri"/></font>') && st.includes('<font><name val="Calibri"/><b val="1"/><sz val="11"/></font>'), 'only bold: the name and size of the workbook');
const bad = S.finish(book([old[0], old[1] + '<c r="D2"><f>A2*2</f><v></v></c>']), []); assert(/Excel will show an error: D2, A2 is text, not a number\. Mend that in the file\./.test(bad.note));
assert.strictEqual(S.finish(book(made, [['_xmlsignatures/sig1.xml', '<x/>']]), [mine]), null, 'a signed file is not touched'); { const r = S.finish(Buffer.from('not a workbook, only text')); assert(r.buffer === null && /broken/.test(r.note), 'told, and left as it is'); }

const T = L('longtable').short, day = (n, f = i => i * 1.5) => 'date,shop,amount\n' + Array.from({ length: n }, (_, i) => `2026-01-${i + 1},North,${f(i + 1)}`).join('\n') + '\n';
assert.strictEqual(T('a.csv', day(40)), null, 'a short one is shown whole'); const s = T('a.csv', day(60, i => (i === 27 ? '"310,50"' : i === 40 ? '' : i * 1.5)));
assert(/^date,shop,amount\n2026-01-1,North,1\.5\n[\s\S]*2026-01-11,North,16\.5\n\(… 48 more rows, only in the saved file: work with that\. Unlike the others among them: line 28: 2026-01-27,North,"310,50" \| line 41: 2026-01-40,North,\. The last one:\)\n2026-01-60,North,90$/.test(s), s);
assert(/ 48 more rows/.test(T('a.csv', day(60).replace(/,/g, ';').replace(/\./g, ',')))); assert(/ 48 more rows/.test(T('a.TSV', day(60).replace(/,/g, '\t'))));
assert.strictEqual(T('a.csv', 'who,said\n' + 'Ada,It was a long day and I would like to say more about it\n'.repeat(60)), null, 'something to read'); assert.strictEqual(T('a.txt', day(60)), null); assert.strictEqual(T('a.csv', 'a,b\n"open,1\n' + '1,2\n'.repeat(60)), null);
const wb = `## Sheet: One\n${day(60).trim()}\n\n## Sheet: Two\na,b\n1,2 [=A1]\n\n(Cells with formulas show the last calculated value followed by [=FORMULA].)`, w = T('b.xlsx', wb);
assert(/^## Sheet: One\ndate[\s\S]* 48 more rows[\s\S]*2026-01-60,North,90\n\n## Sheet: Two\na,b\n1,2 \[=A1\]\n\n\(Cells with/.test(w), w); assert.strictEqual(T('b.xlsx', '[doc:0123456789ab] ' + wb), null);
console.log('T203 SHEETS AND LONG TABLES PASSED');
// 2.204: the same for a workbook that a command on this computer saved; one that was there already is left alone
if (process.platform === 'linux') (async () => {
  const fs = require('node:fs'), path = require('node:path'), T = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 't204-')), at = n => path.join(T, n);
  fs.writeFileSync(at('new.bin'), book(made)); fs.writeFileSync(at('before.xlsx'), book(made)); fs.utimesSync(at('before.xlsx'), 1e9, 1e9);
  const pc = L('computer').make({ dataDir: at('data') }).forChat('c', { said: 'add the pay' }), a = { command: `cd ${T} && cp new.bin pay.xlsx` };
  pc.allow('run_command', a, await pc.question('run_command', a)); const r = await pc.execute('run_command', a);
  assert(r.ok && /\[pay\.xlsx: The formulas give .*D2 = 6720/.test(r.text), r.text); assert(xml(fs.readFileSync(at('pay.xlsx'))).includes('<f>B2*168</f><v>6720</v>'));
  assert(xml(fs.readFileSync(at('before.xlsx'))).includes('<f>B2*168</f><v></v>')); fs.rmSync(T, { recursive: true, force: true }); console.log('T204 WORKBOOKS OF A COMMAND PASSED');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
