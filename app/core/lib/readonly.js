// Oakbloom Core - "This computer" (2.174): which commands only look, so they run without asking. Everything this file does
// not know for certain to change nothing is asked about first: a list of what is allowed, never of what is not. The same for
// options: letters stand together (-ao) and long names may be shortened (--fil), so a list of refused ones has holes (2.178).
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// 2.203: a sum of numbers and dates, $(( ($(date -d 2027-06-01 +%s) - $(date +%s)) / 86400 )): how long it is. 0: not one.
// Only digits, signs and "date ... +%s" may stand in it: a name in a sum can start a command.
const SUM = /^\$\(\((?:[\d\s+\-*\/%()]|\$\(date(?: -u)?(?: (?:-d ?|--date=)(?:[\w:+-]+|"[\w :+-]+"|'[\w :+-]+'))?(?: -u)? ["']?\+%s["']?\))*?\)\)(?!\))/;
const sumAt = (s, i) => { const m = s[i] === '$' && s[i + 1] === '(' && SUM.exec(s.slice(i, i + 600)); return m ? m[0].length : 0; };

// Splits a command line into simple commands of plain words. null: something in it (a variable, a substitution, a file
// written with >, a loop, a job in the background) that this file does not follow.
function split(text) {
  const cmds = []; let words = [], w = null, i = 0, piped = false;            // piped: what the command before it writes goes into it
  const s = String(text || '').replace(/\\\n/g, ' ');
  const endWord = () => { if (w !== null) { words.push(w); w = null; } };
  const endCmd = () => { endWord(); if (words.length) { words.piped = piped; piped = false; cmds.push(words); words = []; return true; } return false; };
  const add = (c, glob) => { w = w || { t: '', glob: false, quoted: false }; w.t += c; if (glob) w.glob = true; };
  while (i < s.length) {
    const c = s[i];
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(c)) return null;
    if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return null; add(s.slice(i + 1, e)); w.quoted = true; i = e + 1; continue; }
    if (c === '"') {
      add(''); w.quoted = true; i++;
      while (i < s.length && s[i] !== '"') {
        const home = /^\$(HOME(?![A-Za-z0-9_])|\{HOME\})/.exec(s.slice(i, i + 8));   // 2.203: "$HOME/My files"
        if (home) { w.t += os.homedir(); i += home[0].length; continue; }
        const sum = sumAt(s, i); if (sum) { w.t += '0'; w.glob = true; i += sum; continue; }                          // glob: what it becomes is not known here
        if (s[i] === '`' || s[i] === '$') return null;
        if (s[i] === '\\' && /["\\$`]/.test(s[i + 1] || '')) i++;
        w.t += s[i++];
      }
      if (i >= s.length) return null;
      i++; continue;
    }
    if (c === '\\') { if (i + 1 >= s.length) return null; add(s[i + 1]); w.quoted = true; i += 2; continue; }
    if (c === '$' && /^\$HOME(?![A-Za-z0-9_])/.test(s.slice(i)) && w === null) { add(os.homedir()); i += 5; continue; }
    const sum = sumAt(s, i); if (sum) { add('0', true); i += sum; continue; }
    if (w === null && /^\{\}(?=\s|$)/.test(s.slice(i))) { add('{}'); i += 2; continue; }      // the file found, for find; a plain word to bash
    if (/[$`(){}<!]/.test(c)) return null;
    if (c === '#' && w === null) { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '>' || ((c === '1' || c === '2') && s[i + 1] === '>' && w === null)) {
      const m = /^[12]?>(?:&[12]|\s*\/dev\/null)(?=\s|[|;&]|$)/.exec(s.slice(i));   // 2>&1, >/dev/null
      if (!m) return null;
      endWord(); i += m[0].length; continue;
    }
    if (c === '&' && s.startsWith('&>/dev/null', i)) { endWord(); i += 11; continue; }
    if (c === '&' && s[i + 1] !== '&') return null;
    if (c === '|' && s[i + 1] === '&') return null;
    if (c === '&' || c === '|') { if (!endCmd()) return null; piped = c === '|' && s[i + 1] !== c; i += s[i + 1] === c ? 2 : 1; continue; }
    if (c === ';' || c === '\n') { endCmd(); i++; continue; }
    if (c === ' ' || c === '\t') { endWord(); i++; continue; }
    if (c === '~' && w === null && /^~(?=\/|\s|$|[|;&])/.test(s.slice(i))) { add(os.homedir()); i++; continue; }
    if (c === '~' && w === null) return null;                                         // ~other
    add(c, /[*?[\]]/.test(c)); i++;
  }
  endCmd();
  return cmds;
}

// Files that may be read without asking: the system's own (not the parts that hold secrets) and the user's visible ones.
// Hidden files in the home folder hold keys, sign-ins and browser data, so those are asked about.
const SYSTEM = ['/etc', '/usr', '/var/log', '/var/lib/dnf', '/sys', '/proc', '/boot', '/lib', '/lib64', '/bin', '/sbin', '/run/systemd', '/opt', '/dev/null'];
const SECRET = /(^|\/)(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|pfx|p12|kdbx|ovpn|ppk|jks|keyring)|credentials(\.json)?|secrets?(\.\w+)?|shadow-?|gshadow-?|environ|wallet\.dat|core\.key)$|(^|\/)(system-connections|wireguard|\.ssh|\.gnupg)(\/|$)/i;
const PLAIN_DOT = /^\.(bashrc|bash_profile|bash_logout|profile|zshrc|inputrc|vimrc|gitignore|nanorc|editorconfig)$/;
const under = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : dir + '/');
function mayRead(p, cwd, home = os.homedir()) {
  let full = path.resolve(cwd || home, p);
  try { full = fs.realpathSync(full); } catch { /* not there: judged by its name */ }
  if (SECRET.test(full) || SECRET.test(p)) return false;
  let h = home; try { h = fs.realpathSync(home); } catch { /* as it is */ }
  if (under(full, h)) { const rel = path.relative(h, full).split('/'); return !rel.some(x => x.startsWith('.') && !(PLAIN_DOT.test(x) || /^\.(github|vscode)$/.test(x))); }
  if (SYSTEM.some(d => under(full, d))) return !/^\/proc\/[^/]+\/(environ|mem|cmdline|fd|root|cwd)/.test(full);
  return under(full, '/home') || under(full, '/root') || under(full, '/var/home') ? false : under(full, '/tmp') || under(full, '/mnt') || under(full, '/run/media') || under(full, '/media') || under(full, '/srv') || under(full, '/workspace');
}

const flag = w => w.t.startsWith('-');
const words = a => a.filter(w => !flag(w)).map(w => w.t);
const only = re => a => a.every(w => !flag(w) || re.test(w.t));
const none = a => a.length === 0;
const first = (...ok) => a => { const w = words(a); return w.length === 0 ? ok.includes('') : ok.includes(w[0]); };
const without = re => a => !a.some(w => re.test(w.t));
const both = (...f) => (a, c) => f.every(x => x(a, c));
const REMOTE = /^(-[A-Za-z]*[HM]|--(h(?!elp$)|mac))/;

// Programs that print the contents of files: each file must be one that may be read. skip: the words before the files.
const reads = (skip = 0, opts = null) => (a, cwd) => {
  if (opts && !a.every(w => !flag(w) || opts.test(w.t))) return false;
  return words(a).slice(skip).every((t, i) => {
    const w = a.filter(x => !flag(x))[skip + i];
    if (!w.glob) return mayRead(t, cwd);
    const fixed = path.posix.dirname(t.slice(0, t.search(/[*?[]/)) + 'x');           // the part before the first * or ?
    return !SECRET.test(t) && !/\/\.[^/]*[*?[]|\.\./.test(t) && ['/etc', '/usr', '/var/log', '/sys', '/boot'].some(d => under(fixed, d)) && path.posix.normalize(fixed) === fixed;
  });
};
// "find … -exec md5sum {} +": the checksums of the files found say nothing of what is in them.
const sums = a => { const t = a.map(w => w.t), i = t.indexOf('-exec'), e = i < 0 ? -1 : t.findIndex((x, n) => n > i && (x === '+' || x === ';')); return e > 0 && !a[i + 1].glob && /^(md5sum|sha1sum|sha256sum|b2sum)$/.test(t[i + 1]) && t.slice(i + 2, e).join() === '{}' ? [...a.slice(0, i), ...a.slice(e + 1)] : a; };
// 2.204: "file ~/photos/*" says what kind of files they are: every file that the pattern means now must be one that may be read.
const kinds = (a, cwd) => a.filter(w => !flag(w)).every(w => {
  if (!w.glob) return mayRead(w.t, cwd);
  const dir = path.posix.dirname(w.t), base = path.posix.basename(w.t); if (/[*?[\]]/.test(dir) || /[[\]]/.test(base) || base[0] === '.' || w.t.endsWith('/')) return false;
  const re = new RegExp(`^${base.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's'), at = path.resolve(cwd, dir);
  try { const l = fs.readdirSync(at).filter(n => n[0] !== '.' && re.test(n)); return l.length > 0 && l.length <= 1000 && l.every(n => mayRead(path.join(at, n), cwd)); } catch { return false; }
});
// Is a Python package there, and which version? Only well-known ones, only their version is printed, and nothing in the folder may stand in
// for one (Python looks there first). Seen with Qwen 4: 3 to 4 questions before a chart or a PDF was made.
const PACKAGES = new Set('PIL openpyxl docx pptx numpy pandas matplotlib reportlab pypdf PyPDF2 pdfplumber fitz pymupdf img2pdf fpdf cv2 scipy sklearn seaborn xlsxwriter xlrd odf lxml bs4 requests yaml trimesh cadquery sys'.split(' '));
const shadowed = (mods, at) => { try { const there = fs.readdirSync(at); return mods.some(m => there.some(n => n === m || n.startsWith(`${m}.`))); } catch { return true; } };
const python = (a, at) => {
  const t = a.map(w => w.t); if (!a.length || a.some(w => w.glob)) return false;
  if (t[0] === '-m' && t[1] === 'pip') return !shadowed(['pip'], at) && pip(a.slice(2));
  if (t[0] !== '-c' || t.length !== 2) return false;
  const m = /^\s*import ([\w, ]+?)\s*(?:;\s*(.*?)\s*;?\s*)?$/.exec(t[1]); if (!m) return false;
  const mods = m[1].split(',').map(x => x.trim()); if (!mods.every(x => PACKAGES.has(x)) || shadowed(mods, at)) return false;
  const item = `(?:(?:${mods.join('|')})\\.(?:__version__|VERSION|version)|'[^'\\\\]*'|"[^"\\\\]*")`;
  return !m[2] || new RegExp(`^print\\(${item}(?:\\s*,\\s*${item})*\\)(?:\\s*;\\s*print\\(${item}(?:\\s*,\\s*${item})*\\))*$`).test(m[2]);
};
const pip = a => { const t = a.map(w => w.t); return (t[0] === 'list' && t.slice(1).every(x => /^(--user|--outdated|--not-required|--format=\w+|--disable-pip-version-check)$/.test(x))) || (t[0] === 'show' && t.length > 1 && t.slice(1).every(x => /^[A-Za-z0-9][\w.-]*$/.test(x))) || (t.length === 1 && t[0] === '--version'); };
// -f, --file, --include-from and the like would read a file that is not among the plain words.
const grep = (a, cwd) => {
  if (!only(/^(-[EFGPivwxycLlmoqsbHhnTZzaIUrRABCu0-9]+|-[EFGPivwxycLloqsbHhnTZzaIUrRu]*e.*|--(extended-regexp|fixed-strings|basic-regexp|perl-regexp|ignore-case|no-ignore-case|invert-match|word-regexp|line-regexp|count|colou?r|files-without-match|files-with-matches|max-count|only-matching|quiet|silent|no-messages|byte-offset|with-filename|no-filename|line-number|initial-tab|null|null-data|text|binary-files|recursive|dereference-recursive|directories|include|exclude|exclude-dir|context|after-context|before-context|regexp)(=.*)?)$/)(a)) return false;
  const deep = a.some(w => /^-[A-Za-z]*[rR]|^--(dereference-)?recursive|^--directories/.test(w.t));
  const e = a.findIndex(w => /^(-[A-Za-z]*e|--regexp)$/.test(w.t));
  const rest = a.filter((w, i) => !flag(w) && !(i > 0 && /^(-[ABCm]|--(context|max-count|after-context|before-context))$/.test(a[i - 1].t)) && !(e >= 0 && i === e + 1));
  const files = e >= 0 ? rest : rest.slice(1);
  if (rest[0] && rest[0].glob) return false;                    // files in the pattern's place (grep -eroot ~/.ssh/*)
  if (deep) return files.length > 0 && files.every(w => (!w.glob || (/\/\*\.\w+$/.test(w.t) && reads()([w], cwd))) && !SECRET.test(w.t) && ['/etc', '/usr', '/var/log', '/sys', '/boot'].some(d => under(path.resolve(cwd, w.t), d)) && mayRead(w.t, cwd));
  return reads()(files, cwd);
};
const head = (a, cwd) => { if (!only(/^(-\d+|-[qvz]*([nc][+-]?\d*[bkKMG]?)?|--(lines|bytes)(=[+-]?\d+[bkKMG]?)?|--(quiet|silent|verbose|zero-terminated))$/)(a)) return false; return reads()(a.filter((w, i) => !(i > 0 && /^-[nc]$/.test(a[i - 1].t))), cwd); };

// 2.209: "optimize my PC" with Qwen 4: half of the questions were about commands that only show how the computer is doing.
const only1 = (re, wd = null) => a => a.every(w => !w.glob && (flag(w) ? re.test(w.t) : !!wd && wd.test(w.t)));      // every option and every word is one of these
const times = a => { const n = words(a).length; return n === 0 || n === 2; };                                       // "vmstat 1" alone never ends
// awk's program is code: it may print what it reads, and nothing else. What is not followed here is asked about.
function awkShows(p) {
  if (/[#@\\]|\b(system|getline|close|fflush|ENVIRON|PROCINFO|SYMTAB|FUNCTAB|ARGV|ARGC|ARGIND)\b/.test(p.replace(/\\[nt."$]/g, ''))) return false;
  let round = 0, curly = 0;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '"') { i++; while (i < p.length && p[i] !== '"') i += p[i] === '\\' ? 2 : 1; if (i >= p.length) return false; }
    else if (c === '/') {                                          // a pattern, or a division
      const m = /^\/([^\/"\n]*)\//.exec(p.slice(i));
      if (m) { if (/[(){}<>|]|\[[^\]]*$/.test(m[1])) return false; i += m[0].length - 1; } else if (p.indexOf('/', i + 1) >= 0) return false;
    } else if (c === '(') round++; else if (c === ')') round--;
    else if (c === '{') curly++; else if (c === '}') curly--;
    else if (c === '|') { if (p[i + 1] !== '|') return false; i++; }
    else if (round > 0 && /^print/.test(p.slice(i))) return false;   // for (…; …; print > "file")
    else if (c === '>' && curly > 0 && round <= 0) return false;   // print > "file"
    if (round < 0 || curly < 0) return false;
  }
  return round === 0 && curly === 0;
}
const awk = (a, cwd) => {
  let i = 0; for (; i < a.length && flag(a[i]); i++) { if (a[i].glob && !a[i].quoted) return false; if (/^-[Fv]$/.test(a[i].t)) { if (!a[++i]) return false; } else if (!/^-(F.+|v\w+=.*)$/.test(a[i].t)) return false; }
  return !!a[i] && a[i].quoted && awkShows(a[i].t) && !a.slice(i + 1).some(flag) && reads()(a.slice(i + 1), cwd);
};

const OK = {
  awk, gawk: awk, zramctl: only1(/^(-[nb]|--(noheadings|bytes|raw|output-all|output=[\w,%-]+))$/, /^\/dev\/zram\d+$/),
  swapon: a => a.some(w => /^(-s|--summary|--show(=.*)?)$/.test(w.t)) && only1(/^(-s|--(summary|show(=[\w,]+)?|noheadings|raw|bytes))$/)(a),
  sysctl: a => a.length > 0 && only1(/^(-[aAnNe]+|--(all|names|values|ignore))$/, /^[\w./-]+$/)(a),                          // "name=value" writes
  'tuned-adm': a => a.length > 0 && a.length < 3 && /^(active|list|recommend|verify)$/.test(a[0].t) && only1(/^$/, /^\w+$/)(a), powerprofilesctl: a => a.length === 0 || (a.length === 1 && /^(get|list|list-holds)$/.test(a[0].t)),
  cpupower: a => a.length > 0 && /^(frequency-info|idle-info|info)$/.test(a[0].t) && only1(/^-[a-z]$|^--[a-z-]+$/, /^(frequency-info|idle-info|info)$/)(a), vmstat: both(only1(/^-[afmnsdDtwy]+$/, /^\d+$/), times), iostat: both(only1(/^-[cdhkmNstxyz]+$/, /^\d+$/), times),
  top: a => a.some(w => /^-b/.test(w.t)) && a.some(w => /^-b?n\d*$/.test(w.t)) && only1(/^-(b|b?n\d*|[Hci1]|o|w\d*)$/, /^(\d+|[+-]?%?[A-Z]+)$/)(a),
  btrfs: a => words(a).length >= 2 && /^(filesystem|fi) (usage|df|show)$|^subvolume list$|^scrub status$/.test(words(a).slice(0, 2).join(' ')) && only1(/^(-[hTt]|--(human-readable|si|raw))$/, /^[\w./-]+$/)(a), 'gnome-extensions': first('list', 'info', 'show'),
  command: a => a.length > 1 && /^-[vV]$/.test(a[0].t), type: only(/^-[atpP]+$/),               // 2.201: is there such a program?
  pwd: () => true, true: () => true, false: () => true, echo: () => true, printf: without(/^-v/), uname: () => true, uptime: () => true, free: () => true, nproc: () => true, arch: () => true,
  whoami: () => true, id: () => true, groups: () => true, basename: () => true, dirname: () => true, which: () => true, whereis: () => true, realpath: () => true, readlink: () => true,
  ls: () => true, stat: () => true, df: () => true, du: without(/^--f/), tree: only(/^(-[adfilpsughDFCnLrtUvxJXPIAS]+|--(noreport|dirsfirst|filesfirst|filelimit|du|prune|sort|matchdirs|ignore-case|inodes|device|timefmt)(=.*)?)$/), lsmod: none, lscpu: () => true, lsmem: () => true, lsblk: () => true, findmnt: () => true,
  lspci: only(/^(-[vknmtxbDP]+|-[vknmtxbDP]*[sd].*)$/), lsusb: () => true, modinfo: () => true, ps: a => !a.some(w => /e/.test(w.t) && !flag(w) && /^[a-z]+$/.test(w.t)), sensors: only(/^(-[fuAj]+|--(fahrenheit|no-adapter))$/), lshw: only(/^-(short|businfo|html|json|xml|numeric|quiet|sanitize|class|C|c|disable|enable|notime)$/), getenforce: none, sestatus: () => true, getent: first('hosts', 'passwd', 'group', 'services'),
  python3: (a, at) => ofSystem('python3') && python(a, at), pip: a => ofSystem('pip') && pip(a), pip3: a => ofSystem('pip3') && pip(a),
  file: both(only(/^(-[bihLkNnrp0]+|--(brief|mime|mime-type|mime-encoding|dereference|no-dereference|keep-going|raw))$/), kinds), wc: both(only(/^(-[clmwL]+|--(bytes|chars|lines|words|max-line-length|total=\w+))$/), reads()), cat: reads(), tac: reads(), nl: reads(), ...Object.fromEntries(['md5sum', 'sha1sum', 'sha256sum', 'b2sum'].map(n => [n, both(only(/^(-[bt]|--(binary|text|tag))$/), kinds)])), head, tail: head, grep, egrep: grep, fgrep: grep, zcat: reads(),
  cmp: both(only(/^(-[bls]+|--(print-bytes|verbose|silent|quiet))$/), reads()), diff: both(only(/^(-[ubwBiqsy]+|--(brief|unified|side-by-side|colou?r|report-identical-files))$/), reads()),
  // 2.204: also of a file ("cut -d, -f1 sales.csv | sort | uniq -c" was asked about); uniq's second file is one it writes
  cut: (a, cwd) => reads()(a.filter(w => flag(w) || !(w.t.length <= 1 || /^[\d,-]+$/.test(w.t))), cwd), tr: () => true, column: (a, cwd) => reads()(a.filter(w => w.t.length !== 1), cwd),
  sort: both(only(/^-[bdfghinrsuVzt:;,|.kM0-9]+$/), (a, cwd) => reads()(a.filter(w => w.t.length > 1 && !/^\d+(,\d+)?$/.test(w.t)), cwd)), uniq: both(only(/^-[cdDiuzfsw0-9]+$/), (a, cwd) => words(a).filter(t => !/^\d+$/.test(t)).length <= 1 && reads()(a.filter(w => !/^\d+$/.test(w.t)), cwd)), rev: reads(),
  sed: (a, cwd) => a.length >= 2 && a[0].t === '-n' && /^\d+(,(\d+|\$))?p$/.test(a[1].t) && reads()(a.slice(2), cwd),
  date: a => a.every((w, i) => w.t.startsWith('+') || /^(-u|--utc|-R|-I\w*|--iso-8601.*|-d.*|--date(=.*)?)$/.test(w.t) || (i > 0 && !flag(w) && /^(-d|--date)$/.test(a[i - 1].t))),
  find: a => without(/^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls|files0-from)$/)(sums(a)),
  ss: only(/^(-[HOnraloempiSstudwx046zZTb]+|--(numeric|resolve|all|listening|options|extended|memory|processes|info|summary|tcp|udp|raw|unix|ipv4|ipv6|no-header|oneline))$/), vainfo: () => true, vulkaninfo: only(/^--summary$/), glxinfo: only(/^-B$/), clinfo: only(/^-l$/),
  'nvidia-smi': a => a.every(w => /^(-L|-q|--query-[a-z-]+=.*|--format=.*)$/.test(w.t)),
  journalctl: both(without(REMOTE), only(/^(-[beknprxuaq0-9]+|--(no-pager|user|system|dmesg|boot|since|until|unit|priority|lines|reverse|output|list-boots|grep|catalog|no-hostname|all|quiet|disk-usage|user-unit)(=.*)?|-o|-g|-S|-U|-t)$/)),
  dmesg: only(/^(-[THkulxtfLP]+|--(ctime|human|kernel|level|facility|decode|nopager|color|reltime|since|until)(=.*)?)$/),
  hostnamectl: a => none(a) || (a.length === 1 && a[0].t === 'status'), timedatectl: both(without(REMOTE), first('', 'status', 'show', 'list-timezones', 'timesync-status')), localectl: both(without(REMOTE), first('', 'status', 'list-locales', 'list-keymaps')),
  loginctl: both(without(REMOTE), first('', 'list-sessions', 'list-users', 'session-status', 'show-session', 'user-status')),
  systemctl: both(without(REMOTE), first('', 'status', 'show', 'cat', 'is-active', 'is-enabled', 'is-failed', 'is-system-running', 'get-default', 'list-units', 'list-unit-files', 'list-timers', 'list-sockets', 'list-dependencies', 'list-jobs')),
  'systemd-analyze': a => only1(/^--(no-pager|user|system|fuzz=\w+)$/, /^[\w@.-]+$/)(a) && (words(a).length === 0 || (words(a).length === 1 && /^(time|blame)$/.test(words(a)[0])) || words(a)[0] === 'critical-chain'), coredumpctl: a => none(a) || (words(a)[0] === 'list' || words(a)[0] === 'info') && only(/^--(no-pager|since|until|reverse)(=.*)?$/)(a), resolvectl: first('', 'status', 'query', 'dns', 'statistics'),
  rpm: a => a.length > 0 && /^(-q[a-zA-Z]*|--query)$/.test(a[0].t) && a.slice(1).every(w => !flag(w) || /^(-q?[ailcdsRfpv]+|--(all|info|list|query|last|changelog|requires|provides|scripts|file|whatprovides|whatrequires|qf|queryformat|configfiles)(=.*)?)$/.test(w.t)) && !a.some(w => /%\(|%\{lua/i.test(w.t)),
  flatpak: first('list', 'info', 'remotes', 'search', 'history', 'remote-ls', 'remote-info'), strings: both(only(/^-(a|n\d*|\d+)$/), (a, cwd) => reads()(a.filter(w => !/^\d+$/.test(w.t)), cwd)), fwupdmgr: first('get-devices', 'get-updates', 'get-upgrades', 'security', 'get-history', 'get-remotes'),
  mokutil: a => a.length === 1 && /^(--sb-state|--list-enrolled|-l|--list-new|-N)$/.test(a[0].t), rfkill: first('', 'list'), boltctl: first('', 'list', 'info'), lsinitrd: none,
  efibootmgr: a => a.every(w => /^(-v|-u|--verbose|--unicode)$/.test(w.t)), grubby: a => a.length === 1 && /^--(info=.*|default-kernel|default-index|default-title)$/.test(a[0].t),
  bluetoothctl: a => a.length > 0 && ['show', 'devices', 'info', 'list'].includes(a[0].t), pactl: both(without(/^(-s|--s)/), first('info', 'list', 'get-default-sink', 'get-default-source', 'get-sink-volume', 'get-source-volume', 'get-sink-mute', 'get-source-mute')), wpctl: first('status', 'inspect', 'get-volume'),
  gsettings: first('get', 'list-schemas', 'list-keys', 'list-recursively', 'list-relocatable-schemas', 'list-children', 'range', 'describe', 'writable'), xrandr: a => a.every(w => /^--(query|listmonitors|listproviders|verbose|current)$/.test(w.t)),
  ip: a => { if (!a.every(w => !flag(w) || /^-(br|brief|c|color|4|6|s|d|j|p|o)$/.test(w.t))) return false; const w = words(a); return /^(a|addr|address|l|link|r|route|neigh|rule)$/.test(w[0] || '') && (w.length === 1 || /^(show|list|ls|get)$/.test(w[1])); },
  nmcli: a => {
    if (a.some(w => /^(-s|--show-secrets|-a|--ask|-w|--wait)$/.test(w.t))) return false;
    const w = words(a.filter((x, i) => !(i > 0 && /^(-f|--fields|-g|--get-values|-m|--mode)$/.test(a[i - 1].t))));
    if (!w.length) return true;
    if (/^(g|general)$/.test(w[0])) return w.length === 1 || w[1] === 'status';
    if (/^(d|dev|device)$/.test(w[0])) return w.length === 1 || /^(status|show)$/.test(w[1]) || (w[1] === 'wifi' && (w.length === 2 || w[2] === 'list'));
    if (/^(c|con|connection)$/.test(w[0])) return w.length === 1 || w[1] === 'show';
    return /^(r|radio)$/.test(w[0]) && w.length === 1;
  },
};
OK.dnf = OK.dnf5 = a => {
  if (a.length === 1 && /^--(help|version)$/.test(a[0].t)) return true;
  if (a.some(w => w.t === '--assumeno')) { const w = words(a); return only1(/^(--assumeno|-q|-C|--quiet|--cacheonly|--refresh)$/, /^[\w+@:][\w.+@:-]*$/)(a) && /^(install|remove|autoremove|upgrade|update)$/.test(w[0] || '') && !w.some(t => /\.rpm$/.test(t)); }   // what would happen
  if (!a.every(w => !flag(w) || /^(-q|-C|--quiet|--cacheonly|--installed|--available|--upgrades|--all|--enabled|--disabled|--showduplicates|--refresh|--userinstalled|--unneeded|--extras|--autoremove|--duplicates|--installonly|--latest-limit=-?\d+|--enablerepo=[\w*-]+|--disablerepo=[\w*-]+|--repo=[\w*-]+)$/.test(w.t))) return false;
  const w = words(a);
  return /^(info|list|search|repoquery|provides|repolist|repoinfo|check-upgrade|check-update|updateinfo|advisory)$/.test(w[0] || '') || (/^(history|group|module|copr)$/.test(w[0] || '') && /^(list|info)$/.test(w[1] || ''));
};

// 2.203: git, asked what there is: status, log, diff and the like. A project's own settings can name programs that these start
// (fsmonitor, filters, an external diff), so its .git/config may hold nothing but plain lines. The user's own ~/.gitconfig is theirs.
const LOG = '-\\d+|-n\\d*|--max-count=\\d+|--oneline|--graph|--decorate(?:=\\w+)?|--all|--abbrev-commit|--no-merges|--merges|--follow|--reverse|--date=[\\w:-]+|--(?:since|until|after|before|author|grep)=.*|--(?:format|pretty)(?:=.*)?',
  DIFF = '--stat|--shortstat|--numstat|--name-only|--name-status|--cached|--staged|--no-color|--color=never|--word-diff|-w|-b|-U\\d+|-p|--patch|--summary';
const opts = (...x) => new RegExp(`^(?:${x.join('|')}|--)$`);
const GIT = {
  status: [opts('-s', '-b', '-sb', '-uno', '-uall', '--short', '--branch', '--long', '--porcelain(?:=v[12])?', '--untracked-files(?:=\\w+)?', '--ignored')], log: [opts(LOG, DIFF)], show: [opts(LOG, DIFF)], diff: [opts(DIFF)],
  shortlog: [opts('-s', '-n', '-e', '-sn', '-sne', '--all'), 1], blame: [opts('-w', '-L\\d+,\\d+')], 'ls-files': [opts('-m', '-o', '-s', '--modified', '--others', '--cached', '--exclude-standard')],
  'rev-parse': [opts('--show-toplevel', '--abbrev-ref', '--short', '--is-inside-work-tree', '--git-dir', '--verify')], describe: [opts('--tags', '--always', '--dirty', '--long')],
  branch: [opts('--show-current', '--list', '-a', '-r', '-v', '-vv', '--all'), 0], remote: [opts('-v', '--verbose'), 0], tag: [opts('-l', '--list'), 0],        // 0: with a name they make something
};
const CONFIG = /^\s*(?:[#;].*|\[(?:core|user|init|(?:remote|branch) "[^"\\]*")\]|(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|symlinks|precomposeunicode|name|email|defaultbranch|url|fetch|pushurl|remote|merge|rebase|autocrlf|eol)\s*=.*)?$/i;
// Projects inside the project (mode 160000 in the list git keeps) are looked into with settings of their own.
function holdsProjects(git) {
  let b; try { b = fs.readFileSync(path.join(git, 'index')); } catch { return false; }        // nothing added yet
  if (b.toString('latin1', 0, 4) !== 'DIRC' || b.readUInt32BE(4) > 3) return true;            // not followed here
  for (let n = b.readUInt32BE(8), at = 12; n > 0; n--) {
    if ((b.readUInt32BE(at + 24) & 0o170000) === 0o160000) return true;
    const name = at + 62 + (b.readUInt16BE(at + 60) & 0x4000 ? 2 : 0), end = b.indexOf(0, name); if (end < 0) return true;
    at += (end - at + 8) & ~7;
  }
  return false;
}
function gitLooks(a, cwd) {
  let at = cwd, i = 0;
  for (; i < a.length && flag(a[i]); i++) { if (a[i].t === '--no-pager') continue; if (a[i].t !== '-C' || !a[i + 1] || a[i + 1].glob) return false; at = path.resolve(at, a[++i].t); }
  const [sub, ...rest] = a.slice(i), g = sub && !sub.quoted && Object.prototype.hasOwnProperty.call(GIT, sub.t) && GIT[sub.t]; if (!g || !mayRead(at, at)) return false;
  let top = at; while (!fs.existsSync(path.join(top, '.git'))) { if (top === path.dirname(top)) return false; top = path.dirname(top); }
  try { if (!fs.lstatSync(path.join(top, '.git')).isDirectory() || !fs.readFileSync(path.join(top, '.git', 'config'), 'utf8').split('\n').every(l => CONFIG.test(l))) return false; } catch { return false; }
  try { if (fs.existsSync(path.join(top, '.git', 'hooks', 'post-index-change')) || holdsProjects(path.join(top, '.git'))) return false; } catch { return false; }
  // Words are names inside the project: git diff also compares two files from anywhere.
  return rest.every(w => (flag(w) ? g[0].test(w.t) : g[1] !== 0 && !/^\/|(^|[/:])\.\.(\/|$)/.test(w.t) && !SECRET.test(w.t.replace(/^[^:]*:/, ''))));
}
OK.git = gitLooks;

const NAMES = new Set(['ls', 'stat', 'find', 'du', 'df', 'tree', 'readlink', 'realpath', 'basename', 'dirname', 'which', 'whereis', 'echo', 'printf', 'findmnt', 'rpm', 'dnf', 'dnf5', 'command', 'type', 'git', 'btrfs', 'zramctl']);

// "blender --version": a program of the system itself, asked only for its version.
const NOT_ASKED = /^(reboot|poweroff|halt|shutdown|init|telinit|runlevel)$/;
function ofSystem(name) {
  if (!/^[A-Za-z0-9][\w.+-]*$/.test(name) || NOT_ASKED.test(name)) return false;
  for (const d of String(process.env.PATH || '').split(':').filter(Boolean)) {
    try { const f = fs.realpathSync(path.join(d, name)), st = fs.statSync(f); return st.isFile() && st.uid === 0 && !(st.mode & 0o022) && under(f, '/usr'); } catch { /* the next folder */ }
  }
  return false;
}

// One simple command that only looks: the folder the next one runs in (a "cd" moves it). null: it does more, or it is not known.
function looksOnce([name, ...args], at) {
  if (name.quoted || name.glob) return null;
  if (name.t === 'cd') return args.length > 1 || (args[0] && (args[0].glob || args[0].t === '-')) ? null : path.resolve(at, args[0] ? args[0].t : os.homedir());
  if (args.length === 1 && args[0].t === '--version' && !args[0].quoted && ofSystem(name.t)) return at;
  const f = Object.prototype.hasOwnProperty.call(OK, name.t) && OK[name.t];
  if (typeof f !== 'function' || !f(args, at)) return null;
  // Whatever the program: no word of it may be a file that is not to be read (these only name or list files).
  if (!NAMES.has(name.t) && args.some(w => !flag(w) && w.t && fs.existsSync(path.resolve(at, w.t)) && !mayRead(w.t, at))) return null;
  return at;
}
// 2.209: "for s in cups bluetooth; do printf "%s %s\n" "$s" "$(systemctl is-active $s)"; done": the loop is written out, once for each plain
// word, and that is judged. The name is a small one of the model's own (never PATH), and pieces in quotes stay whole.
const PIECE = String.raw`(?:'[^']*'|"(?:[^"\x60\\]|\\[ntr])*"|[^'"\x60\\#])`, LOOP = new RegExp(String.raw`^(${PIECE}*?(?:[;\n]|&&)|)\s*for\s+([a-z][a-z_]{0,19})\s+in\s+([\w@.:+\/-]+(?:[ \t]+[\w@.:+\/-]+){0,60})\s*[;\n]\s*do\s(${PIECE}*?)[;\n]\s*done(?=\s*(?:$|[;\n|]))`);
function writtenOut(text) {
  let s = text;
  for (let n = 0; n < 4; n++) {
    const m = LOOP.exec(s); if (!m) return s;
    const name = new RegExp(`\\$(?:${m[2]}(?!\\w)|\\{${m[2]}\\})`, 'g'), parts = m[4].match(/'[^']*'|[^']+/g) || [];
    if (/\b(?:for|while|until|do|done|read|unset|export)\b/.test(m[4].replace(/'[^']*'|"[^"]*"/g, '')) || parts.some(p => p[0] === "'" && p.search(name) >= 0) || new RegExp(`\\b${m[2]}=`).test(m[4])) return s;
    s = `${m[1]} ${m[3].trim().split(/\s+/).map(v => m[4].replace(name, () => v)).join('\n')}\n${s.slice(m[0].length).replace(/^\s*\|/, ' : |')}`.replace(/\n : \|/, ' |');
  }
  return s;
}
// "$(systemctl is-active cups)" between double quotes, for echo and printf alone: what it gives is only shown. The mark stands for it.
const GIVEN = '\ue000';
function withGiven(text, cwd) {
  if (text.includes(GIVEN) || text.includes('$((') || /\bcd\b/.test(text)) return text;
  return text.replace(/'[^']*'|"[^"`]*"/g, q => (q[0] === "'" ? q : q.replace(/\$\(([^()'"`$\\]*)\)/g, (all, c) => (onlyLooks(c, cwd) ? GIVEN : all))));
}
// Does this command only look? cwd: the folder it runs in.
function onlyLooks(command, cwd = os.homedir()) {
  const cmds = split(withGiven(writtenOut(String(command).replace(/\$\?/g, '0')), cwd));      // "$?" is a number, the exit code
  if (!cmds || !cmds.length) return false;
  if (cmds.some(c => c.some(w => w.t.includes(GIVEN)) && !(/^(?:echo|printf)$/.test(c[0].t) && !c[0].quoted))) return false;
  let at = cwd;
  return cmds.every(c => (at = looksOnce(c, at)) !== null);
}

module.exports = { onlyLooks, looksOnce, mayRead, split };
