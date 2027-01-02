// 2.203: what the formulas of a new workbook come to (lib/formulas.js), in the file and told to the model.
const assert = require('node:assert'), { calculator } = require('../app/core/lib/formulas'), office = require('../app/core/lib/office');
const num = v => (typeof v === 'number' ? v : null);
const one = (f, rows = [[2, 3, 'x'], [4, 0.5]]) => calculator([{ name: 'A', rows: [...rows, [f]] }, { name: 'My sheet', rows: [[7]] }], num)(0, rows.length, 0);
for (const [f, want] of [['=A1+B1*A2', 14], ['=(A1+B1)*A2', 20], ['=-A1^2', 4], ['=A2/B2', 8], ['=SUM(A1:B2)', 9.5], ['=sum(A1:B1; 10%)', 5.1], ['=AVERAGE(A1:C2)', 2.375], ['=MIN(A1:B2)', 0.5], ['=MAX(A1,9)', 9], ['=COUNT(A1:C2)', 4],
  ['=PRODUCT(A1:B1)', 6], ['=ROUND(2.675*A1,1)', 5.4], ['=ROUND(1.005,2)', 1.01], ['=ABS(A1-B1)', 1], ["='My sheet'!A1*2", 14], ['=$A$1+Z99', 2], ['=1.1+2.2', 3.3], 
  ['=IF(A1>1,1,2)', null], ['=SUM(B:B)', 3.5], ["=SUM('My sheet'!A1:'My sheet'!A3)", 7], ["=SUM('My sheet'!A1:A3)", 7], ["=SUM('My sheet'!A1:A!B2)", null], ['=VLOOKUP(A1,A1:B2,2)', null], ['=A1&"x"', null], ['=Other!A1', null], ['=', null], ['=A1+', null]]) { const got = one(f); assert(got && got.error ? false : got === want, `${f}: ${JSON.stringify(got)}`); }
for (const [f, why] of [['=A1/0', /zero/], ['=A1+C1', /C1 is text/], ['=A3+1', /itself/], ['=SUM(A1:A3)', /itself/], ['=SUM(A:A)', /itself/], ['=AVERAGE(C1:C1)', /zero/]]) assert(why.test((one(f) || {}).error), f + JSON.stringify(one(f)));
const long = calculator([{ rows: Array.from({ length: 5000 }, (_, i) => [i ? `=A${i}+1` : 1]) }], num); assert.doesNotThrow(() => long(0, 4999, 0));
const t0 = Date.now(), wide = calculator([{ rows: Array.from({ length: 3000 }, (_, i) => [i, `=SUM(A1:A${i + 1})`]) }], num); for (let i = 0; i < 3000; i++) wide(0, i, 1); assert(Date.now() - t0 < 5000, 'a long list stays quick');
// The seen case: the sum the model got wrong in its head.
const r = office.build({ path: 'h.xlsx', sheets: [{ rows: [['Name', 'Hours', 'Rate', 'Pay'], ['Ada', 32, 210, '=B2*C2'], ['Bo', 17.5, 185, '=B3*C3'], ['Cleo', 40, 240, '=B4*C4'], ['Dan', 8, '185', '=B5*C5'], ['Total', '=SUM(B2:B5)', '', '=SUM(D2:D5)']] }] });
assert(/The formulas give B6 = 97\.5 \(Total = SUM\(\[Ada … Dan\]\)\), D6 = 21037\.5, D2 = 6720, D3 = 3237\.5/.test(r.note), r.note);
const xml = require('../app/core/lib/docs').unzip(r.buffer).text('xl/worksheets/sheet1.xml'); assert(xml.includes('<f>SUM(D2:D5)</f><v>21037.5</v>') && xml.includes('<f>B2*C2</f><v>6720</v>'));
assert(/Excel will show an error: B2, A1 is text/.test(office.build({ path: 'h.xlsx', sheets: [{ header: false, rows: [['a', 1], [2, '=A1*2']] }] }).note));
assert.strictEqual(office.build({ path: 'h.xlsx', sheets: [{ rows: [['a', 'b'], [2, 3]] }] }).note, '');
for (const [markdown, told] of [['The empty amount in May is left out.', true], ['# Sales\n\n| a | b |\n|---|---|\n| 2 | 3 |', false], ['', false]]) assert.strictEqual(/not the text in "markdown"/.test(office.build({ path: 'h.xlsx', markdown, sheets: [{ rows: [['a', 'b'], [2, 3]] }] }).note), told);
const two = office.build({ path: 'h.xlsx', sheets: [{ name: 'In', rows: [['p'], ['12.5%'], ['2026-12-31']] }, { name: 'Out', rows: [['q'], ['=In!A2*200']] }] }); assert(/Out!A2 = 25\b/.test(two.note), two.note);
console.log('T203 FORMULAS PASSED');
