// Thirty harder questions with one right answer each, in two packs of 15 (questions.js asks them: SET=questions2 PACK=1 or 2). Every key is worked out here by trying all cases.
'use strict';
const perms = a => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
const only = (name, list) => { if (list.length !== 1) throw new Error(`${name}: ${list.length} answers ${list.slice(0, 5).join(' ')}`); return list[0]; };
const Q = [], add = (id, text, key, near) => Q.push([id, text, key, near]);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), digits = n => String(n).split('').map(Number), total = a => a.reduce((x, y) => x + y, 0);

// 1 counting numbers
add('count1', 'How many whole numbers from 1000 to 9999 have digits that add up to exactly 12 and contain no zero?', range(1000, 9999).filter(n => total(digits(n)) === 12 && !digits(n).includes(0)).length);
add('count2', 'How many four-digit numbers (1000 to 9999) have exactly two different digits, for example 7377 or 4400?', range(1000, 9999).filter(n => new Set(digits(n)).size === 2).length);
add('count3', 'How many whole numbers from 1 to 2000 are divisible by 6 or by 10, but not by 15?', range(1, 2000).filter(n => (n % 6 === 0 || n % 10 === 0) && n % 15).length);
// 2 orders
const order = (letters, ok) => only('order', perms(letters.split('')).filter(p => ok(x => p.indexOf(x) + 1)).map(p => p.join('')));
add('order1', 'Six people A, B, C, D, E and F stand in a queue, places 1 to 6. A stands directly before D. B is neither first nor last. C stands somewhere before B. E stands exactly three places before F. D stands somewhere before C. Write the queue from place 1 to 6 as six letters without spaces.', order('ABCDEF', s => s('D') === s('A') + 1 && s('B') !== 1 && s('B') !== 6 && s('C') < s('B') && s('F') - s('E') === 3 && s('D') < s('C')));
add('order2', 'Six books A, B, C, D, E and F stand on a shelf, places 1 to 6 from the left. The places of A and B differ by exactly 3. C has an even place. D is somewhere to the left of A. F is directly to the right of E. F is somewhere to the right of B. C is somewhere to the right of E. Write the shelf from left to right as six letters without spaces.', order('ABCDEF', s => Math.abs(s('A') - s('B')) === 3 && s('C') % 2 === 0 && s('D') < s('A') && s('F') === s('E') + 1 && s('F') > s('B') && s('C') > s('E')));
add('order3', 'Six jobs A, B, C, D, E and F are done one after the other, places 1 to 6. D comes directly after A. C comes somewhere before B. The places of E and F differ by exactly 3. E comes somewhere before A. F is not number 5. C is neither number 1 nor number 2. Write the order as six letters without spaces.', order('ABCDEF', s => s('D') === s('A') + 1 && s('C') < s('B') && Math.abs(s('F') - s('E')) === 3 && s('E') < s('A') && s('F') !== 5 && s('C') > 2));
// 3 programs, worked out by the same steps in JavaScript
const PY = [
  ['x, y = 7, 3\nfor i in range(1, 11):\n    if (x + i) % 3 == 0:\n        x, y = y + i, x\n    else:\n        y += x % 4\nprint(x * 100 + y)', () => { let x = 7, y = 3; for (let i = 1; i < 11; i++) { if ((x + i) % 3 === 0) [x, y] = [y + i, x]; else y += x % 4; } return x * 100 + y; }],
  ['s = [5, 2, 8, 1, 9, 4]\nfor k in range(4):\n    a = s.pop(k % len(s))\n    s.insert((a * 2 + k) % (len(s) + 1), a + k)\nprint(sum((i + 1) * v for i, v in enumerate(s)))', () => { const s = [5, 2, 8, 1, 9, 4]; for (let k = 0; k < 4; k++) { const a = s.splice(k % s.length, 1)[0]; s.splice((a * 2 + k) % (s.length + 1), 0, a + k); } return total(s.map((v, i) => (i + 1) * v)); }],
  ['def f(n):\n    if n < 3:\n        return n + 1\n    return f(n - 1) + 2 * f(n - 3) - n % 2\n\nprint(f(10))', () => { const f = n => (n < 3 ? n + 1 : f(n - 1) + 2 * f(n - 3) - n % 2); return f(10); }],
];
PY.forEach(([code, f], i) => add(`code${i + 1}`, `What does this Python program print?\n\n${code}`, f()));
// 4 long tables
const sites = ['Malmo', 'Lund', 'Ystad', 'Kalmar', 'Visby'], goods = ['bolts', 'paint', 'cable', 'glue'];
const rows = (n, a, b) => Array.from({ length: n }, (_, i) => [`2026-${String(1 + i * a % 12).padStart(2, '0')}-${String(1 + i * 5 % 27).padStart(2, '0')}`, sites[i * b % 5], goods[(i * 3 + (i >> 2)) % 4], 100 + i * 137 % 890]);
const list = r => r.map(x => x.join(', ')).join('\n'), T1 = rows(60, 5, 7), T2 = rows(60, 7, 3), T3 = rows(60, 11, 9);
add('table1', `Deliveries (date, site, goods, amount):\n${list(T1)}\n\nWhat is the total amount of paint and glue together delivered to Malmo and Visby in the first half of the year (January to June)?`, total(T1.filter(r => /paint|glue/.test(r[2]) && /Malmo|Visby/.test(r[1]) && r[0] < '2026-07').map(r => r[3])));
add('table2', `Deliveries (date, site, goods, amount):\n${list(T2)}\n\nHow many deliveries have an amount above 500 and are neither cable nor to Kalmar?`, T2.filter(r => r[3] > 500 && r[2] !== 'cable' && r[1] !== 'Kalmar').length);
const by = Object.fromEntries(sites.map(x => [x, total(T3.filter(r => r[1] === x && r[2] === 'bolts').map(r => r[3]))])), rank = Object.values(by).sort((a, b) => b - a); if (rank[0] === rank[1]) throw new Error('two sites lead');
add('table3', `Deliveries (date, site, goods, amount):\n${list(T3)}\n\nWhich site got the most bolts in all, and how much? Answer with the amount only.`, rank[0]);
// 5 volumes and weights
const PI = Math.PI;
add('shape1', 'A plate is 80 x 50 x 8 mm. It has four round through holes of 6 mm diameter, and one through slot with round ends, 10 mm wide and 30 mm long over all. None of them touch. What is its volume in cubic millimetres, with one decimal?', (80 * 50 - 4 * PI * 9 - (20 * 10 + PI * 25)) * 8, 0.11);
add('shape2', 'A steel pipe has an outer diameter of 40 mm, an inner diameter of 34 mm and is 120 mm long. At one end, within that length, it has a flange of 80 mm diameter and 6 mm thickness with six 9 mm bolt holes; the bore goes through the flange too. Steel weighs 7.85 g per cubic centimetre. What does the part weigh in grams, with one decimal?', (PI / 4 * ((40 ** 2 - 34 ** 2) * 114 + (80 ** 2 - 34 ** 2 - 6 * 81) * 6)) / 1000 * 7.85, 0.11);
add('shape3', 'A block is 12 x 12 x 40 mm. Two round holes of 4 mm diameter go right through its 12 mm sides, one along x and one along y; their axes cross at right angles in the middle. What volume is left, in cubic millimetres, with one decimal?', 12 * 12 * 40 - 2 * PI * 4 * 12 + 16 / 3 * 8, 0.11);
// 6 money
let a = 0; for (let y = 1; y <= 8; y++) a = (a + 12000) * 1.04; add('money1', 'I put 12,000 kr into an account at the start of each year for 8 years. The account gives 4 % interest at the end of each year on everything in it. How much is there at the end of the 8th year, rounded to whole kronor?', Math.round(a), 1);
let b = 240000, m = 0; while (b > 0) { b = b * 1.004 - 4000; m++; } add('money2', 'A loan of 240,000 kr has 4.8 % yearly interest, charged as 0.4 % each month on what is left. After each month\'s interest I pay 4,000 kr (the last payment is smaller). How many payments does it take until the loan is paid?', m);
add('money3', 'A shop raises a price by 20 %, later lowers the new price by 15 %, and then takes off another 35 kr. The price is now 1,087 kr including 25 % VAT. What was the first price without VAT, in kronor with two decimals?', (1087 + 35) / 0.85 / 1.2 / 1.25, 0.011);
// 7 calendar
const day = 864e5, date = s => Date.parse(s), all = (x, y) => range(0, (date(y) - date(x)) / day).map(i => new Date(date(x) + i * day));
add('dates1', 'How many working days (Monday to Friday) are there from 9 February 2026 to 17 July 2026, both days counted, if 3 April, 6 April, 1 May and 14 May 2026 are days off?', all('2026-02-09', '2026-07-17').filter(d => d.getUTCDay() % 6 && !['2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14'].includes(d.toISOString().slice(0, 10))).length);
add('dates2', 'How many times is the 13th of a month a Friday in the years 2026 to 2030, both years counted?', all('2026-01-01', '2030-12-31').filter(d => d.getUTCDate() === 13 && d.getUTCDay() === 5).length);
add('dates3', 'A machine is serviced every 45 days. The first service was on 20 January 2026. How many services, the first one counted, take place up to and including 31 December 2027?', Math.floor((date('2027-12-31') - date('2026-01-20')) / day / 45) + 1);
// 8 who tells the truth
const names = ['Ann', 'Bob', 'Cid', 'Dee', 'Eve'], truth = (n, f) => only('truth', range(0, 2 ** n - 1).map(k => range(0, n - 1).map(i => !!(k >> i & 1))).filter(t => f(...t).every((s, i) => s === t[i])).map(t => t.filter(Boolean).length === 0 ? 'NONE' : t.map((v, i) => (v ? names[i][0] : '')).join('')));
const T = 'Each person always tells the truth or always lies.', END = 'Who tells the truth? Answer with the first letters of their names in alphabetical order, without spaces.';
add('truth1', `${T} Ann says: "Bob lies." Bob says: "Cid and Dee are of the same kind." Cid says: "Ann tells the truth." Dee says: "Exactly two of us four tell the truth." ${END}`, truth(4, (a, b, c, d) => [!b, c === d, a, [a, b, c, d].filter(Boolean).length === 2]));
add('truth2', `${T} Ann says: "Cid lies or Eve lies." Bob says: "Ann and Dee both tell the truth." Cid says: "Exactly three of us five tell the truth." Dee says: "Bob lies." Eve says: "Cid and Dee are of the same kind." ${END}`, truth(5, (a, b, c, d, e) => [!c || !e, a && d, [a, b, c, d, e].filter(Boolean).length === 3, !b, c === d]));
add('truth3', `${T} Ann says: "Exactly two of us five tell the truth." Bob says: "Ann lies." Cid says: "Bob and Eve are of different kinds." Dee says: "Cid lies." Eve says: "At least one of Ann and Dee tells the truth." ${END}`, truth(5, (a, b, c, d, e) => [[a, b, c, d, e].filter(Boolean).length === 2, !a, b !== e, !c, a || d]));
// 9 dice and cards
const dice = n => (n ? dice(n - 1).flatMap(d => range(1, 6).map(x => [...d, x])) : [[]]);
add('dice1', 'Four ordinary dice of different colours are thrown. In how many of the 1296 outcomes is the sum exactly 15?', dice(4).filter(d => total(d) === 15).length);
add('dice2', 'Four ordinary dice of different colours are thrown. In how many of the 1296 outcomes do exactly two dice show the same number and the other two show two other, different numbers?', dice(4).filter(d => new Set(d).size === 3).length);
add('dice3', 'Three ordinary dice of different colours are thrown. In how many of the 216 outcomes is the highest number exactly twice the lowest number?', dice(3).filter(d => Math.max(...d) === 2 * Math.min(...d)).length);
// 10 ways
const closed = new Set(['2,1', '1,3', '3,3', '4,2']), ways = (x, y) => (x < 0 || y < 0 || closed.has(`${x},${y}`) ? 0 : x + y === 0 ? 1 : ways(x - 1, y) + ways(x, y - 1));
add('ways1', 'On a grid you go from (0,0) to (6,5), each step one to the right (x + 1) or one up (y + 1). The points (2,1), (1,3), (3,3) and (4,2) are closed. How many different ways are there?', ways(6, 5));
const coins = (v, c) => (v === 0 ? 1 : v < 0 || !c.length ? 0 : coins(v - c[0], c) + coins(v, c.slice(1)));
add('ways2', 'In how many ways can 60 kr be paid with coins of 1, 5, 10 and 20 kr, when only the number of each coin counts and any number of each may be used?', coins(60, [20, 10, 5, 1]));
const need = { A: [3, ''], B: [5, 'A'], C: [4, 'A'], D: [6, 'B'], E: [2, 'BC'], F: [7, 'C'], G: [4, 'DE'], H: [3, 'EF'], I: [2, 'GH'] }, done = t => need[t][0] + Math.max(0, ...[...need[t][1]].map(done));
add('ways3', `Tasks with their days and what must be finished first: ${Object.entries(need).map(([t, [d, n]]) => `${t} ${d} days${n ? ` (after ${n.split('').join(' and ')})` : ''}`).join(', ')}. Tasks may run at the same time. What is the least number of days for everything?`, done('I'));
if (Q.length !== 30) throw new Error(`${Q.length} questions`);
module.exports = { Q, pack: n => Q.filter((_, i) => i % 2 === n - 1) };
