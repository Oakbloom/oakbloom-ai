// Keeps the Linux (Fedora GNOME) version from quietly falling behind (2.82). Counts the Windows-only calls in the
// app's code (PowerShell, taskkill, .exe names, Windows folders, WSL…) per file, and fails when a file has MORE than
// platform_guard.json allows. A new Windows-only call then needs a Linux branch next to it (see lib/platform.js);
// once it has one, raise that file's number here in the same change:  node platform_guard_unit.js <app/core> --write
'use strict';
const fs = require('fs'), path = require('path');
const core = path.resolve(process.argv[2] || path.join(__dirname, '..', 'app', 'core'));
const baseFile = path.join(__dirname, 'platform_guard.json');
const MARKS = [/powershell/i, /taskkill/i, /tasklist/i, /\.exe\b/i, /SystemRoot/, /LOCALAPPDATA|APPDATA/, /\bwsl\b/i, /reg\.exe|HKCU|HKLM/, /\bcmd\.exe|\bstart ""/i, /\\\\Windows\\\\/];
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'vendor') walk(f, out); }
    else if (/\.(js|py)$/.test(e.name)) out.push(f);
  }
  return out;
}
const counts = {};
for (const f of walk(core)) {
  let n = 0;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const code = line.replace(/^\s*(\/\/|#|\*).*$/, '');        // whole-line comments don't count
    if (MARKS.some(m => m.test(code))) n++;
  }
  if (n) counts[path.relative(core, f).split(path.sep).join('/')] = n;
}
if (process.argv.includes('--write')) { fs.writeFileSync(baseFile, JSON.stringify(counts, null, 1) + '\n'); console.log('platform_guard.json written'); process.exit(0); }
const base = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
const over = Object.entries(counts).filter(([f, n]) => n > (base[f] || 0));
if (over.length) {
  console.error('New Windows-only code without a Linux branch? These files have more Windows-only lines than before:');
  for (const [f, n] of over) console.error(`  ${f}: ${n} (allowed ${base[f] || 0})`);
  console.error('Add the Linux way next to it (lib/platform.js has the helpers), then run: node test-setup/platform_guard_unit.js app/core --write');
  process.exit(1);
}
console.log('platform guard passed');
