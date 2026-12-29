// Oakbloom Core - installing programs in "This computer" (2.188). Seen on a real PC: one program from Fedora took a card,
// seven more questions and six passwords, because its package lacked three libraries and the model wrote the command its
// own way. So a plain "dnf install" is run by Oakbloom as one step: the program, and then what it turns out to lack (the
// system's own loader says what), with one yes and one password.
//   - Only the plain form is read here. Anything else in the command, and it is asked about and run as it stands.
//   - What is there already is not installed again, and a name Fedora does not have is said before anyone is asked.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const platform = require('./platform');

const NAME = /^[A-Za-z0-9][A-Za-z0-9+._-]{0,100}$/, SO = /^lib[\w.+-]{1,80}\.so(\.\d+)*$/;
// A library is asked for by the file it must be, not by its name: Intel's oneAPI (which ArcAngel uses) says that it has
// libtbb.so.12 and others, but keeps them in /opt/intel, where no other program looks. By name dnf then does nothing.
const DIR = '/usr/lib64/', LIB = { test: n => n.startsWith(DIR) && SO.test(n.slice(DIR.length)) }, bare = n => (LIB.test(n) ? n.slice(DIR.length) : n);
// "sudo dnf install -y a b", with what models like to put behind it: the output cut short, and then a look at the result.
const PLAIN = /^sudo\s+dnf5?\s+(?:-y\s+)?install\s+([^|&;<>\n]+?)(?:\s+2>&1)?(?:\s*\|\s*(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?)?(?:\s*&&\s*([^]+))?$/;
function plain(command) {
  const m = PLAIN.exec(String(command || '').trim()); if (!m) return null;
  const names = [];
  for (const w of m[1].trim().split(/\s+/)) {
    if (/^(-y|--assumeyes)$/.test(w)) continue;
    const n = w.replace(/^(['"])(.*)\1$/, '$2');
    if (!(NAME.test(n) && !/\.rpm$/.test(n)) && !LIB.test(n)) return null;
    names.push(n);
  }
  return names.length ? { names, rest: (m[2] || '').trim() } : null;
}

const q = s => `'${s.replace(/'/g, `'\\''`)}'`;
// Run by the administrator. The names come as arguments, never as text of the script.
const SCRIPT = `export LC_ALL=C.UTF-8
dnf install -y "$@" || exit $?
for how in '/usr/lib64/%s ' '%s()(64bit) ' '/usr/lib64/%s '; do
  lost=$(rpm -ql -- "$@" 2>/dev/null | grep -E '^/(usr/(s?bin|libexec)|opt)/' | while IFS= read -r f; do [ -f "$f" ] && [ -x "$f" ] && ldd "$f" 2>/dev/null; done | sed -n 's/^[[:space:]]*\\(lib[A-Za-z0-9_.+-]*\\) => not found.*/\\1/p' | sort -u)
  [ -n "$lost" ] || break
  echo "[Oakbloom] adding what it lacks:" $lost
  dnf install -y --skip-unavailable $(printf "$how" $lost)
done
exit 0`;
const commandFor = p => `sudo bash -c ${q(SCRIPT)} oakbloom ${p.names.map(q).join(' ')}`;

const run = (cmd, args, ms = 20000) => new Promise(resolve => execFile(cmd, args, { timeout: ms, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C.UTF-8' } },
  (e, out) => resolve({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out || '') })));

// Are all of them installed? A library is there when a package holds it.
async function there(names, exec = run) {
  for (const n of names) if (LIB.test(n) ? !fs.existsSync(n) : (await exec('rpm', ['-q', n])).code !== 0) return false;
  return true;
}
// The names no package goes by, each with the nearest ones. Only when the list was really read; in doubt, none.
async function unknown(names, exec = run) {
  const ask = async (...a) => { for (const c of [['-C'], []]) { const r = await exec('dnf', ['-q', ...c, 'repoquery', '--qf', '%{name}\n', ...a], 45000); if (r.code !== 0) { if (c.length) continue; return null; } const l = [...new Set(r.out.split('\n').map(x => x.trim()).filter(Boolean))]; if (l.length || !c.length) return l; } return null; };
  const out = [];
  for (const n of names.filter(x => NAME.test(x)).slice(0, 12)) {
    let found = false;
    for (const a of [[n], ['--whatprovides', n], ['--whatprovides', `/usr/bin/${n}`]]) { const l = await ask(...a); if (l === null || l.length) { found = true; break; } }
    if (found) continue;
    const core = n.toLowerCase().replace(/^(lib|python3?-)|(-?(devel|libs?|bin|tools|cli|git))$/g, '');
    const near = core.length > 2 ? (await ask(`*${core}*`)) || [] : [];
    out.push({ name: n, near: near.filter(x => !/-(devel|doc|debuginfo|debugsource)$/.test(x)).sort((a, b) => a.length - b.length).slice(0, 8) });
  }
  return out;
}

// A program that could not start for want of a library: everything it lacks, at once. text: what the system said.
async function lacks(text, exec = run) {
  const m = /(?:^|\n)([^\s:]+): error while loading shared libraries: (lib[\w.+-]+): cannot open shared object file/.exec(String(text || '')); if (!m) return null;
  const file = m[1].includes('/') ? m[1] : String(process.env.PATH || '').split(':').filter(Boolean).map(d => path.join(d, m[1])).find(f => fs.existsSync(f));
  const out = file ? (await exec('ldd', [file])).out : '', libs = new Set([m[2]]);
  for (const x of out.matchAll(/^\s*(lib[\w.+-]+) => not found/gm)) libs.add(x[1]);
  return { program: path.basename(m[1]), libs: [...libs].filter(l => SO.test(l)) };
}
const libsCommand = libs => `sudo dnf install -y ${libs.map(l => DIR + l).join(' ')}`;

// What the model needs of dnf's hundreds of lines: what came, and what was added on top.
function short(p, out) {
  const n = /Installing:\s+(\d+) packages?/.exec(out), more = [...out.matchAll(/^\[Oakbloom\] adding what it lacks: (.+)$/gm)].flatMap(m => m[1].split(' ')).filter((x, i, all) => all.indexOf(x) === i).join(' ');
  return `Installed: ${p.names.map(x => bare(x)).join(', ')}${n && Number(n[1]) > p.names.length ? ` (${n[1]} packages in all)` : ''}.${more ? ` It lacked these libraries, so they were added too: ${more}.` : ''}`;
}
const title = names => { const l = names.map(bare); return names.every(n => LIB.test(n)) ? `Install ${l.length} missing librar${l.length > 1 ? 'ies' : 'y'}?` : `Install ${l.length > 3 ? `${l.slice(0, 3).join(', ')} and ${l.length - 3} more` : l.join(', ').replace(/, ([^,]+)$/, ' and $1')}?`; };
// Steps that only get a program onto the computer: they do not use up the steps an answer may take.
const SETUP = /^\s*(?:sudo\s+)?(?:dnf5?|rpm|flatpak|winget)\s/i;
const onPath = n => String(process.env.PATH || '').split(':').some(d => d && fs.existsSync(path.join(d, n)));
const can = () => platform.LINUX && onPath('dnf') && !fs.existsSync('/run/ostree-booted');

// What an update came to: its last line counts steps, "[86/86]", two for each package (seen: "86 packages updated" for 43).
function updated(out) {
  const sum = /^\s*Transaction Summary:\n((?:\s+\S.*\n)+)/m.exec(out), done = /^\s*(?:Complete!|Nothing to do\.)\s*$/m.exec(out); if (!done || (!sum && !/Nothing to do/.test(done[0]))) return '';
  const gone = [], rows = out.split('\n'); let name = '';
  for (const l of rows) { const m = /^\s*(\S.*?)\s{2,}\d+%\s*\|/.exec(l); if (m && m[1][0] !== '[') name = m[1]; else if (/Status code: [45]\d\d|Usable URL not found|Could not resolve/.test(l) && name && !gone.includes(name)) gone.push(name); }
  return [sum && `Packages:\n${sum[1].trimEnd()}`, done[0].trim(), gone.length && `[Oakbloom: these sources of programs did not answer, so nothing came from them: ${gone.join(', ')}. Tell the user]`].filter(Boolean).join('\n');
}
module.exports = { bare, updated, plain, commandFor, there, unknown, lacks, libsCommand, short, title, SETUP, SCRIPT, can };
