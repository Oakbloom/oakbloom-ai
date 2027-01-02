// 2.224: the finished answer and the made files against what was really worked out (lib/sums.js, lib/proof.js, office.js). What is right must
// never be touched: most of this test is right answers in many ways of writing.  node test-setup/t257_proof_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sums = require('../app/core/lib/sums'), proof = require('../app/core/lib/proof'), office = require('../app/core/lib/office'), sheet = require('../app/core/lib/sheetfix'), agent = require('../app/core/lib/agent'), { makeTools } = require('../app/core/lib/tools');

// ---------- worked-out sums ----------
const RIGHT = `17.5% of 2,480 = 434
12 % av 915 = 109,80 kr
434 + 109.80 = **543.80**
- 5 × 3 = 15
Step 2 - 5 × 3 = 15
90 min / 60 = 1.5 h
60 mm × 40 mm = 2400 mm²
100 g × 4 = 0.4 kg
1/3 = 0.33
2/3 × 100 = 66.7%
45 / 60 = 75%
3.33 × 3 = 10
1 234 × 10 = 12 340
1.234 × 10 = 12.340
32000 - 11500 - 4800 - 2300 - 399 - 3200 = 9801
32,000 − 22,199 = 9,801 kr
\\(5 \\times 4 = 20\\)
$$\\frac{10}{4} = 2.5$$
x + 2 + 3 = 7
2x + 3 = 7
1.05^12 = 1.7959
5² + 12² = 169
10 x 10 x 50 mm = 5 cm³
9:30 + 45 min = 10:15
17 % 5 = 2
10 + 5 = 3 (mod 12)
3 dl × 2.5 = 7.5 dl
1,249.50 + 99 = 1,348.50
1 249,50 + 99 = 1 348,50
200 + 10% = 220
200 - 25% = 150
(2 + 3) × 4 = 20
2 + 3 × 4 = 2 + 12 = 14
B2 + B3 = 15
5 people × 25 kr = 125 kr
365 × 24 = 8,760 hours
6 × 9 ≈ 50
1000 / 7 ≈ 143
7.5 / 2.37 ≈ 3.2 cups
π × 5² = 78.5
12 months × 300 = 3600 kr
1 + 1 = 2. 2 + 2 = 4. 
Total = 15 + 20 = 35
3 eggs × 2.5 = 7.5 eggs
0,5 tsk × 2,5 = 1,25 tsk
2 h + 30 min = 2.5 h
1/2 + 1/4 = 3/4
8 450 × 12 = 101 400 kr
-5 + 3 = -2
10 / 3 = 3
100 × 1.25 = 125 (i.e. 25 % more)
2^10 = 1024
5 - 2 - 1 = 2
40 h × 168 kr/h = 6 720 kr
"2 + 2 = 5" is wrong
8 × 2 + 4 = 20 points
2026 + 1 = 2027
| 3 × 45 = 135 | 2 |`.split('\n');
for (const l of RIGHT) assert.deepEqual(sums.equations(l), [], l);
for (const [l, right] of [['17.5% of 2,480 = 424','434'],['3 × 45 kr = 125 kr','135'],['434 + 109.80 = **534.80**','543.80'],['32,000 − 22,199 = 9,800 kr','9,801'],['32000 - 11500 - 4800 - 2300 - 399 - 3200 = 9800','9801'],['7 × 8 = 54','56'],['8 450 × 12 = 101 300 kr','101 400'],['\\(5 \\times 4 = 25\\)','20'],['12 % av 915 = 110,80 kr','109,80'],['2 + 3 × 4 = 2 + 12 = 15','14'],['- Food: 4 × 1,200 = 4,600 kr','4,800'],['40 h × 168 kr/h = 6 270 kr','6 720'],['1000 / 7 ≈ 163','142.86']]) { const [e] = sums.equations(l); assert(e, l); assert.equal(e.right, right, l); }

// ---------- days ----------
assert.deepEqual(sums.weekdays('Friday 14 January 2027, Thursday, January 14, 2027, fredagen den 14 januari 2027, 2027-06-25 (Thursday), 25 June 2027 is a Friday. Monday 31 February 2027').map(d => `${d.was}>${d.now}`), ['Friday>Thursday', 'fredag>torsdag', 'Thursday>Friday']);

// ---------- tables ----------
const TABLES = [`| Item | Qty | Price | Amount |
|---|---|---|---|
| A | 2 | 1,200 kr | 2,400 kr |
| B | 3 | 99.50 kr | 298.50 kr |
| **Total** | | | **2,698.50 kr** |`,`| Post | kr |
|---|---|
| Inkomst | 32 000 |
| Hyra | 11 500 |
| Mat | 4 800 |
| Bil | 2 300 |
| Totalt | 18 600 |`,`| Person | Timmar | Timlön | Lön |
|---|---|---|---|
| Ada | 40 | 168 | 6 720 |
| Bo | 18,5 | 175 | 3 237,50 |
| Summa | 58,5 | | 9 957,50 |`,`| Q | A | Share |
|---|---|---|
| x | 10 | 33.3 % |
| y | 20 | 66.7 % |
| Total | 30 | 100 % |`,`| Artikel | Belopp |
|---|---|
| A | 1 000 |
| B | 2 000 |
| Delsumma | 3 000 |
| Moms 25 % | 750 |
| Totalt | 3 750 |`];
for (const t of TABLES) { assert.deepEqual(proof.tableFaults(t), [], t); assert.equal(proof.inDocument(t).text, t); }
const fault = (t, was, now) => { const x = t.replace(was, now); assert.notEqual(x, t); const r = proof.inDocument(x); assert.equal(r.text, t, `${now} is put right`); assert.match(r.note, /^Put right in the file: /); };
fault(TABLES[0], '2,698.50', '2,689.50'); fault(TABLES[1], '18 600', '18 500'); fault(TABLES[2], '3 237,50', '3 327,50');
const twice = proof.inDocument(TABLES[0].replace('2,698.50', '2,689.50') + '\n\nPay 2,689.50 kr before Friday.'); assert.match(twice.note, /^Check the table: .*2,698\.50.*same name/, 'said in two places: the model mends it'); assert(twice.text.includes('| **2,689.50 kr**'));

// ---------- workbooks ----------
const make = (rows, more) => { const r = office.build({ path: 'b.xlsx', sheets: [{ name: 'B', rows }], ...more }); const c = sheet.read(r.buffer).sheets[0].cells; return { note: r.note, buffer: r.buffer, at: ref => [c.get(ref).formula, c.get(ref).value] }; };
const BUDGET = (total, left) => [['Item', 'kr'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['Total expenses', total], ['Savings', 3200], ['Remaining', left]];
let b = make(BUDGET(19000, 9800)); assert.deepEqual([b.at('B7'), b.at('B9')], [['SUM(B3:B6)', 18999], ['B2-B7-B8', 9801]]); assert.match(b.note, /Put right in the file: B7 said 19000 .*B9 said 9800 /);
b = make(BUDGET(18999, 9801)); assert.deepEqual([b.at('B7'), b.at('B9')], [['SUM(B3:B6)', 18999], ['B2-B7-B8', 9801]]); assert(!/Put right/.test(b.note));
b = make(BUDGET(19000, 9800), { typedTotals: true }); assert.deepEqual([b.at('B7'), b.at('B9')], [[null, 19000], [null, 9800]], 'the user spoke of formulas: as typed');
b = make(BUDGET(15000, 13800)); assert.deepEqual(b.at('B7'), [null, 15000], 'far off is told, not changed'); assert.match(b.note, /Check the total/);
b = make(BUDGET(18999, 5000)); assert.deepEqual(b.at('B9'), [null, 5000], 'another number stays as it is');

b = make(BUDGET(25000, 3800)); assert.match(b.note, /add up to 18999 \(=SUM\(B3:B6\)\)/, 'the income is no cost');
b = make([['A', 'B'], [2, 3], ['=[A2]*B2', 1]]); assert.equal(b.at('A3')[0], 'A2*B2');
// a program's own workbook
const own = rows => (sheet.finish(office.makeXlsx([{ name: 'H', rows, asTyped: true }])) || {}).note || '', PAY = (h, p) => [['Name', 'Hours', 'Rate', 'Pay'], ['A', 40, 150, 6000], ['B', 37.5, 120, 4500], ['C', 10, 53.75, 537.5], ['Total', h, null, p]];
assert.equal(own(PAY(87.5, 11037.5)), ''); assert.match(own(PAY(97.5, 21037.5)), /^Check the totals: B5 says 97\.5, .*87\.5.*D5 says 21037\.5, .*11037\.5/);
assert.match(own([['N', 'H'], ['A', '"=SUM(B3:B4)"'], ['B', 2]]), /^Written as text/);
assert.match(own([['N', 'H', 'R', 'Pay'], ['A', 32, 210, '=B2*C2'], ['B', 17.5, 185, '=B3*C3'], ['C', 40, 240, 9600], ['D', 8, 185, 1480], ['Total', 97.5, null, 11037.5]]), /D6 says 11037\.5, but the numbers above it add up to 21037\.5 \(=SUM\(D2:D5\)\)/, 'formulas over typed numbers are part of the sum');
const mixed = make([['N', 'H', 'Pay'], ['A', 32, '=B2*10'], ['B', 17.5, 50], ['C', 40, 60], ['Total', 89.5, 430]]); assert(!/Check the total/.test(mixed.note), 'not known: not told');
assert.match(own([['A', 'B', 'C'], [2, 3, '=[A2]*B2']]), /square brackets around a cell: C2 \(=\[A2\]\*B2\)/); assert.equal(own([['Item', 'Rest'], ['Table1', '=SUM(Table1[Cost])']]), '');
assert.match(own([['Item', 'kr'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Remaining', '=SUM(B3:B4)']]), /Check what is left: B5/);
assert.match(sheet.finish(live0().subarray(0, 300)).note, /broken/); function live0() { return office.makeXlsx([{ name: 'a', rows: [[1, 2]] }]); }
assert.match(sheet.finish(Buffer.alloc(0)).note, /broken/); assert.equal(own([['Month', 'Pay', 'Remaining debt (kr)'], [1, 100, 200], [2, 100, 100], [3, 100, 0], ['Total', 300, 0]]), '');
// conditions that fit no row
const sales = f => office.build({ path: 's.xlsx', sheets: [{ name: 'S', rows: [['Date', 'What', 'Kr'], ['2026-01-05', 'Tea', 100], ['2026-01-31', 'Coffee', 50], ['2026-02-02', 'tea pot', 70]] }, { name: 'M', rows: [['Month', 'Kr'], ['January', f]] }] }).note;
assert.match(sales('=SUMIFS(S!C:C,S!A:A,"2026-01-*")'), /M!B2 = 0.*finds no row: .*">="&DATE\(2026,1,1\) and "<"&DATE\(2026,2,1\)/s);
for (const [f, n] of [['=SUMIFS(S!C:C,S!A:A,">="&DATE(2026,1,1),S!A:A,"<"&DATE(2026,2,1))', 150], ['=SUMIF(S!B2:B4,"tea*",S!C2:C4)', 170], ['=COUNTIF(S!C2:C4,">60")', 2], ['=AVERAGEIF(S!B:B,"Tea",S!C:C)', 100], ['=SUMIF(S!B:B,"Milk",S!C:C)', 0]]) { const note = sales(f); assert.match(note, new RegExp(`M!B2 = ${n}\\b`), f); assert(!/finds no row/.test(note), f); }
assert(!/M!B2/.test(sales('=SUMIF(S!A:A,"Jan 2026",S!C:C)')), 'how Excel reads this depends on its language');

// ---------- the answer ----------
const user = (content, data = {}) => ({ role: 'user', content, data }), did = (name, args, content = 'ok', more = {}) => ({ role: 'tool', content, data: { ok: true, name, args, ...more } });
const live = make([['Item', 'kr'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['Savings', 3200], ['Costs', '=SUM(B3:B7)'], ['Left', '=B2-B8']]);
const ASK = user('Make a monthly budget in Excel: income 32000, rent 11500, food 4800, car 2300, phone 399, save 10%'), FILE = did('create_document', { path: 'b.xlsx' }, 'Created b.xlsx', { file: 'b.xlsx' });
const look = (text, rows = [ASK, FILE], books = [{ name: 'b.xlsx', buffer: live.buffer }]) => proof.check({ text, rows, books });
assert.equal(look('Costs 22,200 kr, left 9,800 kr.').text, 'Costs 22,199 kr, left 9,801 kr.');
for (const t of ['Costs 22,199 kr, left 9,801 kr.', 'Costs about 22,200 kr.', 'That is 117,612 kr a year.', 'Income 32,000, rent 11,500.', '```\n22200\n```']) { const r = look(t); assert.equal(r.text, t); assert.deepEqual([r.mended, r.wrong], [[], []], t); }
const typed = make(BUDGET(15000, 13800)); assert.equal(look('Left: 13,801 kr', [ASK, did('create_document', { path: 'b.xlsx' }, 'Check the total: B7 says 15000')], [{ name: 'b.xlsx', buffer: typed.buffer }]).text, 'Left: 13,801 kr', 'a typed number is no proof');
assert.equal(look('17.5% of 2,480 = 424', [user('What is 17.5% of 2,480?')], []).text, '17.5% of 2,480 = 434');
assert.equal(look('3 × 45 = 125. So 125 kr in all.', [user('3 tickets for 45 kr')], []).wrong.length, 1, 'stands in two places: the model writes it again');
assert.deepEqual(look('The letter is ready.', [user('a letter'), did('create_document', { path: 'l.docx', markdown: 'Dear [Landlord name],\n\n[Your address]' })], []).fill, [{ name: 'l.docx', holes: ['[Landlord name]', '[Your address]'] }]);
assert.equal(look('Fill in [Your address] first.', [user('a letter'), did('create_document', { path: 'l.docx', markdown: '[Your address]' })], []).fill, null);
const PAGE = [user('make a page'), did('write_file', { path: 'a.html' }), { role: 'assistant', content: 'Here.' }];
assert.equal(look("Done! I've changed the background to dark blue.", [...PAGE, user('make the background dark blue')], []).wrong.length, 1);
assert.equal(look("I've changed the background to dark blue.", [...PAGE, user('make the background dark blue'), did('edit_file', { path: 'a.html' })], []).wrong.length, 0);
assert.equal(look('I changed the colour because blue is calmer.', [...PAGE, user('why is it blue?')], []).wrong.length, 0);
const EN = 'I have made the budget for you. It shows that the costs are 22,199 kr a month and that you have 9,801 kr left when all of it is paid. You can change the numbers in the sheet, and the sums will follow by themselves when you do.';
const other = (ask, more, t = EN) => (proof.otherLanguage(t, [user(ask, more)]) || {}).to, SV_ASK = 'Gör en budget åt mig i Excel, jag har 32000 kr och det ska vara för en månad';
assert.equal(other(SV_ASK), 'English'); assert.equal(other(SV_ASK + ', på engelska'), undefined); assert.equal(other(SV_ASK, { files: [{ text: EN }] }), undefined); assert.equal(other(`Rätta det här och gör det bättre för mig:\n\n${EN}`), undefined); assert.equal(other('Make a budget for me and put it in Excel with the costs'), undefined);
assert.equal(other('What does "jag har inte tid att komma" mean in this text that I got from her?', {}, 'Det betyder att hon inte har tid att komma, och det är ett vanligt sätt att säga det på. Det kan också vara ett sätt att säga nej utan att det låter hårt, så att du inte ska bli ledsen för det som hon har skrivit till dig.'), 'Swedish');
assert.equal(other('What does "jag har inte tid att komma" mean?'), undefined);
const SLIPS = [['**Ljud返回 (ARC)**: kopplar ljudet tillbaka till förstärkaren', 'Ljud返回'], ['Lycka till med恢复 och krya på dig.', 'med恢复'], ['Du måste 检查 kedjan först, och sen hjulen.', '检查'], ['Man äter sockerbröd,部分 vispriga sorter till kaffet', '部分'], ['Nyckeln finns i flera märken (如 Jotun och Alcro)', '如'], ['M8 är "8毫米-gänga" och den används till nästan allt', '毫米'], ['En tvättad deg med brödиг yta och gott om salt i', 'brödиг']];
for (const [t, w] of SLIPS) assert.deepEqual(proof.foreignLetters(t), [w], t);
{ const t = `Hej Anna!\n\n- ${SLIPS[2][0]}\n- Olja den.\n\n${SLIPS[1][0]}`, p = proof.linesWith(t, proof.foreignLetters(t)); assert.equal(p.lines.length, 2);
  const line = w => p.lines.findIndex(l => l.includes(w)) + 1, reply = `${line('kedjan')}. Du måste kontrollera kedjan först, och sen hjulen.\n${line('Lycka')}. Lycka till med återhämtningen och krya på dig.`;
  assert.equal(proof.putLines(t, p.lines, reply).text, 'Hej Anna!\n\n- Du måste kontrollera kedjan först, och sen hjulen.\n- Olja den.\n\nLycka till med återhämtningen och krya på dig.');
  for (const bad of ['', 'Sure! Here it is.', '1. Något helt annat om katter och hundar här.\n2. Och mer om annat i världen.', `1. ${p.lines[0]}\n2. ${p.lines[1]}`]) assert.deepEqual([proof.putLines(t, p.lines, bad).text, proof.putLines(t, p.lines, bad).mended], [t, []], bad);
  const row = '|复杂 smaker & surdegs/caracter | Surdeg |', one = 'Säkerställ att allt sitter仍 och att hjulet snurrar fritt.'; assert.equal(proof.putLines(row, [row], 'Here is the line:\n\n1. | Komplexa smaker & surdegskaraktär | Surdeg |').text, '| Komplexa smaker & surdegskaraktär | Surdeg |');
  assert.equal(proof.putLines(one, [one], 'Säkerställ att allt sitter fast och att hjulet snurrar fritt.').text, 'Säkerställ att allt sitter fast och att hjulet snurrar fritt.'); }
for (const t of ['Tokyo (東京) is big and has many people in it.', 'The word is “спасибо”.', '- 東京: the capital', '| 東京 | 1 |', '```\n你好\n```', '東京は大きい。東京は。東京は。東京は。東京は。東京は。東京は']) assert.deepEqual(proof.foreignLetters(t), [], t);
assert.deepEqual(proof.foreignLetters('It says 你好 there, on the red sign by the door', '', 'the sign 你好'), []); assert.deepEqual(proof.foreignLetters('It says 你好 there, on the red sign by the door', 'How do I say hello in Chinese? What language is it'), []);
assert.match(proof.inDocument('Sam Holm\n\nBank address\n\nDear bank,').note, /^Left to fill in: "Bank address"/); for (const t of ['[Bank address]', '## Your address', '| Bank address | x |', 'Your address is Mill Lane 3', 'Name: Sam']) assert.equal(proof.inDocument(t).note, '', t);
{ const w = h => [...require('../app/core/lib/docs').unzip(office.build({ path: 'p.docx', markdown: h }).buffer).text('word/document.xml').matchAll(/<w:gridCol w:w="(\d+)"/g)].map(m => +m[1]), long = 'Lugn löpning i ett tempo där du kan prata, med uppvärmning och nedvarvning';
  const a = w(`| Dag | Datum | Pass | Mer |\n|---|---|---|---|\n| Måndag | 2027-01-11 | ${long} | ${long} |\n| Lördag | 2027-01-16 | ${long} | ${long} |`); assert(a[0] >= 1000 && Math.abs(a.reduce((x, y) => x + y) - 9070) < 5, 'a day is not broken in two: ' + a); }
{ const air = make([['Post', 'kr'], ['Lön', 32000], ['', ''], ['Hyra', 11500], ['Mat', 4800], ['Bil', 2300], ['Mobil', 399], ['Sparande', 3200], ['', ''], ['Totala utgifter', 22200], ['', ''], ['Kvar att spendera', 9800]]); assert.deepEqual([air.at('B10'), air.at('B12')], [['SUM(B4:B9)', 22199], ['B2-B10', 9801]], 'over an empty row');
  const m = make([['Month', 'Kr'], ['2026-01', 2568.25], ['2026-02', 2669.25], ['2026-03', 2937], ['2026-04', '=SUM(B2:B3)']]), tab = (...v) => `| Month | Sales |\n|---|---|\n${v.map((x, i) => `| 2026-0${i + 1} | ${x} |`).join('\n')}`, ab = t => look(t, [user('sum per month'), did('create_document', { path: 'm.xlsx' })], [{ name: 'm.xlsx', buffer: m.buffer }]);
  assert.match(ab(tab('2,568.25', '460.50', '0.00', '0.00')).wrong[0].tell, /2026-01 2568\.25, 2026-02 2669\.25, 2026-03 2937, 2026-04 5237\.5/);
  for (const t of [tab('2,568.25', '2,669.25', '2,937.00', '5,237.50'), tab('2 568 kr', '2 669 kr', '2 937 kr', '5 238 kr'), tab('10', '10', '9', '10')]) assert.deepEqual(ab(t).wrong, [], t); }
{ const P = 'Here it is:\n\n```python\nprint(0.175 * 2480 + 0.12 * 915)\n```\n\nThe result is 523.7.', c = (ask, rows = [], canRun = true) => proof.check({ text: P, rows: [user(ask), ...rows], books: [], canRun }).wrong.length;
  assert.equal(c('What is 17.5% of 2,480 plus 12% of 915?'), 1); assert.equal(c('What is 17.5% of 2,480 plus 12% of 915?', [did('run_python', { code: 'x' }, '543.8')]), 0); assert.equal(c('Write a python program for it'), 0); assert.equal(c('What is 17.5% of 2,480?', [], false), 0); }
{ const plan = wrong => { const rows = [['Month', 'Payment', 'Principal', 'Interest', 'Balance']]; let left = 1000; for (let i = 1; i <= 10; i++) { const z = +(left * 0.01).toFixed(2), y = +(105.58 - z).toFixed(2); left = +(left - y).toFixed(2); rows.push([i, 105.58, wrong ? y - 9 : y, z, left]); } return make(rows).note; };
  assert.match(plan(true), /The plan does not add up: in 10 of 10 rows the payment is not principal plus interest \(row 2: /); assert(!/add up/.test(plan(false)), plan(false));
  for (const air of [[], [[]], [[null, null], []]]) assert(!/Check the total/.test(make([['Item', 'Value'], ['Loan amount (kr)', 250000], ['Annual interest rate', 0.059], ['Loan term (years)', 5], ['Number of months', 60], ['Monthly payment (kr)', 4821.58], ...air, ['Total interest (kr)', 39295.05]]).note || ''), `facts, ${air.length} empty rows`);
  { let left = 1000; const rows = [['Month', 'Payment', 'Principal', 'Interest', 'Balance']]; for (let i = 1; i <= 12; i++) { left -= 105; rows.push([i, 106, 105, 1, left]); } assert.match(make(rows).note, /The plan does not add up: what is left goes below zero \(row 11: -50\)/); }
  { let left = 1000; const rows = [['Month', 'Payment', 'Interest', 'Principal Paid', 'Ending Balance']]; for (let i = 1; i <= 10; i++) { left -= 95; rows.push([i, 105, 10, 95, left]); } assert.match(make(rows).note, /the interest does not follow the debt \(row 11: /); }
  { let left = 1000; const rows = [['Payment no', 'Saldo början', 'Payment', 'Principal', 'Interest', 'Saldo slut']]; for (let i = 1; i <= 10; i++) { const z = +(left * 0.01).toFixed(2), y = +(105.58 - z).toFixed(2), was = left; left = +(left - y).toFixed(2); rows.push([i, was, 105.58, y, z, left]); } const n = make(rows).note; assert(!/add up/.test(n), n); }
  assert.match(make([['Item', 'kr'], ['Rent', 11500], ['Savings (15%)",4800],[', null]]).note, /Broken pieces of your call stand as text in A3/);
  assert.match(make([['Item', 'kr'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['Savings (10%)', 3200], ['Total Expenses', 21899], ['Leftover Amount', 10101]]).note, /B8 says 21899, but the numbers above it add up to 22199/);
  const minus = left => make([['Post', 'kr'], ['Lön', 32000], ['Hyra', -11500], ['Mat', -4800], ['Bil', -2300], ['Mobil', -399], ['Sparande', -3200], ['Kvar över', left]]); assert.match(minus(10801).note, /B8 says 10801, .* add up to 9801 \(=SUM\(B2:B7\)\)/); assert.deepEqual(minus(9801).at('B8'), ['SUM(B2:B7)', 9801]);
  assert.match(make([['Post', 'kr'], ['Lön', 32000], ['Hyra', -11500], ['Mat', -4800], ['Totalt', 10801]]).note, /add up to 15700 \(=SUM\(B2:B4\)\)/);
  const signed = total => make([['Item', 'kr'], ['Income', 32000], ['Rent', -11500], ['Food', -4800], ['Car', -2300], ['Phone', -399], ['Savings (10% of income)', -3200], ['', ''], ['Total expenses', total], ['Remaining', 9801]]).note;
  for (const t of [18999, 22199, -22199]) assert(!/Check the total/.test(signed(t)), signed(t)); assert.match(signed(21899), /B9 says 21899, .* add up to 22199 \(=-SUM\(B3:B7\)\)/);
  const goal = make([['Item', 'kr'], ['Income', 32000], ['Savings goal', 3200], ['', ''], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['Total Expenses', 19000], ['Remaining Balance', 9800]]); assert.deepEqual([goal.at('B9'), goal.at('B10')], [['SUM(B5:B8)', 18999], ['B2-B9-B3', 9801]]);
  assert.equal(look('Total Expenses 19,000 kr, **Remaining Balance 9,800 kr**.', [ASK, did('create_document', { path: 'b.xlsx', rows: [[19000], [9800]] }, goal.note)], [{ name: 'b.xlsx', buffer: goal.buffer }]).text, 'Total Expenses 18,999 kr, **Remaining Balance 9,801 kr**.'); }
for (const [md, n] of [['# A\n- one\n\n\\pagebreak\n\n# B\n- two', 2], ['# A\n- one\n\n\\pagebreak\n\n- two', 2]]) { const z = require('../app/core/lib/docs').unzip(office.build({ path: 'd.pptx', markdown: md }).buffer), l = z.names.filter(x => /slides\/slide\d+\.xml$/.test(x)); assert.equal(l.length, n); assert(!l.some(x => /pagebreak/.test(z.text(x)))); }
{ const T = (total, left) => `| Item | kr |\n|---|---|\n| Income | 32,000 |\n| Rent | 11,500 |\n| Food | 4,800 |\n| Car | 2,300 |\n| Phone | 399 |\n| Savings | 3,200 |\n| **Total** | **${total}** |\n| **Remaining** | **${left}** |`;
  assert.deepEqual(proof.tableFaults(T('22,199', '9,801')), []); const r = proof.inDocument(T('22,200', '9,800')); assert.equal(r.text, T('22,199', '9,801')); assert.match(r.note, /the income less the total gives 9,801/);
  const s = `| Item | kr |\n|---|---|\n| Income | 32,000 |\n| Rent | 11,500 |\n| Food | 4,800 |\n| Car | 2,300 |\n| Total | 18,600 |\n| Savings | 3,200 |\n| Left | 10,200 |`; assert.deepEqual(proof.tableFaults(s), []);
  assert.equal(proof.check({ text: T('22,200', '9,800'), rows: [user('a budget'), did('create_document', { path: 'b.pdf', markdown: T('22,200', '9,800') })], books: [] }).wrong.length, 1);
  assert.match(make([['Month', 'Pay'], [1, 10], [2, 10], ['...', '...'], [60, 10]]).note, /Rows are left out: row 4/); assert.match(proof.inDocument('| a | b |\n|---|---|\n| 1 | 2 |\n| ... | ... |\n| 9 | 2 |').note, /Rows are left out/); assert.equal(proof.inDocument('| a | b |\n|---|---|\n| 1 | and so on... |\n| | |').note, '');
  const bad = did('create_document', { path: 'p.xlsx' }, 'Created p.xlsx\nThe plan does not add up: in 28 of 60 rows the payment is not principal plus interest (row 2: 1 + 1 is not 3). Let one', { file: 'p.xlsx' }), good = did('run_python', { code: 'x' }, 'saved', { files: ['p.xlsx'] });
  const w = rows => proof.check({ text: 'The plan is ready.', rows: [user('a loan plan'), ...rows], books: [], canRun: true }).wrong; assert.match(w([bad])[0].tell, /28 of 60 rows .*openpyxl/); assert.deepEqual(w([bad, good]), []); }
const ZIP = [user('pack my pictures'), did('run_python', { code: 'x' }, 'saved pictures.zip')];
assert.deepEqual(proof.notThere('It is saved in **pictures.zip**.', ZIP), []); assert.deepEqual(proof.notThere('It is saved in **photos.zip**.', ZIP), ['photos.zip']); for (const t of ['Want me to save this as a separate copy (e.g. `l-foot-7.zip`)?', 'The part is made. Want me to also save this longer version under a separate name (e.g. `bracket-x63.zip`) so both are kept?', 'It is saved. Ska jag packa dem i **bilder.zip**?', 'Everything is saved here. Should I pack it as `all.zip`?']) assert.deepEqual(proof.notThere(t, ZIP), [], t);
assert.deepEqual(proof.notThere('You can save it as **photos.zip**.', ZIP), []);
const LEASE = 'Rent 8,450 kr, deposit 16,900 kr, 10 kg, 3 months, 2026-03-01';
assert.deepEqual(proof.lostNumbers(LEASE, 'Hyra 8 450 kr, deposition 16 400 kr, 10 kg, 2026-03-01', 'Translate this to Swedish'), ['16,900']);
assert.deepEqual(proof.lostNumbers(LEASE, 'Hyra 8 450 kr, deposition 16.900 kr, 10 kg, 2026-03-01', 'Translate this to Swedish'), []); assert.deepEqual(proof.lostNumbers(LEASE, 'Hyra 8 450 kr', 'Make a short summary in Swedish'), []);

// ---------- in a whole chat ----------
async function go(ask, steps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't257-')), rows = [{ id: 1, role: 'user', content: ask, data: {} }], seen = [], events = [], kept = new Map(); let id = 1, n = 0;
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
  const files = { writeBytes: async (p, x) => { kept.set(p, x); return p; }, readBytes: async p => kept.get(p), fileExists: async p => kept.has(p) }, tools = makeTools({ web: false, chatId: 'c', files });
  const llama = { streamChat: async o => { seen.push(o.messages); const s = steps[Math.min(n++, steps.length - 1)], calls = typeof s === 'string' ? [] : [{ id: `k${n}`, name: 'create_document', arguments: JSON.stringify(s) }]; return { content: typeof s === 'string' ? s : '', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {} }; } };
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null }); fs.rmSync(dir, { recursive: true, force: true });
  return { calls: n, answer: rows.filter(r => r.role === 'assistant').pop().content, kept, seen, events, rows };
}
(async () => {
  let r = await go('What are 3 tickets for 45 kr?', ['3 × 45 = 125, so you pay 125 kr.', '3 × 45 = 135, so you pay 135 kr.']);
  assert.equal(r.calls, 2); assert.equal(r.answer, '3 × 45 = 135, so you pay 135 kr.'); assert.match(r.seen[1].at(-1).content, /comes to 135/); assert(!r.rows.some(x => /125/.test(x.content)), 'the wrong one is not kept');
  r = await go('What are 3 tickets for 45 kr?', ['3 × 45 = 125, so you pay 125 kr.']); assert.equal(r.calls, 2, 'once, not for ever'); assert.match(r.answer, /\*Oakbloom: 3 × 45 = 125 does not hold: it comes to 135\.\*$/);
  r = await go('What are 3 tickets for 45 kr?', ['3 × 45 = 135 kr.']); assert.equal(r.calls, 1); assert.equal(r.answer, '3 × 45 = 135 kr.');
  r = await go('Skriv till chefen att jag är sjuk', [`Hej! Jag är sjuk idag.\n\n${SLIPS[1][0]}`, '1. Lycka till med återhämtningen och krya på dig.']); assert.equal(r.calls, 2);
  assert.equal(r.answer, 'Hej! Jag är sjuk idag.\n\nLycka till med återhämtningen och krya på dig.'); assert.equal(r.rows.filter(x => x.role === 'assistant').length, 1); assert(r.events.some(e => e.type === 'mended' && e.text === r.answer));
  // a document that goes in circles, and then counts its rows on and on: stopped, and asked for as a program
  { const rows = [{ id: 1, role: 'user', content: 'A payment plan in Excel', data: {} }], asked = []; let n = 0, id = 1, wrote = 0;
    const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null }, tools = makeTools({ web: false, chatId: 'c', files: { writeBytes: async p => p, readBytes: async () => null, fileExists: async () => false } });
    const llama = { streamChat: async o => { asked.push(o.messages.at(-1).content); if (++n > 2) return { content: 'I could not make it.', thinking: '', toolCalls: [], finishReason: 'stop', stats: {} };
      for (let i = 0; i < 4000; i++) { if (o.signal.aborted) throw new Error('aborted'); const text = n === 1 ? '["61",100,200,300],' : `["${i}",${i * 37 % 1009},${i * 91 % 3001}],`; if (n === 2) wrote += text.length; o.onEvent({ type: 'step', name: 'create_document', text }); } return { content: 'never stopped', thinking: '', toolCalls: [], stats: {} }; } };
    await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit() {}, dataUrl: null });
    assert.match(asked[1], /\(create_document\) repeated the same text/); assert(wrote > 20000 && wrote < 30000, 'stopped after ' + wrote); assert.match(asked[2], /\(create_document\)/); assert.equal(n, 3); }
  { const SV = 'Jag har gjort budgeten åt dig. Den visar att kostnaderna är 22,199 kr i månaden och att du har 9,801 kr kvar när allt är betalt. Du kan ändra siffrorna i bladet så följer summorna med av sig själva när du gör det.';
    for (const t of [SV, SV.replace('22,199', '22 199').replace('9,801', '9.801')]) assert.equal(proof.translated(EN, t, [user(SV_ASK)]).text, t); assert.match(proof.translated(`- ${EN}\n- ${EN}`, `- ${SV}\n- ${EN}`, [user(SV_ASK)]).why, /a line is as it was/);
    r = await go(SV_ASK, [EN, 'nej', SV]); assert.equal(r.calls, 3); assert.equal(r.answer, SV); r = await go(SV_ASK, [EN, SV]); assert.equal(r.calls, 2); assert.equal(r.answer, SV); assert.match(r.seen[1][0].content, /^Translate the text below to Swedish/); assert.equal(r.seen[1].length, 1);
    for (const bad of [EN, 'Jag kan inte.', SV.replace('9,801', '9,810')]) { r = await go(SV_ASK, [EN, bad]); assert.equal(r.answer, EN, 'a bad translation is not used'); } }
  // the workbook that was wrong is replaced
  const wrong = { path: 'budget.xlsx', sheets: [{ name: 'B', rows: BUDGET(15000, 13800) }] }, right = { path: 'budget-2027.xlsx', sheets: [{ name: 'B', rows: BUDGET('=SUM(B3:B6)', '=B2-B7-B8') }] };
  r = await go('Make a monthly budget in Excel', [wrong, right, 'The budget is in budget.xlsx: 9,801 is left.']); assert.match(r.rows.find(x => x.role === 'tool').content, /file again/);
  assert.deepEqual([...r.kept.keys()], ['budget.xlsx']); assert.match(r.rows.filter(x => x.role === 'tool').pop().content, /takes the place of the one that was wrong/); assert.equal(sheet.read(r.kept.get('budget.xlsx')).sheets[0].cells.get('B9').value, 9801);
  r = await go('Make an invoice in Word', [{ path: 'i.docx', markdown: TABLES[0].replace('2,698.50', '2,689.50') }, 'The invoice is ready.']); assert.match(r.rows.find(x => x.role === 'tool').content, /Put right in the file: Total/);
  console.log('t257 proof: all passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
