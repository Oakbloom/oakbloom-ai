// Oakbloom Core - files a command deletes though the user never spoke of deleting (2.208). Seen twice: "Clean up my Downloads folder" ended
// with the user's film and a disk image in the trash, because the model took them for useless; it was in the question, among moves and
// folders. Such a command is held back once: the model keeps the files and asks which may go. An exact copy of a file that stays may go,
// and so may what this chat made, what can be made again, and what lies in a folder under git.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const WIN = process.platform === 'win32';
// The user spoke of it, in the languages most often used here. Another language costs one extra step, no more: the second try is asked about.
const SAID = /\b(?:delet\w*|remov\w*|eras\w*|trash\w*|recycle\w*|get rid|throw\w*|toss|wip(?:e|ing)|purg\w*|discard\w*|duplicat\w*|empty|dedup\w*|rm|free up|del|ta(?:r|git)? bort|bort|rader\w*|sl[äa]ng\w*|kast[ae]\w*|t[öo]m\w*|dubblett\w*|slet\w*|fjern\w*|l[öo]sch\w*|entfern\w*|supprim\w*|efface\w*|jet(?:er|te)\w*|elimin\w*|borr\w*|verwijder\w*|poista\w*|cancell\w*|usu[nń]\w*)(?![\p{L}])/iu;
const CAN_REMAKE = /^(?:build|dist|out|target|node_modules|__pycache__|venv|coverage|tmp|temp|cache)$/i;
const word = s => s.replace(/"([^"]*)"|'([^']*)'|\\(.)/g, (x, d, q, c) => (d ?? q ?? (WIN ? x : c)));
const plain = s => new RegExp(`^${s.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, WIN ? 'i' : '');

// The paths a command deletes by name or by a pattern in the last part of the path.
function targets(command, folders, home) {
  const out = new Set();
  // 2.216: names set in the command itself (D=~/Downloads; rm "$D/a"), rm by its full path, a move into the trash (seen: mv setup-old.iso
  // ~/.local/share/Trash/files/) and find with -delete or rm.
  const set = {}; for (const m of String(command).matchAll(/(?:^|[;&|\n]\s*)([A-Za-z_]\w*)=("[^"\n]*"|'[^'\n]*'|[^\s;&|]+)/g)) set[m[1]] = word(m[2]);
  command = String(command).replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (x, a, b) => set[a || b] ?? x);
  const full = (d, t) => path.resolve(d, t.replace(/^(~|\$HOME|\$\{HOME\})(?=$|\/)/, () => home)), split = x => (x.match(/(?:"[^"\n]*"|'[^'\n]*'|\\.|[^\s"'\\])+/g) || []);
  command = command.replace(/(^|[;&|\n({]\s*|\b(?:then|do|sudo)\s+)mv\s+((?:"[^"\n]*"|'[^'\n]*'|\\.|[^;&|<>()\n"'\\])+)/g, (x, pre, list) => {
    const w = split(list), t = w.findIndex(y => /^(?:-t|--target-directory)$/.test(y)), to = t >= 0 ? w[t + 1] : w[w.length - 1];
    return to && /[\\/](?:\.?trash(?:-\d+)?)(?:[\\/]|$)/i.test(word(to)) ? `${pre}rm ${w.filter(y => y !== to && !/^-/.test(y)).join(' ')}` : x;
  });
  for (const m of command.matchAll(/(?:^|[;&|\n({]\s*|\b(?:then|do|sudo)\s+)find\s+((?:"[^"\n]*"|'[^'\n]*'|\\.|[^;&|\n"'\\])+)(\|\s*xargs[^;&|\n]*\brm\b)?/g)) {
    if (!m[2] && !/\s-delete\b|\s-exec(?:dir)?\s+(?:\S*\/)?rm\b/.test(m[1])) continue;
    const w = split(m[1]).map(word), at = w.findIndex(y => /^[-(!]/.test(y)), where = at < 0 ? w : w.slice(0, at), names = w.flatMap((y, i) => (/^-i?name$/.test(y) && w[i + 1] ? [plain(w[i + 1])] : []));
    for (const d of folders) for (const x of where.length ? where : ['.']) { const root = full(d, x); if (!root.startsWith(home + path.sep) || /[$`*]/.test(x)) continue;
      try { for (const n of fs.readdirSync(root)) if (n[0] !== '.' && (!names.length || names.some(re => re.test(n)))) out.add(path.join(root, n)); } catch { /* no such folder */ } }
  }
  const one = /(?:^|[;&|\n({]\s*|\b(?:then|do|sudo|command)\s+)(?:(?:\/usr)?\/bin\/)?(?:rm|unlink|trash-put|trash|gio\s+trash|remove-item|ri|del|erase|rd|rmdir)\s+((?:"[^"\n]*"|'[^'\n]*'|\\.|[^;&|<>()\n"'\\])+)/gi;
  for (const m of String(command).matchAll(one)) for (const w of m[1].match(/(?:"[^"\n]*"|'[^'\n]*'|\\.|[^\s,"'\\])+/g) || []) {
    if (/^-/.test(w)) continue;
    const t = word(w).replace(/^(~|\$HOME|\$\{HOME\}|\$env:USERPROFILE)(?=$|[\\/])/i, () => home); if (!t || /[$`]/.test(t)) continue;
    for (const d of folders) {
      const p = path.resolve(d, t), name = path.basename(p);
      if (!/[*?[]/.test(t)) { if (fs.existsSync(p)) out.add(p); continue; }
      try { const re = plain(name); for (const n of fs.readdirSync(path.dirname(p))) if (n[0] !== '.' && re.test(n)) out.add(path.join(path.dirname(p), n)); } catch { /* no such folder */ }
    }
  }
  return [...out];
}
const sum = f => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
function hasCopy(f, size, going) {                          // the same bytes in the same folder, in a file that stays
  if (size > 200e6) return false;
  try { const d = path.dirname(f); let mine; return fs.readdirSync(d).some(n => { const o = path.join(d, n); if (o === f || going.has(o)) return false; const s = fs.lstatSync(o); return s.isFile() && s.size === size && sum(o) === (mine = mine || sum(f)); }); } catch { return false; }
}
function underGit(p, home) { for (let d = path.dirname(p); d.startsWith(home + path.sep); d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return true; return false; }

// Names of the user's own files that would go, or []. since: when this chat began.
function goes(command, folders, { said = '', since = Infinity, home = os.homedir() } = {}) {
  if (SAID.test(said) || /\b(?:cp|rsync|copy-item)\b/i.test(command)) return [];
  const list = targets(command, folders, home).filter(p => p.startsWith(home + path.sep) && !path.relative(home, p).split(path.sep).some(x => x[0] === '.' || CAN_REMAKE.test(x))), going = new Set(list);
  return list.filter(p => {
    try {
      const s = fs.lstatSync(p); if (s.isSymbolicLink() || (s.birthtimeMs || s.ctimeMs) >= since || underGit(p, home)) return false;
      if (s.isDirectory()) return fs.readdirSync(p).some(n => n[0] !== '.');
      return s.isFile() && s.size > 0 && !hasCopy(p, s.size, going);
    } catch { return false; }
  });
}
module.exports = { goes, SAID };
