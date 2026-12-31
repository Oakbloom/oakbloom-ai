// 2.216: the note after a workbook says each formula with the names of the rows it takes, so a row counted wrong is seen (2 of 12 budgets were wrong).
const assert = require('assert'), { build } = require('../app/core/lib/office');
const note = async rows => (await build({ path: 'b.xlsx', sheets: [{ name: 'A', rows }] })).note || '';
(async () => {
  let n = await note([['Item', 'Amount'], ['Income', 32000], ['', ''], ['Expenses', ''], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['', ''], ['Savings', '=B2*10%'], ['', ''], ['Total expenses', '=SUM(B5:B7)+B10'], ['Remaining', '=B2-B12']]);
  assert(/WITHOUT Phone 399 in the next row/.test(n) && /Remaining = \[Income\]-\[Total expenses\]/.test(n), n);
  n = await note([['Monthly budget', '', ''], ['Item', 'Type', 'Amount'], ['Income', 'Income', 32000], ['Rent', 'Expense', 11500], ['Savings', 'Expense', '=0.1*C4']]);
  assert(/Savings = 0\.1\*\[Rent\]/.test(n), n);
  n = await note([['Fixed', ''], ['Rent', 10], ['Phone', 5], ['Sum fixed', '=SUM(B2:B3)'], ['Food', 7], ['Sum other', '=SUM(B5:B5)'], ['All', '=B4+B6']]);
  assert(!/WITHOUT/.test(n), 'subtotals are right: ' + n);
  n = await note([['Month', 'Oslo', 'Bergen'], ['Jan', 1, 2], ['Feb', 3, 4], ['Total', '=SUM(B2:B3)', '=SUM(C2:C3)']]);
  assert.strictEqual(n.split('Total = SUM').length, 2, 'said once: ' + n);
  n = await note([['Name', 'Hours', 'Pay', 'Sum'], ['Ada', 2, 3, '=B2*C2']]);
  assert(/D2 = 6\./.test(n) && !/Check that/.test(n), 'a sum in its own row needs no names: ' + n);
  n = await note([['n', 'x'], ...Array.from({ length: 60 }, (_, i) => ['r' + i, i]), ['Total', '=SUM(B2:B61)']]);
  assert(!/\[r0/.test(n), 'a long table stays short: ' + n);
  console.log('row names in the workbook note: 6 passed');
})().catch(e => { console.error(e); process.exit(1); });
