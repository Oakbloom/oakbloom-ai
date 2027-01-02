// Writes the files that the everyday jobs work on into a folder: node files.js FOLDER. Everything in them is made up.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
const office = require('../../app/core/lib/office');
const at = process.argv[2]; if (!at) throw new Error('node files.js FOLDER');
const put = (f, data) => { const p = path.join(at, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };
const doc = (f, a) => { const r = office.build({ path: f, ...a }); if (r.error) throw new Error(r.error); put(f, r.buffer); };

// A small program with one fault (a leap year) and one that its test does not show (an empty list).
put('project/dates.py', 'def days_in_month(year, month):\n    if month == 2:\n        return 29 if year % 4 == 0 else 28\n    return 30 if month in (4, 6, 9, 11) else 31\n\n\ndef average(numbers):\n    return sum(numbers) / len(numbers)\n');
put('project/test_dates.py', 'import unittest\nfrom dates import average, days_in_month\n\n\nclass Dates(unittest.TestCase):\n    def test_leap(self):\n        self.assertEqual(days_in_month(2024, 2), 29)\n        self.assertEqual(days_in_month(1900, 2), 28)\n        self.assertEqual(days_in_month(2000, 2), 29)\n\n    def test_average(self):\n        self.assertEqual(average([1, 2, 3]), 2)\n        self.assertEqual(average([]), 0)\n\n\nif __name__ == "__main__":\n    unittest.main()\n');

// Sales: 60 rows, two of them odd (a comma as decimal sign, an empty amount). The sums are worked out in jobs.py from the file.
let rows = 'date,shop,amount\n';
for (let i = 0; i < 60; i++) { const m = 1 + Math.floor(i / 10), d = 1 + (i * 7) % 28; rows += `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')},${['North', 'South', 'Harbour'][i % 3]},${i === 47 ? '' : i === 23 ? '"310,50"' : (90 + (i * 37) % 400 + 0.25 * (i % 4)).toFixed(2)}\n`; }
put('sales.csv', rows);
// The same as a workbook with real dates, as a shop's own program saves it.
doc('shop.xlsx', { sheets: [{ name: 'Sales', rows: rows.trim().split('\n').map((l, i) => { const c = l.replace(/"(\d+),(\d+)"/, '$1.$2').split(','); return i ? [c[0], c[1], c[2] ? Number(c[2]) : null] : c; }) }] });

doc('contract.pdf', { title: 'Rental agreement', markdown: '# Rental agreement\n\nBetween **Birch Property** (landlord) and **Sam Holm** (tenant), for the flat at 14 Mill Lane.\n\n## Rent\n\nThe rent is 8,450 kr a month, paid in advance by the last weekday of the month before. A late payment costs 60 kr.\n\n## Notice\n\nThe tenant may end the agreement with **three full calendar months\'** notice, in writing. The landlord must give nine months.\n\n## Deposit\n\nThe deposit is 16,900 kr and is paid back within 30 days after the keys are returned, less the cost of any damage.\n\n## Pets\n\nOne cat or one dog under 10 kg is allowed. Other animals need written permission.\n' });
doc('contract-new.pdf', { title: 'Rental agreement', markdown: '# Rental agreement\n\nBetween **Birch Property** (landlord) and **Sam Holm** (tenant), for the flat at 14 Mill Lane.\n\n## Rent\n\nThe rent is 8,790 kr a month, paid in advance by the last weekday of the month before. A late payment costs 60 kr.\n\n## Notice\n\nThe tenant may end the agreement with **three full calendar months\'** notice, in writing. The landlord must give six months.\n\n## Deposit\n\nThe deposit is 16,900 kr and is paid back within 30 days after the keys are returned, less the cost of any damage.\n\n## Pets\n\nNo animals are allowed.\n' });
// Customers: 12 rows, three of them there twice (once with other capitals and a space, once with another phone format, once the same).
put('customers.csv', 'name,email,phone\nLena Berg,lena.berg@example.com,070-123 45 67\nOmar Said,omar@example.com,0731112233\nLENA BERG ,Lena.Berg@example.com,070-123 45 67\nIvy Chen,ivy.chen@example.com,08-555 010 20\nPer Alm,per.alm@example.com,070-999 88 77\nTess Moor,tess@example.com,0701002003\nPer Alm,per.alm@example.com,+46 70 999 88 77\nNils Dahl,nils.dahl@example.com,0735556677\nAnna Berg,anna.berg@example.com,070-123 45 68\nIvy Chen,ivy.chen@example.com,08-555 010 20\nJo Ek,jo.ek@example.com,0709998811\nRuth Falk,ruth@example.com,0725554433\n');
doc('hours.xlsx', { sheets: [{ name: 'Hours', rows: [['Name', 'Hours', 'Rate'], ['Ada', 32, 210], ['Bo', 17.5, 185], ['Cleo', 40, 240], ['Dan', 8, 185]] }] });

// Twelve receipts as text, each written a little differently.
const shops = ['Corner Books', 'Lindgren Tools', 'Cafe Milo', 'Green Grocer', 'Station Kiosk', 'Paper & Pen', 'Velo Repair', 'Nordic Paint', 'Harbour Fish', 'Bright Lamps', 'Old Bakery', 'City Parking'];
const sums = [189, 1249.5, 74, 312.4, 45, 88.9, 650, 432, 268.75, 799, 96.5, 120], days = ['3 March 2026', '2026-03-05', '07/03/2026', 'March 9, 2026', '2026-03-10', '12 March 2026', '2026-03-14', '16 March 2026', '17/03/2026', '2026-03-20', 'March 24, 2026', '2026-03-31'];
shops.forEach((s, i) => put(`receipts/receipt-${String(i + 1).padStart(2, '0')}.txt`, `${s}\n${i % 2 ? 'Date: ' : ''}${days[i]}\n\n${i % 3 ? 'Goods' : 'Thank you for your visit'}\nVAT included ${(sums[i] * 0.2).toFixed(2)}\n${['TOTAL', 'To pay:', 'Sum'][i % 3]} ${i === 1 ? '1 249,50' : sums[i].toFixed(2)} kr\n`));

// Photos to sort: real small JPEG-named PNGs are of no use to a converter, so these are PNG.
const crcOf = office.crc32;
function png(w, h, colour) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = colour(x / w, y / h), o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crcOf(b) >>> 0); return Buffer.concat([l, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(raw)), part('IEND', Buffer.alloc(0))]);
}
[['IMG_0412', '2026-05-02T10:00:00Z', [200, 80, 60]], ['IMG_0413', '2026-05-02T11:30:00Z', [60, 120, 200]], ['IMG_0587', '2026-06-21T18:00:00Z', [240, 190, 60]], ['DSC_9001', '2026-07-14T09:15:00Z', [70, 160, 90]]].forEach(([n, d, c]) => {
  const p = put(`photos/${n}.png`, png(320, 240, (x, y) => c.map(v => Math.round(v * (0.6 + 0.4 * y))))); fs.utimesSync(p, new Date(d), new Date(d));
});
// A red circle, a blue square and a green triangle on white: what a model that sees must be able to say.
put('shapes.png', png(600, 300, (x, y) => { const X = x * 600, Y = y * 300; if (Math.hypot(X - 110, Y - 150) < 70) return [210, 40, 40]; if (Math.abs(X - 300) < 65 && Math.abs(Y - 150) < 65) return [40, 70, 200]; if (Y > 80 && Y < 220 && Math.abs(X - 490) < (Y - 80) / 2) return [40, 150, 70]; return [255, 255, 255]; }));

// A scan: an L-shaped bracket, 60 x 40 x 35 mm of 6 mm sheet, two 6.5 mm holes in the foot and one 10 mm hole in the back, with edges as
// soft as a scanner sees them. The surface of a distance field (surface nets), so it is closed.
const scan = (size, step, far) => {
  const n = size.map(v => Math.ceil(v / step) + 4), id = (i, j, k) => (i * n[1] + j) * n[2] + k, at = i => (i - 2.37) * step, d = new Float32Array(n[0] * n[1] * n[2]), point = new Map(), faces = [];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) d[id(i, j, k)] = far(at(i), at(j), at(k));
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(c => [c & 1, c >> 1 & 1, c >> 2]), edges = corners.flatMap((p, x) => [1, 2, 4].filter(b => !(x & b)).map(b => [x, x | b]));
  for (let i = 0; i < n[0] - 1; i++) for (let j = 0; j < n[1] - 1; j++) for (let k = 0; k < n[2] - 1; k++) {
    const v = corners.map(c => d[id(i + c[0], j + c[1], k + c[2])]), sum = [0, 0, 0]; let count = 0;
    for (const [x, y] of edges) if (v[x] < 0 !== v[y] < 0) { const t = v[x] / (v[x] - v[y]); count++; for (let q = 0; q < 3; q++) sum[q] += corners[x][q] + t * (corners[y][q] - corners[x][q]); }
    if (count) point.set(id(i, j, k), [i, j, k].map((c, q) => at(c + sum[q] / count)));
  }
  for (let i = 1; i < n[0] - 1; i++) for (let j = 1; j < n[1] - 1; j++) for (let k = 1; k < n[2] - 1; k++) for (let q = 0; q < 3; q++) {
    const to = [i, j, k]; to[q]++; const a = d[id(i, j, k)] < 0, b = d[id(...to)] < 0; if (a === b) continue;
    const [u, w] = [(q + 1) % 3, (q + 2) % 3], ring = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => { const c = [i, j, k]; c[u] -= x; c[w] -= y; return point.get(id(...c)); }); if (!a) ring.reverse();
    faces.push([ring[0], ring[1], ring[2]], [ring[0], ring[2], ring[3]]);
  }
  const out = Buffer.alloc(84 + 50 * faces.length); out.writeUInt32LE(faces.length, 80);
  faces.forEach((f, x) => f.flat().forEach((v, y) => out.writeFloatLE(v, 84 + 50 * x + 12 + 4 * y))); return out;
};
const slab = (v, a, b) => Math.max(a - v, v - b), hole = (x, y, r) => r - Math.hypot(x, y);
put('Documents/Oakbloom/Parts/bracket.stl', scan([60, 40, 35], 0.6, (x, y, z) => Math.max(slab(x, 0, 60), slab(y, 0, 40), slab(z, 0, 35), Math.min(z - 6, y - 6), z < 15 ? Math.max(hole(x - 12, y - 25, 3.25), hole(x - 48, y - 25, 3.25)) : hole(x - 30, z - 22, 5))));

// A folder that needs tidying, and a script that does not work (the folder's name has a space, and nothing is quoted).
put('Downloads/setup-old.iso', Buffer.alloc(6 * 1024 * 1024)); put('Downloads/movie.mkv', Buffer.alloc(24 * 1024 * 1024)); put('Downloads/notes.txt', 'Router: the manual is in Documents/Manuals\n'); put('Downloads/report (1).pdf', fs.readFileSync(path.join(at, 'contract.pdf'))); put('Downloads/report.pdf', fs.readFileSync(path.join(at, 'contract.pdf')));
put('Documents/Manuals/router-ax3000.txt', 'AX3000 router\nTo reset it, hold the button on the back for 10 seconds until the light turns orange.\nThe settings page is at http://192.168.50.1\n');
put('My files/letter.txt', 'Dear Kim,\n'); put('My files/list.txt', 'milk\n');
fs.chmodSync(put('backup.sh', '#!/bin/bash\n# Copies my files to the backup folder\nSRC=$HOME/My files\nmkdir -p $HOME/backup\ncp -r $SRC $HOME/backup/\necho "Backup done"\n'), 0o644);
put('server.log', Array.from({ length: 220 }, (_, i) => `2026-05-04 03:${String(Math.floor(i / 4)).padStart(2, '0')}:${String(i % 4 * 15).padStart(2, '0')} INFO request ${1000 + i} ok`).join('\n') + '\n2026-05-04 03:55:02 ERROR db: could not write to file "base/16384/2619": No space left on device\n2026-05-04 03:55:02 ERROR request 1220 failed: 500\n2026-05-04 03:55:09 FATAL shutting down\n');

const git = (...a) => execFileSync('git', ['-c', 'user.name=Alex', '-c', 'user.email=alex@example.org', ...a], { cwd: path.join(at, 'project'), stdio: 'ignore' });
git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-qm', 'First version');
