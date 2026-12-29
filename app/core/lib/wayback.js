// Oakbloom Core - the way back after a command that renamed, moved or deleted the user's files (2.204). The model's own undo
// commands were wrong four times out of four on the test round (a pattern with two ? too many, "empty the trash to undo"). Here the
// files themselves tell what happened: a file keeps its number on the disk when it moves. Moved files get a script that puts them
// back, tried names and all; files deleted with rm go to the trash, and the script takes them out of it again.
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), { execFile } = require('node:child_process');
const fsp = fs.promises;
const WIN = process.platform === 'win32';
const MAX = 5000, MAX_LINKS = 2000, DEPTH = 6, MAX_TRASH = 200, NAMED = 8, SKIP = /^(\.|node_modules$|__pycache__$)/;
const q = s => (WIN ? `'${s.replace(/['\u2018\u2019]/g, '$&$&')}'` : `'${s.replace(/'/g, `'\\''`)}'`);
const low = p => (WIN ? p.toLowerCase() : p), inside = (p, d) => low(p).startsWith(low(d.endsWith(path.sep) ? d : d + path.sep));

const each = async (list, fn, n = 16) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await fn(list[i++]); })); };

// The folders a command works in: where it runs, and every path it names.
function foldersOf(command, cwd, home = os.homedir(), outside = false) {
  const out = new Set(outside ? [] : [cwd]);
  for (const m of String(command).replace(/"([~$\w{}:/\\.-]+)"(?=[\\/])/g, '$1').matchAll(/"([^"\n]+)"|'([^'\n]+)'|((?:\\.|[^\s"'`;|&<>()])+)/g)) {
    const t = (m[1] || m[2] || (WIN ? m[3] : m[3].replace(/\\(.)/g, '$1'))).replace(/^.*=(?=[~/$])/, '').replace(WIN ? /^(~|\$HOME|\$env:USERPROFILE)(?=[\\/]|$)/i : /^(~|\$HOME|\$\{HOME\})(?=\/|$)/, () => home); if (!/[\\/]/.test(t) && !fs.existsSync(path.resolve(cwd, t))) continue;
    let p = path.resolve(cwd, t.replace(WIN ? /[\\/]?[^\\/]*[*?[{$].*$/ : /\/?[^/]*[*?[{$].*$/, '') || (WIN ? '.' : '/'));
    try { if (!fs.statSync(p).isDirectory()) p = path.dirname(p); } catch { p = path.dirname(p); }
    if ((outside ? !inside(p, home) && p !== home && p !== path.parse(p).root : inside(p, home)) && fs.existsSync(p)) out.add(p);
  }
  if (outside) return [...out].slice(0, 5);
  return [...out].filter(d => low(d) === low(home) || inside(d, home) || d === cwd).slice(0, 20);
}

// What is there: Map(number on the disk -> file), and the folders.
function look(dirs, home = os.homedir(), links = 1) {
  const files = new Map(), folders = new Set(), names = new Set(), deep = new Map();
  const walk = (d, depth) => {
    // Seen before, but not as deep: the home folder is only looked at from above, a folder the command names all the way down.
    if ((deep.has(d) && deep.get(d) >= depth) || files.size >= MAX) return; deep.set(d, depth); folders.add(d);
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name); if (SKIP.test(e.name) || files.size >= MAX) continue;
      if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1); continue; }
      if (!e.isFile()) continue;
      try { const s = fs.lstatSync(p, { bigint: true }); names.add(p); if (s.nlink <= links) files.set(`${s.dev}:${s.ino}`, { p, size: s.size, at: s.mtimeNs, born: Number(s.birthtimeMs) }); } catch { /* gone */ }
    }
  };
  for (const d of [...dirs].sort((a, b) => a.length - b.length)) walk(d, d === home || !(inside(d, home) || home === d) ? 1 : DEPTH);
  return { files, folders, names, dirs };
}

// The command itself puts things in the trash. Windows: also as a click on Delete (InvokeVerb, whose word depends on the language of Windows).
const TRASHES = WIN ? /RecycleBin|InvokeVerb|Namespace\(\s*(?:10|0xa)\s*\)[^\n]*MoveHere/i : /\bgio\s+trash\b|\btrash-put\b|\btrash\s/;
const DELETES = WIN ? /\b(remove-item|rm|ri|del|erase|rd|rmdir|unlink|rmtree|removedirs|os\.remove)\b/i : /\brm\b|\bunlink\b|\s-delete\b|\bos\.remove|\brmtree\b/;
// Before a command: what is there, and a second name for every file a deleting command could take away.
const OWN = /\bundo-\d{14}-[0-9a-f]{4}\.(?:sh|ps1)\b/g;
async function before(command, cwd, { home = os.homedir(), store }) {
  if (command.match(OWN)) return null;           // Oakbloom's own undo is not undone again
  if (!(WIN ? /\b(move-item|rename-item|copy-item|remove-item|mv|mi|rni|ren|move|rename|rm|ri|del|erase|rd|rmdir|python3?|py|node|powershell|pwsh|cmd|exiftool|shutil)\b|RecycleBin|InvokeVerb|MoveHere|\.(ps1|py|bat|cmd)\b/i : /\b(mv|rename|prename|mmv|exiftool|detox|rm|unlink|cp|rsync|install|gio|trash|python3?|perl|node|find|bash|sh|shutil|convert|magick|mogrify)\b|\.sh\b/).test(command)) return null;
  const was = look(foldersOf(command, cwd, home), home); was.began = Date.now(); was.home = home; was.store = store; was.command = command; was.cwd = cwd;
  // A second name also before programs that may do anything (exiftool, a script): seen: photos written anew under other names and times, the
  // old ones gone. On Windows it takes longer, so only before exiftool there.
  was.deletes = DELETES.test(command);
  if ((was.deletes || (WIN ? /\bexiftool\b/i : /\b(exiftool|python3?|perl|node|bash|sh|shutil|install)\b|\.sh\b/).test(command)) && was.files.size) {
    was.links = path.join(store, `links-${crypto.randomBytes(5).toString('hex')}`); fs.mkdirSync(was.links, { recursive: true, mode: 0o700 });
    // Those the command names first: a second name takes 0.2 to 0.8 ms on Windows, and nothing else may wait for thousands of them.
    const list = [...was.files].filter(([, f]) => inside(f.p, home)), named = f => (command.includes(path.basename(f.p)) ? 0 : command.includes(path.basename(path.dirname(f.p))) ? 1 : 2); list.sort((a, b) => named(a[1]) - named(b[1]));
    await each(list.slice(0, MAX_LINKS), ([id, f]) => fsp.link(f.p, path.join(was.links, id.replace(':', '-'))).catch(() => { /* another disk */ }));
  }
  return was;
}

// Windows: put back in its place for a moment, and deleted from there the way Files does it.
async function toBin(list) {
  const back = list.filter(([l, f]) => { try { fs.mkdirSync(path.dirname(f.p), { recursive: true }); fs.renameSync(l, f.p); return true; } catch (e) { console.log(`[wayback] ${e.message}`); return false; } }).map(([, f]) => f.p);
  // The names go in a file: a command line has room for about 64 of them (seen: 200 files stood in their folder again, and nothing said so).
  const names = path.join(os.tmpdir(), `oakbloom-bin-${crypto.randomBytes(6).toString('hex')}.txt`); let failed = null;
  const code = `Add-Type -AssemblyName Microsoft.VisualBasic\nforeach ($p in [IO.File]::ReadAllLines(${q(names)}, [Text.Encoding]::UTF8)) { try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } catch { } }`;
  try {
    fs.writeFileSync(names, back.join('\n'), { mode: 0o600 });
    await new Promise((done, no) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')], { timeout: 180000, windowsHide: true }, e => (e ? no(e) : done())));
  } catch (e) { failed = e; console.log(`[wayback] the recycle bin: ${String(e.message).slice(0, 200)}`); } finally { fs.rmSync(names, { force: true }); }
  const kept = back.filter(p => fs.existsSync(p));
  if (!failed) for (const p of kept) fs.rmSync(p, { force: true });      // no recycle bin there: deleted, as the command meant
  for (const d of new Set(back.map(p => path.dirname(p)))) try { fs.rmdirSync(d); } catch { /* not empty: it was there */ }
  return { deleted: back.filter(p => !kept.includes(p)), kept: failed ? kept : [] };
}
const sameBytes = (a, b) => { try { return fs.statSync(a).size <= 64 * 1048576 && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; } };
function toTrash(from, f, home) {
  const T = path.join(process.env.XDG_DATA_HOME || path.join(home, '.local/share'), 'Trash'), x = path.parse(f.p);
  for (const d of ['files', 'info']) fs.mkdirSync(path.join(T, d), { recursive: true, mode: 0o700 });
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? x.base : `${x.name}.${n}${x.ext}`, info = path.join(T, 'info', `${name}.trashinfo`), d = new Date(), z = v => String(v).padStart(2, '0');
    try { fs.writeFileSync(info, `[Trash Info]\nPath=${f.p.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}\n`, { flag: 'wx', mode: 0o600 }); }
    catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    try { if (fs.existsSync(path.join(T, 'files', name))) throw Object.assign(new Error('taken'), { code: 'EEXIST' }); fs.renameSync(from, path.join(T, 'files', name)); return name; } catch (e) { fs.rmSync(info, { force: true }); if (e.code !== 'EEXIST') throw e; }
  }
  return null;
}
// The newest thing in the trash that lay at p: its name there, or null.
function inTrash(p, home) {
  const T = path.join(process.env.XDG_DATA_HOME || path.join(home, '.local/share'), 'Trash'), want = p.split('/').map(encodeURIComponent).join('/'); let best = null;
  try { for (const n of fs.readdirSync(path.join(T, 'info'))) { const t = fs.readFileSync(path.join(T, 'info', n), 'utf8'), m = /^Path=(.*)$/m.exec(t), d = (/^DeletionDate=(.*)$/m.exec(t) || [])[1] || ''; let at = m && m[1]; try { at = encodeURI(decodeURIComponent(at)); } catch { continue; } if ((m[1] === want || at === encodeURI(p)) && (!best || d >= best.d)) best = { d, name: n.replace(/\.trashinfo$/, '') }; } } catch { /* no trash */ }
  return best && best.name;
}

// What to take out of the trash for these files: [name there, place, files in it]. A folder that went in whole is one thing there.
function trashed(files, home) {
  const out = new Map();
  for (const p of files) {
    let at = p, name = inTrash(p, home);
    for (let up = path.dirname(p); !name && up !== path.dirname(up) && !fs.existsSync(up); up = path.dirname(up)) if ((name = inTrash(up, home))) at = up;
    const e = out.get(at); if (e) e[2]++; else out.set(at, [name || path.basename(p), at, 1]);
  }
  return [...out.values()];
}

const winUndo = (moved, made, deleted) => `\ufeff# Puts back ${moved.length} files that Oakbloom renamed or moved, and ${deleted.length} from the Recycle Bin.
$n = 0; $left = 0
function out($a) { if (Test-Path -LiteralPath $a) { Move-Item -LiteralPath $a -Destination "$a.oakbloom-undo" } else { "Not there any more: $a" } }
function back($a, $b) {
  if (-not (Test-Path -LiteralPath "$a.oakbloom-undo")) { $script:left++; return }
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($b))
  if (Test-Path -LiteralPath $b) { Move-Item -LiteralPath "$a.oakbloom-undo" -Destination $a; "Left where it is, the old name is taken: $a"; $script:left++ } else { Move-Item -LiteralPath "$a.oakbloom-undo" -Destination $b; $script:n++ }
}
# Out of the Recycle Bin, found by the folder it lay in; the newest, if there are more of that name. Names there may lack their ending.
$there = @{}; $asked = New-Object System.Collections.ArrayList
if (${deleted.length}) { foreach ($i in (New-Object -ComObject Shell.Application).Namespace(10).Items()) {
  $d = [string]$i.ExtendedProperty('System.Recycle.DeletedFrom'); $e = @{ item = $i; at = $i.ExtendedProperty('System.Recycle.DateDeleted') }
  foreach ($k in @("$d\\$($i.Name)", "$d\\$($i.Name)$([IO.Path]::GetExtension($i.Path))") | Select-Object -Unique) { if (-not $there[$k] -or $there[$k].at -lt $e.at) { $there[$k] = $e } }
} }
$whole = New-Object System.Collections.ArrayList
function restore($p) {
  foreach ($w in $whole) { if ($p.StartsWith("$w\\")) { [void]$asked.Add($p); return } }
  if (Test-Path -LiteralPath $p) { "Left in the Recycle Bin, there is a file with that name again: $p"; $script:left++; return }
  $i = $there[$p]
  # Seen: a folder deleted whole is one thing in the Recycle Bin, and the files in it are not there by name.
  $up = $p; while (-not $i -and ($up = [IO.Path]::GetDirectoryName($up)) -and -not (Test-Path -LiteralPath $up)) { $i = $there[$up] }
  if (-not $i) { "Not in the Recycle Bin any more: $p"; $script:left++; return }
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($up))
  $i.item.InvokeVerb('undelete'); if ($up -ne $p) { [void]$whole.Add($up) }
  [void]$asked.Add($p)
}
# Windows does it in its own time: all are asked for first, and then waited for together.
function arrive { $end = (Get-Date).AddSeconds(10 + $asked.Count / 4)
  foreach ($p in $asked) { while (-not (Test-Path -LiteralPath $p) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 50 }
    if (Test-Path -LiteralPath $p) { $script:n++ } else { "Still in the Recycle Bin, Restore there brings it back: $p"; $script:left++ } }
}
${moved.map(([a]) => `out ${q(a)}`).join('\n')}
${moved.map(([a, b]) => `back ${q(a)} ${q(b)}`).join('\n')}
${deleted.map(p => `restore ${q(p)}`).join('\n')}
arrive
${made.map(d => `if ((Test-Path -LiteralPath ${q(d)}) -and -not (Get-ChildItem -LiteralPath ${q(d)} -Force)) { Remove-Item -LiteralPath ${q(d)} }`).join('\n')}
"Put back: $n. Left: $left."
if ($left) { exit 1 }
`;
// After it: the line for the model, '' when nothing moved. since: files born later are this chat's own, not the user's.
async function after(was, since, cwd = was && was.cwd) {
  if (!was) return '';
  try {
    const dirs = [...new Set([...was.dirs.filter(d => fs.existsSync(d)), ...foldersOf(was.command, cwd, was.home)])], links = was.links ? 2 : 1;
    let now, moved, gone; const sort = more => {
      now = look([...dirs, ...more], was.home, links); moved = []; gone = [];
      for (const [id, f] of was.files) {
        const g = now.files.get(id), linked = was.links && path.join(was.links, id.replace(':', '-'));
        if (now.names.has(f.p) && !(g && g.p !== f.p)) continue;           // still there
        // The same file: nothing in it changed, or it was born at the same moment (a number on the disk is used again by new files).
        if (g && g.p !== f.p && ((g.size === f.size && g.at === f.at) || (f.born > 0 && g.born === f.born && !was.names.has(g.p)))) moved.push([g.p, f.p]);
        else if (!fs.existsSync(f.p)) gone.push([linked, f]);
      }
    };
    sort([]);
    // Not found: all the way down in the folders that are new, and where the command points outside the home folder (seen: exiftool put
    // four photos in "%Y-%m-/home/me/photos", five folders down, and nobody told the user).
    if (gone.length) { const more = [...[...now.folders].filter(d => !was.folders.has(d)), ...foldersOf(was.command, cwd, was.home, true)]; if (more.length) sort(more); }
    // Written anew somewhere else and the old one removed (another disk, exiftool -o): the only new file with its size, and its time or name.
    if (gone.length && !was.deletes) {
      const fresh = [...now.files.values()].filter(g => !was.names.has(g.p) && !(g.born > 0 && g.born < was.began - 100)), taken = new Set(moved.map(([to]) => to));
      gone = gone.filter(([l, f]) => {
        const same = fresh.filter(g => !taken.has(g.p) && g.size === f.size && (g.at === f.at || path.basename(g.p) === path.basename(f.p))), named = same.filter(g => path.basename(g.p) === path.basename(f.p)); let g = named.length === 1 ? named[0] : same.length === 1 ? same[0] : null;
        // Not even its time or name: the only new file with this size, and no other missing one has it.
        if (!g && !same.length) { const alike = fresh.filter(x => !taken.has(x.p) && x.size === f.size); if (l && fs.existsSync(l)) g = alike.find(x => sameBytes(l, x.p)); else if (f.size >= 64n && alike.length === 1 && gone.filter(([, x]) => x.size === f.size).length === 1) g = alike[0]; }
        if (g) { taken.add(g.p); moved.push([g.p, f.p]); } return !g;
      });
    }
    const lines = [], many = n => (n === 1 ? 'file' : `${n} files`), bin = WIN ? 'recycle bin' : 'trash';
    const mine = gone.filter(([l, f]) => l && fs.existsSync(l) && fs.statSync(l).nlink === 1 && !(f.born > since)); let deleted = [];
    if (mine.length && mine.length <= (was.deletes ? MAX_TRASH : MAX_LINKS)) { if (WIN) { const r = await toBin(mine); deleted = r.deleted; if (r.kept.length) lines.push(`Not deleted: ${many(r.kept.length)} could not be put in the recycle bin and ${r.kept.length === 1 ? 'is' : 'are'} still in place${r.kept.length > 3 ? '' : ` (${r.kept.join(', ')})`}. Tell the user so.`); } else for (const [l, f] of mine) try { if (toTrash(l, f, was.home)) deleted.push(f.p); } catch (e) { console.log(`[wayback] ${e.message}`); } }
    const own = !deleted.length && !was.links && gone.length && gone.length <= MAX_TRASH && TRASHES.test(was.command); if (own) deleted = gone.map(([, f]) => f.p);
    if (deleted.length && !was.deletes && !own) lines.push(`${deleted.length === 1 ? '1 file is' : `${deleted.length} files are`} no longer in ${path.dirname(deleted[0])}, and Oakbloom did not find ${deleted.length === 1 ? 'it' : 'them'} under another name (${deleted.slice(0, 3).map(p => path.basename(p)).join(', ')}${deleted.length > 3 ? ', …' : ''}). It kept the ${deleted.length === 1 ? 'original' : 'originals'} in the ${bin}.`);
    else if (deleted.length) lines.push(`The deleted ${many(deleted.length)} ${deleted.length === 1 ? 'is' : 'are'} in the ${bin}${own ? '' : `: Oakbloom put ${deleted.length === 1 ? 'it' : 'them'} there`}. Emptying the ${bin} deletes for good, also what else is in it.`);
    // Pictures worked on by a pattern (seen: "convert *.png ... small/" made one file "-0", and four were told as done): what is there now.
    if (/\b(?:convert|magick|mogrify)\b/.test(was.command)) { const made = [...now.names].filter(p => !was.names.has(p) && !moved.some(([to]) => to === p)); if (made.length || !/\bmogrify\b/.test(was.command)) lines.push(`New files from this step: ${made.length ? `${made.length} (${made.slice(0, 6).map(p => (path.relative(was.cwd, p).startsWith('..') ? p : path.relative(was.cwd, p))).join(', ')}${made.length > 6 ? ', …' : ''})` : 'none'}.`); }
    // Never silent about the user's files: only in the folders the command names, since other programs work in the rest of the home folder.
    const lost = (was.deletes && was.links) || own ? [] : gone.filter(([, f]) => !deleted.includes(f.p) && !(f.born > since) && was.dirs.some(d => (d === was.home ? path.dirname(f.p) === d : inside(f.p, d))));
    if (lost.length) lines.push(`${lost.length === 1 ? '1 file is' : `${lost.length} files are`} no longer in ${path.dirname(lost[0][1].p)}, and Oakbloom did not find where ${lost.length === 1 ? 'it' : 'they'} went (${lost.slice(0, 3).map(([, f]) => path.basename(f.p)).join(', ')}${lost.length > 3 ? ', …' : ''}). Look for ${lost.length === 1 ? 'it' : 'them'} before you tell the user that it is done.`);
    if (was.deletes && was.links && gone.length > MAX_TRASH) lines.push(`${gone.length} files were deleted for good: more than ${MAX_TRASH} at once do not go to the ${bin}.`);
    if (moved.length || deleted.length) {
      const file = path.join(was.store, `undo-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}.${WIN ? 'ps1' : 'sh'}`), made = [...now.folders].filter(d => !was.folders.has(d)).sort((a, b) => b.length - a.length);
      fs.mkdirSync(was.store, { recursive: true, mode: 0o700 });
      for (const n of fs.readdirSync(was.store)) if (/^undo-/.test(n) && Date.now() - fs.statSync(path.join(was.store, n)).mtimeMs > 60 * 864e5) fs.rmSync(path.join(was.store, n), { force: true });
      // Two rounds, so that names that were swapped or moved up one step do not meet. Nothing is written over.
      const T = path.join(process.env.XDG_DATA_HOME || path.join(was.home, '.local/share'), 'Trash');
      fs.writeFileSync(file, WIN ? winUndo(moved, made, deleted) : `#!/bin/bash\n# Puts back ${moved.length} files that Oakbloom renamed or moved, and ${deleted.length} from the trash.\nn=0; left=0\nout() { if [ -e "$1" ]; then mv -n -- "$1" "$1.oakbloom-undo"; else echo "Not there any more: $1"; fi; }\n` +
        `back() { [ -e "$1.oakbloom-undo" ] || { left=$((left+1)); return; }; mkdir -p -- "$(dirname -- "$2")"; if [ -e "$2" ]; then mv -n -- "$1.oakbloom-undo" "$1"; echo "Left where it is, the old name is taken: $1"; left=$((left+1)); else mv -n -- "$1.oakbloom-undo" "$2" && n=$((n+1)); fi; }\n` +
        `restore() { if [ ! -e "$T/files/$1" ]; then echo "Not in the trash any more: $2"; left=$((left+$3)); elif [ -e "$2" ]; then echo "Left in the trash, there is a file with that name again: $2"; left=$((left+$3)); else mkdir -p -- "$(dirname -- "$2")"; mv -n -- "$T/files/$1" "$2" && rm -f -- "$T/info/$1.trashinfo" && n=$((n+$3)); fi; }\nT=${q(T)}\n` +
        moved.map(([a]) => `out ${q(a)}\n`).join('') + moved.map(([a, b]) => `back ${q(a)} ${q(b)}\n`).join('') + trashed(deleted, was.home).map(([name, p, n]) => `restore ${q(name)} ${q(p)} ${n}\n`).join('') + made.map(d => `[ -d ${q(d)} ] && rmdir --ignore-fail-on-non-empty -- ${q(d)}\n`).join('') + 'echo "Put back: $n. Left: $left."; [ "$left" = 0 ]\n', { mode: 0o700 });
      const did = [moved.length ? `the ${many(moved.length)} this step renamed or moved${made.length ? ' (it also removes the new folders, once empty)' : ''}` : '', deleted.length ? `the ${many(deleted.length)} it deleted` : ''].filter(Boolean).join(' and '), n = moved.length + deleted.length;
      lines.push(`Undo for ${did.replace(/^the (.*?) it deleted$/, 'the $1 this step deleted')}, made by Oakbloom: ${WIN ? `powershell -ExecutionPolicy Bypass -File "${file}"` : `bash ${/^[\w./-]+$/.test(file) ? file : q(file)}`}${moved.length ? `\nTheir names now${moved.length > NAMED ? ` (${NAMED} of ${moved.length})` : ''}: ${moved.slice(0, NAMED).map(([a, b]) => `${path.basename(b)} -> ${path.relative(path.dirname(b), a)}`).join('; ')}. Tell the user these, not what the command was meant to give.` : ''}\n${deleted.length ? `It brings back what was deleted too. ` : ''}Tell the user that they can just ask you to put the ${n === 1 ? 'file' : 'files'} back, and run this command when they do. Write it out only if they ask for one; never one of your own.`);
    }
    // Seen: "mv" without the folder put the photos in the home folder, and the user read that they were where they had been.
    const away = moved.filter(([to, from]) => path.dirname(to) !== path.dirname(from)
      && !was.command.includes(path.basename(path.dirname(to))));   // 2.206: "mv movie.mkv ~/Videos/" says where it goes; that was called a mistake
    if (away.length) lines.push(`${away.length === 1 ? '1 file is' : `${away.length} files are`} not in ${path.dirname(away[0][1])} any more, but in ${path.dirname(away[0][0])}. If the user did not ask for that, put ${away.length === 1 ? 'it' : 'them'} back and do it again with the folder in the new name.`);
    // Seen twice: exiftool made a folder named "%(" and moved the photos there, and the user read that they had been renamed.
    const TIME = /\d{4}:\d\d:\d\d|\d\d:\d\d:\d\d/;
    const odd = moved.filter(([to, from]) => { const rel = path.relative(path.dirname(from), to), old = path.basename(from); return (/%|\$\{?\w|\{\w*\}|(^|[\\/])[:"]/.test(rel) && !/[%${:"]/.test(old)) || (TIME.test(rel) && !TIME.test(old)) || (/[a-z]/i.test(path.extname(from)) && !/[a-z]/i.test(path.extname(to))); });
    if (odd.length) lines.push(`This went wrong: ${odd.length === 1 ? 'a new name has' : `${odd.length} new names have`} a piece of the pattern in ${odd.length === 1 ? 'it' : 'them'}, or no ending any more (${path.relative(path.dirname(odd[0][1]), odd[0][0])}). Run the undo command now, then do it another way, and check the names before you say that it is done.`);
    // Seen in 2 rounds of 6: the date was empty, and "_DSC_9001.png" was told as "2026-07-14_DSC_9001.png". Someone may want that sign, so it is only asked.
    const empty = moved.filter(([to, from]) => /^[_\-. ]+/.test(path.basename(to)) && path.basename(to).replace(/^[_\-. ]+/, '') === path.basename(from).replace(/^[_\-. ]+/, '') && path.basename(to) !== path.basename(from));
    if (empty.length) lines.push(`${path.basename(empty[0][0])} only got a sign in front: if a date or another value should stand there, it was empty, and this is not done. Undo it, look up the value another way (a file's own time: ${WIN ? 'LastWriteTime' : 'date -r FILE +%F'}), and check the names.`);
    return lines.length ? `\n[${lines.join('\n')}]` : '';
  } catch (e) { console.log(`[wayback] ${e.message}`); return ''; }
  finally { if (was.links) await fsp.rm(was.links, { recursive: true, force: true }).catch(() => {}); }
}
// The undos of a chat that were not run yet, oldest first (seen: two steps renamed photos, only the last was undone, and one photo kept the
// name ":DateTimeOriginal" while the user read that all was back). list is changed; gives what the step's answer adds.
function chain(list, command, back, ok) {
  const ran = command.match(OWN) || [], m = /made by Oakbloom: (.*(?:sh|ps1)['"]?)$/m.exec(back || ''), all = () => [...list].reverse().slice(0, 8).join('; ');
  if (/did not find where/.test(back || '')) list.lost = true; const but = list.lost ? ' This does not cover the files that were not found after an earlier step.' : '';
  if (ok) for (const r of ran) { const k = list.findIndex(c => c.includes(r)); if (k >= 0) list.splice(k, 1); }
  if (ran.length) return list.length ? `\n[Not undone yet, from earlier steps of this chat: ${all()}. Run this too if the user wants everything back.${but}]` : '';
  if (!m) return '';
  // Seen: a new name built on a broken one, three steps in a row ("2026-05-02_2026-05-02_-%m-%Y_IMG_0412.png").
  const names = [...((/^Their names now[^:]*: (.*)\. Tell the user these/m.exec(back) || [])[1] || '').matchAll(/(?:^|; )(.*?) -> (.*?)(?=; |$)/g)].map(x => [x[1], x[2].split(/[\\/]/).pop()]);
  // Right after all ("_DSC_9001.png" to "2026-07-14_DSC_9001.png"): one clean piece in front of the first name.
  const fine = names.length > 0 && names.every(([was, now]) => { const o = list.odd && list.odd.names.get(was), f = o && now.endsWith(o) ? now.slice(0, -o.length) : ''; return /^[\p{L}\d][\p{L}\d_. -]{0,24}$/u.test(f) && !/[_\-. ]{2}$/.test(f) && (f.match(/\d{4}-\d\d-\d\d/g) || []).length < 2; });
  const onto = !fine && list.odd && list.includes(list.odd.undo) && names.some(([was]) => list.odd.names.has(was)); if (onto || /This went wrong: |only got a sign in front/.test(back)) list.odd = { undo: m[1], names: new Map(names.map(([was, now]) => [now, (onto && list.odd.names.get(was)) || was])) };
  list.push(m[1]);
  if (onto) return `\n[This went wrong: the names of the step before were wrong and are not undone, and this step went on from them. Put everything back first, newest first: ${all()}. Then look at the old names and start again from those.${but}]`;
  return list.length > 1 ? `\n[Earlier steps of this chat have an undo of their own. Everything back, newest first: ${all()}${but && `.${but}`}]` : '';
}
module.exports = { chain, before, after, look, foldersOf };
