// Oakbloom Core - "This computer" (2.174 Linux, 2.176 Windows): in a chat where the user switched it on, the model's commands run on the
// computer itself instead of in the sealed workspace: installing a driver, changing a setting, finding out why something
// does not work. The tools have the workspace's names, so a chat has one kind or the other, never both.
//   - What only looks runs at once (lib/readonly.js decides, from a list of what is known). Everything else waits for the
//     user's yes, each time, with the whole command or the changed lines on the card.
//   - Administrator rights: "sudo" in a command asks through the system's own password window (pkexec), or on the
//     terminal by sudo itself. The password never passes through Oakbloom or the model.
//   - Every change is written down in data/computer/changes.log, and settings files are copied before they are changed.
//   - Windows: PowerShell instead of bash, and Windows' own question for administrator rights (lib/computerwin.js).
//   - Documents (Word, Excel, PowerPoint, PDF) are made in the folder where the user works, after the same yes (2.178), and
//     read_file reads them and pictures too. "Yes to all" covers changes of plain files in that one folder, in that chat only.
//   - A folder's own AGENTS.md (or CLAUDE.md, OAKBLOOM.md) is told to the model, as Claude Code does.
//   - A plain install is one step with one yes and one password, the libraries it lacks included (lib/installs.js, 2.188).
//   - Pages made here are opened and tried out in the hidden browser, behind a fence (lib/ownpages.js, 2.188).
//   - From the "oakbloom" command (terminal.js) the commands run in that terminal, not here: the Core sends them there.
'use strict';
const fs = require('node:fs');
const { cut } = require('./plainsteps');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const platform = require('./platform');
const edit = require('./edit');
const docs = require('./docs');
const { build } = require('./office');
const { searchFiles } = require('./searchfiles');
const wayback = require('./wayback');
const notasked = require('./notasked');
const readonly = require(platform.WIN ? './readonlywin' : './readonly');
const { onlyLooks, mayRead } = readonly;
const samejob = require('./samejob');
const installs = require('./installs');
const ownpages = require('./ownpages');
const preview = require('./preview');
const WIN = platform.WIN ? require('./computerwin') : null;

const OUT_CAP = 16000, LOOK_SECS = 120, CHANGE_SECS = 1800, MAX_SECS = 7200, COPY_MAX = 5 * 1024 * 1024, COPY_ONE = 200 * 1024 * 1024, READ_CHARS = 16000, NOTES_CHARS = 8000, PICTURE_MAX = 8 * 1024 * 1024;
const DOCUMENT = /\.(docx|xlsx|pptx|pdf)$/i, READS = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm|doc|xls|ppt)$/i, PICTURE = /\.(png|jpe?g|gif|webp)$/i, TEXTS = /\.(html?|svg|css|js|mjs|py|txt|md|json|csv|ics)$/i;

// "sudo" for commands started from Oakbloom's window, which have no terminal to type a password in: the system's own window.
const SUDO = `#!/bin/bash
# Written by Oakbloom: "sudo" asks through the system's password window (polkit).
user=root; shell=0
while [ $# -gt 0 ]; do
  case "$1" in
    -u|--user) user="$2"; shift 2 ;;
    --user=*) user="\${1#*=}"; shift ;;
    -E|-H|-n|-S|-A|-k|-b|--preserve-env*|--set-home|--non-interactive|--stdin|--askpass) shift ;;
    -s|-i|--shell|--login) shell=1; shift ;;
    -v|-K|--validate) exit 0 ;;
    --) shift; break ;;
    -*) echo "sudo: the option $1 does not work here; leave it out" >&2; exit 1 ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || { echo "sudo: give the command to run" >&2; exit 1; }
command -v pkexec >/dev/null || { echo "sudo: this computer has no password window (polkit is not installed), and you cannot install it. The user does that once, in a terminal of their own: /usr/bin/sudo dnf install polkit. Tell them, and stop here" >&2; exit 1; }
case "$1" in [A-Za-z_]*=*) set -- env "$@" ;; esac
[ "$shell" = 1 ] && set -- /bin/bash -c "$*"
pkexec --user "$user" --keep-cwd "$@"; rc=$?
[ $rc = 126 ] && echo "sudo: the user closed the password window, so this was not done. That is a no: do not do it another way, ask them" >&2
[ $rc = 127 ] && echo "sudo: the password was not given, or there is no password window here (then it works from the oakbloom command in a terminal). Tell the user, and stop here: do not do it another way" >&2
exit $rc
`;
// umask: Oakbloom itself runs with 077, and a settings file made that way could not be read by the programs it is for.
// The folder a command ends in is where the next one starts.
const WRAP = 'umask 022; cd -- "$OAK_CWD" 2>/dev/null || cd; __oak=$OAK_PWD; unset OAK_CWD OAK_PWD; trap \'pwd -P > "$__oak" 2>/dev/null\' EXIT; eval "$1"';

// ---------- what a change can break, said on the card ----------
const RISKS = [
  [/\b(?:dnf5?|rpm)\b[^|;&]*\s(?:install|reinstall|upgrade|update|-(?!\w*[qVK])\w*[iUF]\w*)\b[^|;&]*\s\S+\.rpm\b/, 'This installs a package file. Nobody checks who made it, as is done for the system\'s own packages.'],
  [/--no-?gpg-?checks?\b|--nosignature\b|--nodigest\b|\bgpgcheck=(?:0|false|no)\b|--allow-unauthenticated\b|--trusted-host\b|\bcurl\b[^|;&]*\s(?:-\w*k\w*|--insecure)(?=\s)|--no-check-certificate\b/i, 'This skips the check that a program or a download is genuine.'],
  [/\b(mkfs(\.\w+)?|wipefs|fdisk|sfdisk|gdisk|sgdisk|parted|shred|cryptsetup|blkdiscard|lvremove|vgremove|pvremove)\b|\bdd\b[^|;]*\bof=/, 'This can erase a whole disk. Check the disk name.'],
  [/\brm\s+(?:[^\s|;&]+\s+)*?-[a-zA-Z]*[rR]|\brm\s+[^|;&]*--recursive|\bfind\b.*-delete|\brsync\b.*--delete/, 'This deletes files. Up to 200 of your own go to the trash; more, hidden ones and those outside your home folder are gone for good.'],
  [/\b(curl|wget)\b.*\|\s*(sudo\s+)?(\w+=\S+\s+)*(ba|z|da)?sh\b|\b(ba)?sh\s+(-c\s+)?["']?[<$]\(\s*(curl|wget)/, 'This runs a program straight from the internet, unchecked.'],
  [/\b(dnf5?|rpm|flatpak)\b.*\s(remove|erase|autoremove|swap|uninstall|distro-sync|downgrade|-e|--erase|--allowerasing|--nodeps)\b/, 'This removes or replaces programs. Others may need them.'],
  [/\/boot\b|\bgrub2?-|\bgrubby\b|\bdracut\b|\befibootmgr\b|\bmokutil\b|\bakmods\b|\bkernel-install\b|\/etc\/(fstab|crypttab|default\/grub)|\bdnf5?\b.*\s(install|remove|upgrade|update)\b.*\b(kernel|akmod|kmod)/, 'This changes how the computer starts.'],
  [/\bch(mod|own)\s+(?:[^\s|;&]+\s+)*-[a-zA-Z]*R/, 'This changes the rights of many files at once.'],
  [/\b(setenforce|semanage|firewall-cmd|ufw|iptables|nft|visudo|sshd|passwd|usermod|userdel|useradd|gpasswd)\b|\/etc\/(sudoers|ssh|pam\.d|selinux)/, 'This changes the computer\'s security.'],
  [/\b0\.0\.0\.0\b/, 'Other computers in your network may be able to open this.'],
  [/\b(reboot|poweroff|shutdown|halt)\b|\bsystemctl\s+(reboot|poweroff|suspend|hibernate|isolate|rescue|emergency)\b|\bloginctl\s+terminate|\bsystemctl\s+(?:\S+\s+)*(stop|restart|disable|mask)\s+(?:\S+\s+)*(gdm|display-manager)/, 'This closes your programs. Save your work first.'],
];
RISKS.push([/\bmitigations=off\b|\bselinux=0\b|\bnopti\b|\bnospectre_v\d\b/, 'This turns off protection against attacks, for very little speed.']);
// 2.209: "optimize my PC" with Qwen 4 turned off the service that finds printers, among others: what stops working stands on the card.
const SERVICES = [
  [/avahi/, 'Printers and other devices in your network may no longer be found.'], [/cups/, 'Printing stops working.'], [/bluetooth/, 'Bluetooth stops working: headphones, mouse, keyboard.'],
  [/ModemManager/, 'Mobile internet through a SIM card or a USB modem stops working.'], [/NetworkManager(?!-wait)|wpa_supplicant|iwd|systemd-(?:networkd|resolved)/, 'The internet connection may stop working.'],
  [/packagekit/i, 'The Software app may no longer find or install updates.'], [/dnf\S*-automatic|fwupd/, 'Some updates are no longer fetched by themselves.'], [/systemd-oomd|earlyoom/, 'When the memory is full, the whole computer may hang instead of one program closing.'],
  [/chronyd|systemd-timesyncd/, 'The clock is no longer set by itself.'], [/fstrim/, 'The SSD is no longer looked after by itself.'], [/pipewire|wireplumber|pulseaudio/, 'Sound stops working.'], [/upower|power-profiles-daemon|tuned|thermald/, 'Power saving and the battery display may stop working.'],
  [/firewalld|auditd/, 'This makes the computer less protected.'], [/smartd/, 'You are no longer told when a disk begins to fail.'], [/udisks2|gvfs/, 'USB sticks may no longer open by themselves.'],
];
const servicesOff = cmd => { const out = []; for (const m of String(cmd).matchAll(/\bsystemctl\s+(?:-\S+\s+)*(?:stop|disable|mask)\s+([^;&|\n]+)/g)) for (const [re, t] of SERVICES) if (re.test(m[1]) && !out.includes(t)) out.push(t); return out; };
const warningsFor = cmd => WIN ? WIN.warningsFor(cmd) : [...RISKS.filter(([re]) => re.test(cmd)).map(r => r[1]), ...servicesOff(cmd)];
// Never right, whatever the user is asked: everything on the disk, or the whole home folder.
function hopeless(cmd, home = os.homedir()) {
  if (WIN) return WIN.hopeless(cmd, home);
  const h = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\brm\\s+(?:-\\S+\\s+)*-(?:[a-zA-Z]*[rR][a-zA-Z]*|-recursive)\\s+(?:-\\S+\\s+)*["']?(?:/|/\\*|~/?|~/\\*|\\$\\{?HOME\\}?/?|\\$\\{?HOME\\}?["']?/\\*|${h}/?|${h}/\\*|/(?:etc|usr|boot|home|var|bin|lib|lib64)/?\\*?)["']?\\s*(?:$|[;&|\\n])`).test(cmd);
}
// Shown exactly as it is: characters that hide or reorder text are written out, so the card cannot show another command.
const visible = s => String(s == null ? '' : s).replace(/\r\n/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, c => `\\u{${c.codePointAt(0).toString(16)}}`);

// The lines that differ, for the card: what goes (-) and what comes (+), with a line around them.
function changed(before, after) {
  const a = before.split('\n'), b = after.split('\n');
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return [...(s ? ['  ' + a[s - 1]] : []), ...a.slice(s, a.length - e).map(l => '- ' + l), ...b.slice(s, b.length - e).map(l => '+ ' + l), ...(e ? ['  ' + a[a.length - e]] : [])].join('\n');
}

function clip(s) {
  s = String(s || '');
  return s.length <= OUT_CAP ? s : s.slice(0, OUT_CAP / 4) + `\n… (${s.length - OUT_CAP} characters left out) …\n` + s.slice(-OUT_CAP * 3 / 4);
}

function system() {
  if (WIN) return WIN.system();
  let name = 'Linux';
  try { name = (/^PRETTY_NAME="?([^"\n]+)/m.exec(fs.readFileSync('/etc/os-release', 'utf8')) || [])[1] || name; } catch { /* as it is */ }
  return name;
}

// The part of a long text from line `from`, in whole lines, and where to read on.
function part(text, from) {
  const lines = String(text).split('\n'), at = Math.max(1, parseInt(from, 10) || 1), out = []; let n = 0, i = at - 1;
  for (; i < lines.length && (n + lines[i].length < READ_CHARS || !out.length); i++) { out.push(lines[i].slice(0, READ_CHARS)); n += lines[i].length + 1; }
  return { text: out.join('\n') + (i < lines.length ? `\n[Lines ${at}-${i} of ${lines.length}. Read on with from_line ${i + 1}.]` : ''), lines: lines.length };
}
// What a document holds, for the card: its text, or the rows of its sheets.
function inside(a) {
  if (!/\.xlsx$/i.test(String(a.path || '').trim())) return [a.title && `# ${a.title}`, a.markdown || a.content || (a.slides ? JSON.stringify(a.slides, null, 1) : '')].filter(Boolean).join('\n\n');
  let sheets; try { sheets = require('./office').sheetsOf(a); } catch { return typeof a.sheets === 'string' ? a.sheets : JSON.stringify(a.sheets, null, 1); }
  const cell = c => (c && typeof c === 'object' ? JSON.stringify(c) : String(c == null ? '' : c));
  return (Array.isArray(sheets) ? sheets : [{ rows: a.rows || [] }]).map(x => `${x.name ? `## ${x.name}\n` : ''}${(x.rows || []).map(r => (Array.isArray(r) ? r : [r]).map(cell).join('  |  ')).join('\n')}`).join('\n\n');
}
// The user wrote about a document, so the tool that makes them is offered from the start (its text costs about 330 tokens).
// 2.216: make_reminder is there when a reminder or a calendar is spoken of.
const ABOUT_REMINDERS = /remind|calend|\.ics\b|\balarms?\b|appointment|påminn|påminnelse|kalender|erinner|termin(?!al)|rappel|recu[eé]rda|recordatorio/iu;
const ABOUT_DOCUMENTS = /(?<!\p{L})(word|excel|power ?point|docx|xlsx|pptx|pdf|documents?|dokument\p{L}*|doc|spread ?sheets?|kalkyl\p{L}*|kalkulation\p{L}*|tabelle\p{L}*|workbook|arbetsbok\p{L}*|slides?|slide ?show|presentation\p{L}*|präsentation\p{L}*|bildspel\p{L}*|\p{L}*rapport\p{L}*|reports?|\p{L}*bericht\p{L}*|letters?|brev\p{L}*|brief|cv|resume|résumé|budget\p{L}*|invoices?|faktur\p{L}*|rechnung\p{L}*|informe|carta|lettre)(?!\p{L})/iu;

// The user wrote about a page or a game, so the tool that looks at one is there from the start (about 180 tokens).
const ABOUT_PAGES = /(?<!\p{L})(games?|\p{L}*spel(et|en)?|web ?(pages?|sites?|apps?)|html|svg|webb?(sid|plats)\p{L}*|hemsid\p{L}*|canvas|webgl|three\.?js|webseite\p{L}*|spiel)(?!\p{L})/iu;
// Making something on this computer reachable from the whole internet: only when the user wrote about that.
const TUNNEL = /\b(cloudflared|ngrok|localtunnel|zrok|localhost\.run|serveo(\.net)?|tailscale\s+funnel|pagekite|loca\.lt)\b|\bssh\b[^|;&]*\s-[a-zA-Z]*R/i;
const WANTS_TUNNEL = /tunnel|tunna|cloudflare|ngrok|zrok|serveo|tailscale|pagekite|\bssh\b|public|publik|offentlig|share|dela\b|online|internet|öffentlich|teilen/i;

function make({ dataDir, log = () => {}, hint = async () => '' }) {
  const dir = path.join(dataDir, 'computer'), LOG = path.join(dir, 'changes.log'), COPIES = path.join(dir, 'copies'), BIN = path.join(dir, 'bin');
  const termed = new Set();                                  // chats that were in a terminal
  const places = new Map();                                  // chat -> the folder its commands are in
  const trusted = new Map();                                 // chat -> the folders where the user said yes to every file change
  const expected = new Map();                                // chat -> the install command the user already said yes to on its card (2.182)
  // 2.190: chat -> the commands the user said yes to, the scripts changed since then without a card of their own (count: in
  // which order), and the pages that a command builds from another file.
  const chats = new Map(), of = id => { if (!chats.has(id)) chats.set(id, { yes: new Map(), jobs: new Map(), quiet: new Map(), built: new Map(), count: 0 }); return chats.get(id); };
  const MADE = path.join(dir, 'made.json');                  // the files made in this mode, so the chat's buttons can open these and no others
  let ready = false;
  function prepare() {
    if (ready) return;
    fs.mkdirSync(COPIES, { recursive: true, mode: 0o700 }); fs.mkdirSync(BIN, { recursive: true });
    if (!WIN) { fs.writeFileSync(path.join(BIN, 'sudo'), SUDO, { mode: 0o755 }); fs.chmodSync(path.join(BIN, 'sudo'), 0o755); }
    ready = true;
  }
  const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const slashes = f => f.replace(/\\/g, '/');
  const madeList = () => { try { return JSON.parse(fs.readFileSync(MADE, 'utf8')); } catch { return []; } };
  const madeOne = f => { prepare(); const n = slashes(f); fs.writeFileSync(MADE, JSON.stringify([...madeList().filter(x => x !== n), n].slice(-2000)), { mode: 0o600 }); return n; };
  // A file named by the chat's own buttons: its path, or null when it was not made here.
  const mine = f => (path.isAbsolute(String(f || '')) && madeList().includes(slashes(path.resolve(f))) ? path.resolve(f) : null);
  const note = text => { prepare(); fs.appendFileSync(LOG, text + '\n', { mode: 0o600 }); };

  // Copies of the files a change is about, made before it. Returns lines for the log and the result.
  // max: a command may name many files; the one that a step replaces is kept also when it is big (2.204).
  async function keep(files, keys = [], max = COPY_MAX) {
    const kept = [], not = [];
    const to = path.join(COPIES, stamp().replace(/[: ]/g, '-') + '-' + crypto.randomBytes(2).toString('hex'));
    for (const f of files) {
      try {
        const st = await fsp.stat(f);
        if (!st.isFile()) continue;
        if (st.size > max) { not.push(f); continue; }
        const at = path.join(to, WIN ? WIN.below(f) : f); await fsp.mkdir(path.dirname(at), { recursive: true, mode: 0o700 }); await fsp.copyFile(f, at); kept.push(at);
      } catch (e) { if (e.code !== 'ENOENT') not.push(f); }
    }
    for (const k of keys) {                                   // Windows: a registry key as a .reg file that puts it back
      const at = path.join(to, 'registry', `${k.replace(/[^\w.-]+/g, '-').slice(-120)}.reg`); await fsp.mkdir(path.dirname(at), { recursive: true });
      if (await WIN.exportKey(k, at)) kept.push(at);
    }
    return { kept, not };
  }
  // The files a command names: the ones in /etc, /boot and the home folder that are there.
  // 2.204: documents a program saves again, named without a folder, also inside the script it runs: a copy is made, and new cells can get the
  // look of the ones beside them (seen: the new heading "Pay" plain beside bold ones).
  // 2.208: "cd ~ && python3 …" from another folder: the names are looked for there too (seen: no copy was made, and the heading stayed plain).
  function cdsIn(cmd, cwd) {
    const out = [cwd]; let at = cwd;
    for (const m of String(cmd).matchAll(/(?:^|[;&|\n(]\s*)(?:cd|pushd|Set-Location|sl)(?:\s+(?:--|-(?:Literal)?Path))?(?:\s+((?:"[^"\n]*"|'[^'\n]*'|\\.|[^\s;&|<>()"'\\])+))?(?=\s*(?:$|[;&|\n)]))/gi)) {
      const to = (m[1] || '~').replace(/"([^"]*)"|'([^']*)'|\\(.)/g, (x, d, q, c) => (d ?? q ?? (WIN ? x : c)));
      at = path.resolve(at, to.replace(/^(~|\$HOME|\$\{HOME\}|\$env:USERPROFILE)(?=$|[\\/])/i, os.homedir())); if (!out.includes(at) && out.length < 6) out.push(at);
    }
    return out;
  }
  function savedAgain(cmd, cwd) {
    const dirs = cdsIn(cmd, cwd); let text = String(cmd); for (const m of text.matchAll(/[^\s"'`;|&<>()]+\.(?:py|js|sh|ps1)\b/g)) for (const d of dirs) try { const f = path.resolve(d, m[0].replace(/^~(?=[\\/])/, os.homedir())); if (fs.statSync(f).size < 200000) text += `\n${fs.readFileSync(f, 'utf8')}`; } catch { /* not there */ }
    if (!/\.save\(|to_excel|ExcelWriter|writeFile/.test(text)) return [];
    const out = new Set(); for (const m of text.matchAll(/["']([^"'\n]{1,300}\.(?:xls[xm]|docx|pptx))["']/gi)) for (const d of dirs) { const f = path.resolve(d, m[1].replace(/^~(?=[\\/])/, os.homedir())); try { if (fs.statSync(f).isFile()) out.add(f); } catch { /* new */ } }
    return [...out].slice(0, 5);
  }
  function filesIn(cmd, cwd) {
    if (WIN) return [...new Set([...WIN.filesIn(cmd, cwd), ...savedAgain(cmd, cwd)])];
    const out = new Set(savedAgain(cmd, cwd));
    for (const m of String(cmd).matchAll(/(?:^|[\s"'=>])((?:~|\$HOME|\.{0,2})?\/[^\s"'`;|&<>()*?]+|[\w@.-]+\.(?:conf|cfg|ini|json|ya?ml|toml|repo|rules|service|desktop|sh|list|xml))/g)) {
      const p = path.resolve(cwd, m[1].replace(/^(~|\$HOME)(?=\/)/, os.homedir()));
      if (!/^\/(etc|boot|usr\/local|usr\/lib|usr\/share)\//.test(p) && !p.startsWith(os.homedir() + '/')) continue;
      try { if (fs.statSync(p).isFile()) out.add(p); } catch (e) { if (e.code === 'EACCES') out.add(p); }
    }
    return [...out].slice(0, 20);
  }

  // Runs a command here, in the background, with everything it started in one group.
  function runHere({ command, cwd, secs, signal, onLine, admin, chat }) {
    prepare();
    if (WIN) return runWindows({ command, cwd, secs, signal, onLine, admin });
    return new Promise(resolve => {
      const at = path.join(dir, `.pwd-${crypto.randomBytes(6).toString('hex')}`);
      const env = {}; for (const [k, v] of Object.entries(process.env)) if (!/^OAK_|^LLAMA_API_KEY$|^NODE_/.test(k)) env[k] = v;   // the window's key is not for the model
      Object.assign(env, { [ownpages.MARK]: chat || '', OAK_CWD: cwd, OAK_PWD: at, PATH: `${BIN}:${env.PATH || '/usr/local/bin:/usr/bin:/bin:/usr/sbin'}`, LC_ALL: 'C.UTF-8', TERM: 'dumb', NO_COLOR: '1', PAGER: 'cat', SYSTEMD_PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' });
      const started = Date.now();
      const c = spawn('bash', ['-c', WRAP, 'oakbloom', command], platform.bgOptions({ cwd: fs.existsSync(cwd) ? cwd : os.homedir(), env, stdio: ['ignore', 'pipe', 'pipe'] }));
      let out = '', why = '', done = false, tail = '';
      const take = d => {
        out += d; if (out.length > OUT_CAP * 8) out = out.slice(0, OUT_CAP) + '\n…\n' + out.slice(-OUT_CAP * 4);
        tail = (tail + d).slice(-400); const l = tail.split(/[\r\n]/).map(x => x.trim()).filter(Boolean).pop(); if (l && onLine) onLine(l.slice(0, 120));
      };
      c.stdout.setEncoding('utf8').on('data', take); c.stderr.setEncoding('utf8').on('data', take);
      const finish = async code => {
        if (done) return; done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort);
        let end = cwd; try { end = (await fsp.readFile(at, 'utf8')).trim() || cwd; await fsp.rm(at, { force: true }); } catch { /* it was stopped */ }
        resolve({ code, out, why, cwd: end, secs: (Date.now() - started) / 1000 });
      };
      // What runs with administrator rights cannot be ended by Oakbloom: said, instead of pretending that it stopped.
      const end = async reason => {
        why = reason; const all = platform.children(c.pid);
        await platform.killTree(c.pid); await new Promise(r => setTimeout(r, 400));
        if (all.some(platform.alive)) why += ', but the part with administrator rights goes on until it is finished';
        finish(reason === 'stopped' ? 130 : 124);
      };
      const timer = setTimeout(() => end('stopped at the time limit'), secs * 1000);
      const onAbort = () => end('stopped');
      if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
      c.on('error', e => { out += e.message; finish(-1); });
      // "exit", not "close": a program left running in the background may hold the output open.
      c.on('exit', (code, sig) => setTimeout(() => { if (!why) finish(code === null ? 128 + (os.constants.signals[sig] || 0) : code); }, 150));
    });
  }

  function runWindows({ command, cwd, secs, signal, onLine, admin }) {
    const started = Date.now(); let out = '', tail = '', timer;
    const job = WIN.run({ command, cwd, admin, onAsk: t => t && onLine && onLine(t), onText: d => {
      out += d; if (out.length > OUT_CAP * 8) out = out.slice(0, OUT_CAP) + '\n…\n' + out.slice(-OUT_CAP * 4);
      tail = (tail + d).slice(-400); const l = tail.split(/[\r\n]/).map(x => x.trim()).filter(Boolean).pop(); if (l && onLine) onLine(l.slice(0, 120));
    } });
    const onAbort = () => job.end('stopped');
    timer = setTimeout(() => job.end('stopped at the time limit'), secs * 1000);
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    return job.done.then(r => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); return { ...r, out, secs: (Date.now() - started) / 1000 }; });
  }

  // One chat's view. terminal: { cwd, run } when the answer was asked for in a terminal (its commands run there).
  // base: the folder for what the chat makes (2.194: Workspace in the Oakbloom folder; 2.195: or the project's own); whole: it is all this chat's project.
  function forChat(chatId, { terminal = null, title = () => '', said = '', used = false, looked = false, base = null, whole = false } = {}) {
    { const me = of(chatId); me.opened = me.opened || Date.now(); }
    if (terminal && terminal.cwd) places.set(chatId, terminal.cwd);
    if (terminal) termed.add(chatId);
    if (termed.has(chatId)) base = null;                       // the folder the terminal was opened in is the place
    const cwd = () => places.get(chatId) || base || os.homedir();
    const full = p => { const p0 = String(p || '').trim(), t = /^([~/\\]|[A-Za-z]:)/.test(p0) || cwd() !== base ? p0 : require('./projectdirs').ownPath(p0, base); if (!t || t.includes('\0')) throw new Error('a file path is needed'); if (WIN && /^[\\/]{2}/.test(t)) throw new Error('a file on another computer is reached with run_command');   // looking there would already sign in
      return path.resolve(cwd(), t.replace(WIN ? /^(~|\$HOME|\$env:USERPROFILE)(?=[\\/]|$)/i : /^(~|\$HOME)(?=\/|$)/, () => os.homedir())); };
    const start = o => (terminal ? terminal.run(o) : runHere({ ...o, chat: chatId }));
    const writable = f => { if (WIN) return WIN.writable(f); try { fs.accessSync(fs.existsSync(f) ? f : nearest(path.dirname(f)), fs.constants.W_OK); return true; } catch { return false; } };
    const nearest = d => { while (!fs.existsSync(d) && d !== path.dirname(d)) d = path.dirname(d); return d; };
    const real = f => { const d = nearest(f); try { return path.join(fs.realpathSync.native(d), path.relative(d, f)); } catch { return f; } };
    const under = (f, d) => { const r = path.relative(d, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
    // The folder whose files may be changed without asking again: where the user works, never the home folder itself or a system
    // folder, and not for hidden files (.git, .env and the like run or hold things).
    const freeFolder = f => {
      const home = real(os.homedir()), to = real(f); let d = real(cwd());
      const own = base && real(base);
      if (d === home || (d === own && !(whole && under(to, own)))) d = path.dirname(to);   // 2.188: working in the home folder: the file's own folder in it (2.194: in Workspace too, where every chat has its things)
      const mine = own && (d === own || under(d, own));
      return (mine || under(d, home)) && !/(^|[\\/])(\.|appdata([\\/]|$))/i.test(path.relative(mine ? own : home, d)) && plainIn(d, to, f) ? d : null;
    };
    const plainIn = (d, to, f) => under(to, d) && !/(^|[\\/])\./.test(path.relative(d, to)) && writable(f) && !warningsFor(f).length;
    // 2.197: the folder with the yes itself counts, not where the chat is by now (seen: "cd /tmp", and the same file was asked about again).
    const free = f => { const has = trusted.get(chatId); if (!has) return false; const to = real(f); return [...has].some(d => plainIn(d, to, f)); };
    // The folder's own instructions, from the folder itself or the project around it (as far as its .git).
    const folderNotes = () => {
      const home = os.homedir(); let d = cwd();
      for (let i = 0; i < 8 && d !== home && d !== path.dirname(d); i++) {
        for (const n of ['OAKBLOOM.md', 'AGENTS.md', 'CLAUDE.md']) {
          const f = path.join(d, n); let t;
          try { if (fs.statSync(f).size > 1024 * 1024 || !mayRead(f, cwd())) continue; t = fs.readFileSync(f, 'utf8').trim(); } catch { continue; }
          if (t) return `\nThe user's project has these instructions in ${f}; follow them where they fit what the user asks:\n${t.slice(0, NOTES_CHARS)}${t.length > NOTES_CHARS ? '\n[The rest is left out here. Read the file for it.]' : ''}`;
        }
        if (fs.existsSync(path.join(d, '.git'))) break;
        d = path.dirname(d);
      }
      return '';
    };
    let documents = used || ABOUT_DOCUMENTS.test(said), version = 0;
    // 2.188: the page this answer made or changed, whether it was looked at since, and what was wrong the last time.
    let pages = (looked || ABOUT_PAGES.test(said)) && !!preview.browserPath(), page = null, dirty = false, faults = [], stale = null;
    const wantPages = () => { if (!pages) { pages = true; version++; } };
    function changedPage(f) {
      const out = of(chatId).built.get(f);                      // 2.190: a template: the page is what gets built from it
      if (out && fs.existsSync(out)) { if (!page || !/^http/.test(page)) page = out; stale = f; }
      else if (/\.(html?|svg)$/i.test(f)) { if (!page || !/^http/.test(page)) page = f; }
      else if (!/\.(m?js|css|json)$/i.test(f)) return '';
      else if (!page) { const i = path.join(path.dirname(f), 'index.html'); if (!fs.existsSync(i)) return ''; page = i; }
      if (!preview.browserPath()) { page = null; return ''; }
      dirty = true; wantPages(); return /\.(html?|svg)$/i.test(f) ? ' Check it with look_at_page before you answer.' : '';
    }
    // 2.190: a command made or changed pages (seen: a script that puts the bricks into game_template.html and saves index.html).
    // The page to look at is then the built one, not the file it is built from.
    const pagesIn = dirs => {
      const found = new Map();
      for (const d of new Set([...dirs, ...(page && !/^http/.test(page) ? [path.dirname(page)] : [])])) {
        let names = []; try { names = fs.readdirSync(d).filter(n => /\.(html?|svg)$/i.test(n)); } catch { /* gone */ }
        for (const n of names) { const f = path.join(d, n); try { const st = fs.statSync(f); if (st.isFile()) found.set(f, st.mtimeMs); } catch { /* gone */ } }
      }
      return found;
    };
    // before: the pages that were there when the command started, at that time (since).
    function builtPages(before, since, dirs) {
      if (!preview.browserPath() || !(pages || page)) return;
      if (page && /^http/.test(page)) { if (stale) { stale = null; dirty = true; } return; }
      let outs = [...pagesIn(dirs)].filter(([f, at]) => at >= since && before.get(f) !== at).sort((a, b) => b[1] - a[1]).map(([f]) => f);
      if (!outs.length) return;
      if (!(page && outs.includes(page))) {
        if (page) { outs = outs.filter(o => ownpages.madeFrom(page, o)); if (!outs.length) return; }
        const out = outs.find(o => /^index\.html?$/i.test(path.basename(o))) || outs[0];
        if (page) of(chatId).built.set(page, out);
        page = out;
      }
      stale = null; dirty = true; wantPages();
    }
    // Said with the saved file: code that cannot start, found without opening it.
    const wrong = (f, text) => { const b = ownpages.broken(f, text); return b ? `\nIts code does not start yet. ${b}. Fix that with edit_file.` : ''; };
    async function lookAt(a, signal) {
      let raw = String(a.file || '').trim(), url = null, f = null, note = '';
      if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(raw)) raw = 'http://' + raw;
      if (/^https?:/i.test(raw)) {
        let u; try { u = new URL(raw); } catch { return { ok: false, text: 'Error: that is not an address.', summary: 'not an address', sources: [] }; }
        if (!ownpages.isLocal(u.hostname)) return { ok: false, text: 'look_at_page is for pages you made on this computer. For a page on the web use read_web_page.', summary: 'not a page made here', sources: [] };
        const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
        if (ownpages.portsOf(chatId).has(port)) url = u.href;
        else {
          let p = ''; try { p = decodeURIComponent(u.pathname); } catch { /* as if none */ }
          const at = path.join(cwd(), p.endsWith('/') ? p + 'index.html' : p);
          if (!/\.(html?|svg)$/i.test(at) || !fs.existsSync(at)) return { ok: false, text: `Nothing that was started in this chat answers on port ${port}, and other programs' ports are not opened. ${WIN ? 'Give the path of the page\'s file instead.' : 'Start the page\'s server with run_command, in the background and on 127.0.0.1, or give the path of its file.'}`, summary: 'no server of this chat', sources: [] };
          f = at; note = `No server of this chat answers on port ${port}, so the file itself was opened. `;
        }
      } else { try { f = /^file:/i.test(raw) ? require('node:url').fileURLToPath(raw) : full(raw); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: 'not a file', sources: [] }; } }
      if (f && !fs.existsSync(f)) return { ok: false, text: `There is no file ${f}.`, summary: 'not found', sources: [] };
      if (f && !mayRead(f, cwd())) return { ok: false, text: `${f} is a private file, so it is not opened.`, summary: 'a private file', sources: [] };
      const fence = await ownpages.fence({ ports: () => ownpages.portsOf(chatId) });
      try {
        if (f && page && f !== page && !/^http/.test(page) && ownpages.madeFrom(page, f)) of(chatId).built.set(page, f);
        if (f && stale && f === page) note += `${path.basename(stale)} was changed after ${path.basename(f)} was built from it, so this is still the old page: build it again. `;
        const r = await preview.lookTool({ ...a, file: url || f }, f, signal, { url, fence: { port: fence.port, mayRead: x => mayRead(x, cwd()) } });
        page = url || f; if (r.ok) { dirty = false; faults = r.faults || []; }
        return note ? { ...r, text: note + r.text } : r;
      } finally { fence.close(); }
    }
    // 2.190: a yes covers the same command in the same folder for the rest of the chat. Not with administrator rights, an install or
    // a risk; and not when a script was changed in between without a card (a folder with a yes to all): what runs then is
    // something the user has not seen, so they are asked once more and can say yes to that too.
    // 2.197: a yes to a program on a file (lib/samejob.js) covers it again after the model changed that file, and the card says so;
    // asked once more when the changed file can now do something new, such as deleting files.
    const NOT_RUN = /\.(html?|css|svg|txt|md|csv|docx|xlsx|pptx|pdf)$/i, WEB_CODE = /\.([mc]?[jt]sx?|json)$/i;
    function before_(command, p, admin) {
      if (admin || p.inst || /\b(sudo|pkexec|su|doas|runas)\b/i.test(p.run) || warningsFor(p.shown).length) return null;
      // "cd folder && command" is the command in that folder, wherever the chat is by then.
      const cd = /^\s*cd\s+("[^"$`]+"|'[^']+'|[^\s"'$`;&|<>()*?\\]+)\s*&&\s*/.exec(command); let into = cwd(); if (cd) try { into = full(cd[1].replace(/^(["'])(.*)\1$/, '$2')); } catch { /* as typed */ }
      const key = `${into}\n${cd ? command.slice(cd[0].length) : command}`, me = of(chatId), { runs, whole } = samejob.read(p.run, cwd(), readonly, newPicture);
      let at = me.yes.get(key); const known = runs.map(r => me.jobs.get(r.key));
      if (at === undefined && whole && (runs.length ? known.every(Boolean) : !p.looks)) at = runs.length ? Math.min(...known.map(k => k.at)) : Infinity;
      if (at === undefined) return { key, runs };
      const python = /^\s*(cd\s+[^;&|]+&&\s*)?(python3?|py|blender)\s/i.test(command);          // these do not run a page's JavaScript
      const own = new Set(), more = new Set();
      runs.forEach((r, i) => { if (!known[i]) return; const now = at === Infinity ? [] : samejob.kinds(r.files).filter(k => !known[i].kinds.includes(k)); if (now.length) now.forEach(k => more.add(k)); else r.files.forEach(f => own.add(f)); });
      const since = [...me.quiet].filter(([f, n]) => n > at && !(python && WEB_CODE.test(f)) && !own.has(real(f))).map(([f]) => path.basename(f));
      return since.length ? { key, runs, since, more: [...more] } : { key, runs, ok: true };
    }
    // "cp render.png check.png" in the folder with the yes to all file changes: a new picture there, like any other new file.
    const newPicture = (c, at) => {
      const w = c.map(x => x.t); if (WIN || w[0] !== 'cp' || c.piped || c.some(x => x.glob)) return false;
      const [from, to, ...rest] = w.slice(1).filter(x => !/^-[fnpv]$/.test(x)).map(x => (x.startsWith('-') ? '' : path.resolve(at, x)));
      if (!from || !to || rest.length || !PICTURE.test(from) || !PICTURE.test(to) || !mayRead(from, at)) return false;
      try { fs.lstatSync(to); return false; } catch (e) { return e.code === 'ENOENT' && free(to); }
    };
    // What a yes to a command covers, for its card.
    const covers = runs => {
      const names = [...new Set(runs.map(r => `${r.name} on ${r.files.map(f => path.basename(f)).join(' and ')}`))];
      return names.length ? `A yes also covers running ${names.join(', and ')} again in this chat, also after the model has changed ${runs.length > 1 || runs[0].files.length > 1 ? 'those files' : 'that file'}. A script can do anything on this computer that you can.`
        : 'A yes also covers this same command later in this chat.';
    };
    const quietly = f => { if (!NOT_RUN.test(f)) of(chatId).quiet.set(f, ++of(chatId).count); };
    // What is done with a command: as it stands, or the plain form of an install, a look without "sudo", a server for this
    // computer only. shown: what the card shows. Kept from the question to the run, so both mean the same.
    let ready_ = null;
    async function plan(command) {
      const key = `${cwd()}\n${command}`; if (ready_ && ready_.key === key) return ready_;
      const p = { key, shown: command, run: command, looks: false, inst: null };
      if (!WIN) {
        p.shown = p.run = command.replace(/(\bpython3?\s+-m\s+http\.server\b)(?![^|;&\n]*\s(-b|--bind)\b)((?:\s+\d+)?)/g, '$1$3 --bind 127.0.0.1');
        const bare = p.run.replace(/(^|[|;&]\s*)sudo\s+(?=(dnf5?|rpm|flatpak)\s)/g, '$1').replace(/(\bdnf5?\s[^|;&\n]*\bcheck-(?:update|upgrade)\b[^|;&\n]*?)\s+(?:-y|--assumeyes)(?=\s|$)/g, '$1');   // seen: "check-update --refresh -y"
        if (bare !== p.run && onlyLooks(bare, cwd())) p.shown = p.run = bare;
        // 2.209: "dnf upgrade -y | tail -30" hid how many packages there were and that one source of programs was gone.
        p.shown = p.run = p.run.replace(/^(\s*(?:sudo\s+)?dnf5?\s+(?:-\S+\s+)*(?:upgrade|update)(?:\s+[\w.+:=-]+)*)(?:\s+2>&1)?\s*\|\s*(?:tail|head)(?:\s+-n)?\s+-?\d+\s*$/, '$1');
        const inst = installs.can() ? installs.plain(p.run) : null;
        if (inst) {
          if (await installs.there(inst.names)) { p.have = inst.names; p.shown = p.run = inst.rest; }
          else {
            const no = expected.get(chatId) === command ? [] : await installs.unknown(inst.names);
            if (no.length) p.refuse = `Not run, and the user was not asked: Fedora has no package called ${no.map(x => x.name).join(' or ')}.${no.map(x => (x.near.length ? ` Names like ${x.name}: ${x.near.join(', ')}.` : '')).join('')}`;
            else if (!inst.rest || onlyLooks(inst.rest, cwd())) { p.inst = inst; p.run = installs.commandFor(inst) + (inst.rest ? ` && echo '[Oakbloom] installed' && ${inst.rest}` : ''); }
          }
        }
      }
      p.looks = !p.inst && (!!(p.have && !p.run) || onlyLooks(p.run, cwd()));
      return (ready_ = p);
    }

    const DEFS = [
      { type: 'function', function: { name: 'run_command',
        description: WIN ? `Run a Windows PowerShell 5.1 command on the user's own computer, as the user. Nobody can type into it: use -Confirm:$false, --silent.`
          : `Run a bash command on the user's own computer (${system()}), as the user. sudo works: the system asks the user for the password. Nobody can type into it: use options such as -y.`,
        parameters: { type: 'object', properties: { command: { type: 'string' }, why: { type: 'string', description: 'For the user, in one plain sentence' }, ...(WIN ? { admin: { type: 'boolean', description: 'As administrator; Windows asks the user' } } : {}), timeout_seconds: { type: 'integer', description: `Only for something slower than ${CHANGE_SECS / 60} minutes` } }, required: ['command', 'why'] } } },
      { type: 'function', function: { name: 'read_file', description: 'Read a file: text, PDF, Word, Excel, PowerPoint or a picture.', parameters: { type: 'object', properties: { path: { type: 'string', description: WIN ? 'e.g. "C:\\Windows\\win.ini" or "~\\notes.txt"' : 'e.g. "/etc/fstab" or "~/notes.txt"' }, from_line: { type: 'integer' } }, required: ['path'] } } },
      { type: 'function', function: { name: 'search_files', description: 'Find the files in a folder whose name or text has these words.', parameters: { type: 'object', properties: { query: { type: 'string' }, path: { type: 'string' } }, required: ['query'] } } },
      { type: 'function', function: { name: 'write_file', description: 'Write a whole file: text, or .docx, .xlsx, .pptx, .pdf (Markdown, pictures as ![](path)). To change a text file, use edit_file.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, why: { type: 'string' } }, required: ['path', 'content', 'why'] } } },
      { type: 'function', function: { name: 'edit_file', description: 'Change part of a text file: old_text, copied exactly and found only once in it, becomes new_text.', parameters: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' }, why: { type: 'string' } }, required: ['path', 'old_text', 'new_text', 'why'] } } },
    ];
    const RULES = `You work on the user's own computer: ${system()}, ${WIN ? 'version' : 'kernel'} ${os.release()}, home folder ${os.homedir()}${cwd() === os.homedir() || cwd() === base ? '' : `, working in ${cwd()}`}. ${base ? `What you make goes in ${base}, unless the user names another place. ` : ''}` +
      'Answer a question by looking, not by changing. First read the state, the logs and the exact names. Then make each change yourself with the tools, one at a time, and check it. ' +
      'Oakbloom asks the user before each change: do not ask for permission in your answer, and never for a password. ' +
      'Prefer the system\'s own packages ' + (WIN ? '(winget) ' : '') + 'and settings over scripts from the internet; look up what you are unsure of. ' +
      'If a step fails, read the error before you try again. If a restart is needed, say so and what to check then. When it is done, say what you changed and how to undo it. A chart is a picture file: matplotlib, or else an .svg.' +
      (terminal ? ' The user reads you in a terminal: short, plain text, no tables, pictures or HTML.' : '') + folderNotes();

    // What the user is asked before a step, or null when it only looks. { refuse }: not even asked.
    async function question(name, a = {}) {
      if (name === 'run_command') {
        const cmd = String(a.command || '').trim();
        if (!cmd) return null;
        if (hopeless(cmd)) return { refuse: 'Not run: this would delete the system or the whole home folder. Name the exact files or folders that should go.' };
        if (TUNNEL.test(cmd) && !WANTS_TUNNEL.test(said)) return { refuse: 'Not run, and the user was not asked: this would open their computer to the whole internet, and they did not ask for that. Do not suggest it either. To test a page, use look_at_page; the user opens its file or its http://localhost address themselves.' };
        if (WIN && WIN.ownSound(cmd, a.why)) { return { refuse: 'Not run, and the user was not asked: definitions of the sound interface written from memory give wrong answers here. Get-PnpDevice -Class AudioEndpoint -PresentOnly shows the outputs, and Get-Service Audiosrv the sound service. Whether it is muted, how loud it is and which output is chosen, the user sees in a second with a click on the speaker symbol: ask them that.', setup: true }; }
        const star = WIN && WIN.literalStar(cmd); if (star) return { refuse: `Not run, and the user was not asked: -LiteralPath takes * and ? as they stand, so ${star} matches nothing. Use -Path for a pattern.`, setup: true };
        const p = await plan(cmd);
        if (p.refuse) return { refuse: p.refuse, setup: true };
        if (!a.admin && (p.looks || expected.get(chatId) === cmd)) return null;
        const had = before_(cmd, p, a.admin); if (had && had.ok) return null;
        const title = p.inst ? installs.title(p.inst.names) : (WIN ? a.admin : /\b(sudo|pkexec)\b/.test(p.run)) ? 'Run this with administrator rights?' : 'Run this on your computer?';
        // 2.204: seen: "Is my computer up to date?" ended with an update installed.
        const last = said.trim().split('\n').pop(), only = /^(?:is|are|am|do|does|did|has|have|what|which|when|why|how (?:much|many|old|big|full)|är|har|finns|vad|vilken|vilka|vilket|när|varför|hur (?:mycket|många|gammal|stor|full))\b[^.!]{0,200}\?\s*$/i.test(last);
        const more = only && p.shown.split(/&&|\|\||[;|\n]/).some(c => installs.SETUP.test(c) && !/\s--assumeno\b/.test(c) && /\s(?:-(?!\w*[qVK])\w*[iUFe]\w*|install|reinstall|upgrade|update|distro-sync|downgrade|swap|remove|autoremove|erase|uninstall)(?=\s|$)/.test(c)) ? ['You asked a question, and this changes the programs on the computer.'] : [];
        return { title, detail: visible(p.shown), warn: [...more, ...warningsFor(p.shown)], note: p.inst ? 'Includes any libraries it turns out to need, with one password for all of it.'
          : !had ? undefined : !had.since ? visible(covers(had.runs))
          : `You allowed this command before. Since then ${had.since.slice(0, 3).join(', ')}${had.since.length > 3 ? ' and more' : ''} changed without a question, because you allowed all file changes in the folder.${had.more.length ? ` It can now ${had.more.join(' and ')}.` : ''}`, key: had ? had.key : undefined, runs: had ? had.runs : undefined, each: !!(had && had.since) };
      }
      let f; try { f = full(a.path); } catch { return null; }
      if (name === 'read_file') return mayRead(f, cwd()) || (path.dirname(f) === path.join(dir, 'undo') && /^undo-[\w-]+\.(sh|ps1)$/.test(path.basename(f))) ? null : { title: 'Let the model read this file?', detail: visible(f), warn: ['It may hold private things, such as passwords or sign-ins.'] };
      if (name === 'create_document' && !DOCUMENT.test(f)) { if (!textFor(a)) return null; name = 'write_file'; a = textFor(a); }
      if (name === 'create_document') {
        if (build(a).error) return null;                        // the step itself says what is wrong
        const seen = await print(f);
        if (free(f) || sameAgain(f, a, seen)) return null;
        return { title: seen === null ? 'Make this file?' : 'Replace this file?', file: visible(f), detail: visible(inside(a)), diff: false, warn: about(f), note: copyNote(f), seen, all: freeFolder(f) };
      }
      if (name !== 'write_file' && name !== 'edit_file') return null;
      if (name === 'write_file' && DOCUMENT.test(f)) return null;                     // refused by the step itself, with the right tool
      let before = null; try { before = await fsp.readFile(f, 'utf8'); } catch { /* new, or not readable */ }
      let text;
      if (name === 'edit_file') { if (before === null) return null; const r = edit.apply(before, a.old_text, a.new_text, a.path); if (r.error) return null; text = r.text; }   // the step itself says what is wrong
      else text = String(a.content == null ? '' : a.content);
      if (before === text || free(f)) return null;
      return { title: before === null ? 'Make this file?' : 'Change this file?', file: visible(f), detail: visible(before === null ? text : changed(before, text)), diff: before !== null, warn: about(f), note: copyNote(f), seen: before, all: freeFolder(f) };
    }
    const copyNote = f => { try { return fs.statSync(f).size > COPY_ONE ? 'The file that is there now is too big for a copy: it is gone afterwards.' : 'Oakbloom keeps a copy of the file that is there now.'; } catch { return undefined; } };
    // 2.204: a whole new file over one of the user's that nobody has looked into in this chat (seen with Qwen 4: hours.xlsx was found by its
    // name and replaced by a table with made-up people). The model reads it first; the user is not asked yet. rows: the chat.
    function unread(name, a, rows) {
      if (name === 'run_command') {                      // 2.208: files the user never spoke of deleting (lib/notasked.js), held back once in a chat
        const me = of(chatId), cmd = String((a && a.command) || ''); if (me.heldBack) return '';
        const list = notasked.goes(cmd, cdsIn(cmd, cwd()), { said, since: me.opened }); if (!list.length) return '';
        me.heldBack = true;
        const names = list.slice(0, 8).map(f => path.basename(f)).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
        return `Not run, and the user was not asked: the user has not asked for anything to be deleted, and this deletes their ${names}. You cannot know what they still need. Do the rest without that: leave these files or move them to a fitting folder, and ask in your answer which of them may go. (Only if the user did ask for it in other words: run it again.)`;
      }
      if (name !== 'create_document' && name !== 'write_file') return '';
      let f, st; try { f = full(a.path); st = fs.statSync(f); } catch { return ''; } if (!st.isFile() || !st.size) return '';
      const base = path.basename(f).toLowerCase(), has = x => JSON.stringify(x || '').toLowerCase().includes(JSON.stringify(base).slice(1, -1));
      const known = rows.some(r => { const d = r.data || {}; if (r.role === 'user') return has(d);
        return r.role === 'tool' && !d.notWritten && ((d.name === 'read_file' || (d.ok !== false && /^(run_\w+|write_file|edit_file|create_document|look_at_page)$/.test(d.name || ''))) && has(d.args) || (d.ok !== false && (has(d.files) || has(d.file)))); });
      return known ? '' : `Not written, and the user was not asked: ${f} is there already (${st.size.toLocaleString('en-GB')} bytes, changed ${st.mtime.toISOString().slice(0, 10)}), and you have not read it in this chat. Read it first with read_file and keep what is in it, or use another name for a new file.`;
    }
    const about = f => [...warningsFor(f), ...(writable(f) ? [] : [WIN ? 'This is a system file, so Windows asks for administrator rights.' : 'This is a system file, so the system asks for your password.'])];
    // What a document file looked like when the card was shown, to see if another program changed it. null: no such file.
    const print = async f => { try { return crypto.createHash('sha1').update(await fsp.readFile(f)).digest('hex'); } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? null : 'not readable'; } };
    // A page or script asked for through create_document is the text file it is (lib/tools.js does the same).
    const textFor = a => (TEXTS.test(String(a.path || '')) && typeof (a.markdown ?? a.content) === 'string' ? { path: a.path, content: a.markdown ?? a.content } : null);

    // 2.204: workbooks this command saved: the results of their formulas written in, as in the workspace (lib/sheetfix.js).
    function workbooks(dirs, since, kept) {
      const notes = [], was = kept.filter(f => /\.xls[xm]$/i.test(f)).map(f => { try { return fs.readFileSync(f); } catch { return null; } }).filter(Boolean);
      for (const d of new Set(dirs)) {
        let names = []; try { names = fs.readdirSync(d).filter(n => /^[^~.].*\.xls[xm]$/i.test(n)); } catch { continue; }
        for (const n of names.slice(0, 500)) try {
          const f = path.join(d, n), st = fs.lstatSync(f); if (notes.length >= 4 || !st.isFile() || st.mtimeMs < since || st.size > 20 * 1024 * 1024) continue;
          const done = require('./sheetfix').finish(fs.readFileSync(f), was); if (!done) continue;
          if (done.buffer) { fs.writeFileSync(f, done.buffer); note(`  the results of the formulas written into ${f}`); }
          if (done.note) notes.push(`\n[${n}: ${done.note}]`);
        } catch (e) { console.log(`[sheet] ${e.message}`); }              // the file stays as the program wrote it
      }
      return notes.join('');
    }
    async function runCommand(a, signal, onProgress) {
      const command = String(a.command || '').trim();
      if (!command) return { ok: false, text: 'Error: the command was empty.', summary: 'empty command', sources: [] };
      const p = await plan(command), admin = !!(WIN && a.admin), looks = !admin && p.looks, setup = installs.SETUP.test(p.shown || command);
      ready_ = null;
      const wasExpected = expected.get(chatId) === command; if (wasExpected) expected.delete(chatId);          // that yes was for one time
      const have = p.have ? `Already installed: ${p.have.map(installs.bare).join(', ')}.` : '';
      if (have && !p.run) return { ok: true, text: `${have} Nothing was done.`, summary: 'already installed', setup: true, sources: [] };
      const secs = Math.min(MAX_SECS, Math.max(1, parseInt(a.timeout_seconds, 10) || (looks ? LOOK_SECS : CHANGE_SECS)));
      let copies = { kept: [], not: [] };
      if (base && cwd() === base) fs.mkdirSync(base, { recursive: true });
      const from = cwd(), began = Date.now() - 20, had = looks ? null : pagesIn([from]);   // file times can be a little behind the clock
      if (!looks) { copies = await keep(filesIn(p.shown, from), WIN ? WIN.keysIn(command) : []); note(`\n${stamp()}  ${title() || 'chat'}\n  in ${from}\n  ${admin ? '(administrator) ' : ''}$ ${p.shown.replace(/\n/g, '\n    ')}${p.inst ? '\n  (with the libraries it lacks)' : ''}${copies.kept.map(k => `\n  copy made first: ${k}`).join('')}${copies.not.map(k => `\n  no copy could be made of ${k}`).join('')}`); }
      // 2.204: what this command renames, moves or deletes can be put back (lib/wayback.js)
      const me = of(chatId); me.began = me.began || began; const was = looks || p.inst || admin ? null : await wayback.before(p.shown, from, { store: path.join(dir, 'undo') });
      let last = 0;
      // "| tail" would hide that the part before it failed.
      // 2.203: days between two dates, counted in seconds: a day is not 86400 of them when summer time begins in between (it came out one short).
      // 2.204: and today begins at midnight, not now.
      const run = WIN || !/\b86400\b/.test(p.run) || /\d:\d|\bstat\b|\bdate -r/.test(p.run) || !/\bdate (-u )?(-d|--date)/.test(p.run) ? p.run : p.run.replace(/\$\(date \+["']?%s["']?\)/g, '$(date -d "$(date +%F)" +%s)').replace(/\$\((?=date\b(?:[^()`]|\$\([^()`]*\))*\+["']?%s)/g, '$(TZ=UTC0 ');
      // 2.209: "sudo modprobe zram; swapon --show" ended with a green tick though the first half had failed: what fails on the way is written down.
      const slips = looks || WIN ? null : path.join(dir, `.slips-${crypto.randomBytes(6).toString('hex')}`);
      const r = await start({ command: !slips ? run : `set -o pipefail; __slips='${slips.replace(/'/g, "'\\''")}'; trap 'printf "%s\\0" "$BASH_COMMAND" >> "$__slips"' ERR\n${run}`, cwd: from, secs, signal, looks, admin, onLine: l => { if (onProgress && Date.now() - last > 500) { last = Date.now(); onProgress({ line: l }); } } });
      if (r.cwd) places.set(chatId, r.cwd);
      if (!looks) builtPages(had, began, [from, cwd()]);
      let back = await wayback.after(was, me.began, cwd()); back += wayback.chain(me.undos = me.undos || [], p.shown, back, r.code === 0); if (back) note(back.trim().split('\n').map(l => `  ${l}`).join('\n'));
      let slipped = []; if (slips) try { slipped = fs.readFileSync(slips, 'utf8').split('\0').filter(c => c && !onlyLooks(c.replace(/^\s*sudo\s+/, ''), from)); } catch { /* nothing failed */ } finally { fs.rmSync(slips, { force: true }); }
      slipped = r.code === 0 && !r.why ? [...new Set(slipped)].slice(0, 3).map(c => cut(c.replace(/\s+/g, ' ').trim(), 80)) : [];
      if (r.code === 141 && !looks && /\byes\b[^|;&]*\|/.test(p.run)) r.code = 0;                                // "yes |" is always cut off
      const all = r.out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''), took = `${r.secs.toFixed(1)} s`; let out = clip(all).trimEnd();
      // An install writes hundreds of lines: the model gets what came of it.
      if (p.inst) { const at = all.lastIndexOf('[Oakbloom] installed\n'); out = r.code === 0 || at >= 0 ? [installs.short(p.inst, all), at >= 0 ? all.slice(at + 21).trim() : ''].filter(Boolean).join('\n') : all.trimEnd().slice(-2500); }
      else if (setup && !looks && r.code === 0) out = installs.updated(all) || all.trimEnd().slice(-800);
      if (have) out = `${have}\n${out}`;
      let more = r.code !== 0 && !r.why ? await hint(a, r.out) : looks || r.code !== 0 ? '' : workbooks([from, cwd(), ...filesIn(p.shown, from).map(f => path.dirname(f))], began, copies.kept), lack = null;          // a program that is not there: how it is installed
      if (!WIN && !r.why && !p.inst && (lack = await installs.lacks(all)) && lack.libs.length) {
        more = `\n[Oakbloom: ${lack.program} did not start, because this computer lacks ${lack.libs.length} of its libraries: ${lack.libs.join(', ')}.${installs.can() ? ` This installs all of them: ${installs.libsCommand(lack.libs)}` : ''}]`;
        if (r.code === 0) r.code = 127;
      }
      // 2.204: seen: without openpyxl a workbook was unpacked and changed by hand, twice, with six questions.
      // Seen in 5 rounds of 8: photos without a date taken, exiftool answers with exit code 0, and the model tries tag after tag.
      if (/\bexiftool\b/.test(p.shown) && /date|time|created|%[Yymd]/i.test(p.shown) && !/not found|No such file|^Error/im.test(all) && (/only got a sign in front/.test(back) || /No writable tags set|Tag '[^']+' (?:is )?not defined/i.test(all) || !(/\d{4}[:-]\d\d[:-]\d\d/.test(all) || /\b[1-9]\d* image files? (?:updated|moved|created|copied)/.test(all))))
        more += `\n[Oakbloom: exiftool found no such date in these files, so they carry none. Do not try other tags. A file's own time: ${WIN ? '(Get-Item FILE).LastWriteTime' : 'date -r FILE +%F'}. Use that, and tell the user that it is the file's time, not the date taken.]`;
      // Seen twice: photos "so I can mail them" in a .tar.gz, which few people can open.
      if (r.code === 0 && !looks && /\btar\b[^|;&]*\s-?-?\w*c\w*/.test(p.shown) && /\.(?:tar(?:\.\w+)?|tgz)\b/.test(p.shown) && /\b(?:e-?mail|mail|send|share|mejla?|maila|skicka|dela)\b/i.test(said) && !/\btar\b|tgz/i.test(said))
        more += `\n[Oakbloom: the user wants to send this, and many people cannot open a .tar.gz. Make a .zip instead${WIN ? ' (Compress-Archive)' : ` (${hasZip() ? 'zip -r NAME.zip FOLDER' : 'python3 -m zipfile -c NAME.zip FOLDER'})`}, look that it is there, and name the .zip in your answer. The other one can stay.]`;
      more += require('./mixednumbers').inCommand(p.shown, cdsIn(p.shown, from), me.tables = me.tables || new Set());
      // 2.209: seen: "dnf-makecache delayed the start by 8 s" in a start of 1.2 s. The list shows how long each one ran, side by side.
      if (/\bsystemd-analyze\b[^|;&\n]*\bblame\b/.test(p.shown) && /^\s*(?:\d+min )?[\d.]+m?s \S+\.\w+$/m.test(all))
        more += '\n[Oakbloom: these ran side by side, some after the start was over. One that took longer than the whole start (systemd-analyze) did not hold it up]';
      const office = r.code !== 0 && /No module named '?(openpyxl|xlsxwriter|docx|pptx|reportlab|fpdf)\b/.exec(all);
      if (office) more += `\n[Oakbloom: ${office[1]} is not needed: read_file reads such a file and create_document writes it.]`;
      if (slipped.length) more += `\n[Oakbloom: this part failed: ${slipped.join(' ; ')}]`;
      if (!looks) note(`  ${r.why || `exit code ${r.code}`}, ${took}${slipped.length ? `; this part failed: ${slipped.join(' ; ')}` : ''}`);
      return { ok: r.code === 0, setup: setup || !!lack || wasExpected || undefined, sources: [], output: out.slice(-6000), summary: r.why || (slipped.length ? `part of it failed: ${slipped[0]}` : r.code === 0 ? `done in ${took}` : `exit code ${r.code}`),
        text: `Exit code: ${r.code} (${took}${r.why ? `, ${r.why}` : ''})\n${out ? `Output:\n${out}` : '(no output)'}${r.cwd && r.cwd !== from ? `\nCurrent folder: ${r.cwd}` : ''}${copies.kept.length ? `\n[Copies made before this step: ${copies.kept.join(', ')}]` : ''}${back}${more}` };
    }

    // text: what goes in, as text or as the bytes of a document. before: null when there was no such file.
    async function save(f, text, before, signal, onProgress) {
      const copies = before === null ? { kept: [], not: [] } : await keep([f], [], COPY_ONE);
      note(`\n${stamp()}  ${title() || 'chat'}\n  ${before === null ? 'made' : 'changed'} the file ${f}${copies.kept.map(k => `\n  copy made first: ${k}`).join('')}${copies.not.length ? '\n  no copy could be made' : ''}`);
      if (writable(f)) {
        await fsp.mkdir(path.dirname(f), { recursive: true });
        await fsp.writeFile(f, text); if (before === null) await fsp.chmod(f, 0o644);
      } else {
        // Copied over the file by the administrator, so its owner, rights and SELinux label stay.
        const tmp = path.join(dir, `.new-${crypto.randomBytes(6).toString('hex')}`);
        await fsp.writeFile(tmp, text); await fsp.chmod(tmp, 0o644);
        const q = s => `'${s.replace(/'/g, `'\\''`)}'`;
        if (WIN) {
          const r = await start({ command: WIN.copyOver(tmp, f), admin: true, cwd: cwd(), secs: 300, signal, onLine: l => onProgress && onProgress({ line: l }) }).finally(() => fsp.rm(tmp, { force: true }));
          if (r.code !== 0) { note('  not done'); throw new Error((r.why || r.out).trim().slice(-300) || 'it could not be written'); }
          note('  done'); return copies.kept.length ? `\n[Copy of the earlier file: ${copies.kept[0]}]` : '';
        }
        const mk = fs.existsSync(path.dirname(f)) ? '' : `mkdir -p ${q(path.dirname(f))} && `;
        const r = await start({ command: `sudo sh -c ${q(`${mk}cp ${q(tmp)} ${q(f)}`)}`, cwd: cwd(), secs: 300, signal, onLine: l => onProgress && onProgress({ line: l }) }).finally(() => fsp.rm(tmp, { force: true }));
        if (r.code !== 0) { note('  not done'); throw new Error((r.why || r.out).trim().slice(-300) || 'it could not be written'); }
      }
      note('  done');
      return copies.kept.length ? `\n[Copy of the earlier file: ${copies.kept[0]}]` : '';
    }

    // A step that needs a yes runs only after allow() was called for exactly that step, whoever calls execute.
    let yes = null;
    const keyOf = (name, a) => { const { typedTotals, ...rest } = a || {}; return name + JSON.stringify(rest); };   // typedTotals: added by Oakbloom after the yes
    // each: the same command every time in this chat, also when its scripts change.
    const allow = (name, a, q, each = false) => {
      if (q && q.key) { const me = of(chatId), at = each && q.each ? Infinity : me.count; me.yes.set(q.key, at); for (const r of q.runs || []) me.jobs.set(r.key, { at, kinds: samejob.kinds(r.files) }); }
      if (name === 'create_document' && !DOCUMENT.test(String(a.path || '').trim()) && textFor(a)) { name = 'write_file'; a = textFor(a); } yes = { key: keyOf(name, a), q }; };
    // "Yes to all": every plain file in that folder, for the rest of this chat (until Oakbloom stops).
    const allowAll = d => { if (!trusted.has(chatId)) trusted.set(chatId, new Set()); trusted.get(chatId).add(d); };
    // The bytes of a document (tools.js, create_document): saved like every other file, after the same yes.
    // A picture for a document (office.js). Files that may hold private things are not read this way.
    async function readBytes(p) {
      const f = full(p); if (!mayRead(f, cwd())) throw new Error(`${f} is in a place that may hold private things, so it was not read. Ask the user to copy the picture to an ordinary folder`);
      try { return await fsp.readFile(f); } catch (e) { throw new Error(e.code === 'ENOENT' ? `there is no picture ${f}` : e.message); }
    }
    // 2.204: the very document that was just saved, asked for once more (seen: word for word, and the user was asked twice). A picture in it
    // may have changed in the meantime, so such a one is made.
    const sameAgain = (f, a, now) => { const d = (of(chatId).docs || new Map()).get(f); return !!d && now !== null && d.print === now && d.key === keyOf('create_document', a) && !/!\[/.test(String(a.markdown || a.content || '')); };
    const hasZip = () => (process.env.PATH || '').split(path.delimiter).some(d => d && fs.existsSync(path.join(d, 'zip')));
    let copied = '';                       // where the file that a document replaced is kept, for the step's answer
    async function writeBytes(p, bytes, signal, a) {
      copied = '';
      const got = yes; yes = null;
      const asked = got && got.key === keyOf('create_document', a) ? got.q : null, f = full(p);
      if (!asked && await question('create_document', a)) throw new Error('not made: the user has not allowed this step');
      const now = await print(f);
      if (asked && asked.seen !== now) throw new Error(`${f} was changed by another program in the meantime, so nothing was written`);
      const d = sameAgain(f, a, now) && of(chatId).docs.get(f);
      if (d && d.whole === JSON.stringify(a)) { copied = '\nThis is exactly what you saved there before, so nothing was written. If something should change, change it in the step; otherwise answer the user.'; return madeOne(f); }
      copied = await save(f, bytes, now, signal) || '';
      const me = of(chatId); (me.docs = me.docs || new Map()).set(f, { key: keyOf('create_document', a), whole: JSON.stringify(a), print: await print(f) });
      return madeOne(f);
    }
    async function execute(name, a, signal, onProgress) {
      try {
        const got = yes; yes = null;
        const asked = got && got.key === keyOf(name, a) ? got.q : null;
        if (!asked && await question(name, a)) return { ok: false, text: 'Not run: the user has not allowed this step.', summary: 'not allowed', sources: [] };
        if (name === 'run_command') return await runCommand(a, signal, onProgress);
        if (name === 'look_at_page') return await lookAt(a, signal);
        if (name === 'search_files') return await searchFiles({ query: a.query, folder: a.path ? full(a.path) : cwd(), mayRead: f => mayRead(f, cwd()), signal });
        if (!['read_file', 'write_file', 'edit_file'].includes(name)) return null;
        const f = full(a.path);
        let before = null;
        try {
          const st = await fsp.stat(f);
          if (st.isDirectory()) return { ok: false, text: `${f} is a folder. List it with run_command: ls${WIN ? '' : ' -la'}`, summary: 'a folder', sources: [] };
          if (name === 'read_file' && PICTURE.test(f)) {
            if (st.size > PICTURE_MAX) return { ok: false, text: `${f} is ${Math.round(st.size / 1048576)} MB. Make a smaller copy first (at most 8 MB).`, summary: 'too large', sources: [] };
            return { ok: true, image: await fsp.readFile(f), text: `The picture ${f} follows.`, summary: 'a picture', sources: [] };
          }
          if (name === 'read_file' && READS.test(f)) {
            const p = part((await docs.extract(path.basename(f), await fsp.readFile(f), { full: true })).text, a.from_line);
            return { ok: true, text: p.text, summary: `${p.lines} lines`, sources: [] };
          }
          if (st.size > 20 * 1024 * 1024) return { ok: false, text: `${f} is ${Math.round(st.size / 1048576)} MB, too large. Take the part you need with run_command (${WIN ? 'Select-String, Get-Content -Tail' : 'grep, tail'}).`, summary: 'too large', sources: [] };
          before = await fsp.readFile(f, 'utf8');
          if (before.startsWith('\ufffd\ufffd') && name === 'read_file') before = (await fsp.readFile(f)).toString('utf16le').slice(1);   // Windows' older text files
        } catch (e) {
          if (e.code === 'EACCES' || e.code === 'EPERM') return { ok: false, text: `Only the administrator can read ${f}. Use run_command with ${WIN ? 'admin: true' : 'sudo'}.`, summary: 'needs administrator rights', sources: [] };
          if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
          if (name !== 'write_file') return { ok: false, text: `There is no file ${f}.`, summary: 'not found', sources: [] };
        }
        if (name === 'read_file') {
          if (before.includes('\0')) return { ok: false, text: `${f} is not a text file.`, summary: 'not a text file', sources: [] };
          const p = part(before, a.from_line);
          return { ok: true, text: p.text, summary: `${p.lines} lines`, sources: [] };
        }
        // The file is not the one the card showed any more (saved by another program while the card waited).
        if (asked && asked.seen !== undefined && asked.seen !== before) return { ok: false, text: `${f} was changed by another program in the meantime, so nothing was written. Read it again first.`, summary: 'changed meanwhile', sources: [] };
        if (name === 'write_file') {
          const text = String(a.content == null ? '' : a.content);
          if (text.length > 2_000_000) return { ok: false, text: 'Error: the file is too large (max 2 MB).', summary: 'too large', sources: [] };
          const extra = await save(f, text, before, signal, onProgress), check = changedPage(f); if (!asked && before !== text) quietly(f);
          return { ok: true, text: `Wrote ${f} (${text.split('\n').length} lines).${extra}${wrong(f, text) || check}`, summary: `${text.split('\n').length} line${text.includes('\n') ? 's' : ''}`, file: madeOne(f), sources: [] };
        }
        // Written back as UTF-8, letters of an older encoding would be lost.
        if (/\ufffd|\0/.test(before)) return { ok: false, text: `${f} is not a UTF-8 text file, so edit_file would damage it. Change it with run_command, in the file's own encoding.`, summary: 'another encoding', sources: [] };
        const r = edit.apply(before, a.old_text, a.new_text, a.path);
        if (r.error) return { ok: false, text: `Error: ${r.error}`, summary: 'not changed', sources: [] };
        const extra = await save(f, r.text, before, signal, onProgress); changedPage(f); if (!asked) quietly(f);
        return { ok: true, text: `Changed ${f} at line ${r.line}.${extra}${wrong(f, r.text)}`, summary: edit.summary(r), file: madeOne(f), sources: [] };
      } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: cut(e.message, 120), sources: [] }; }
    }
    const label = (name, a) => (name === 'run_command' ? `Running: ${cut(visible(String(a.command || '').split('\n')[0]), 90)}` : name === 'read_file' ? `Reading file: ${cut(a.path, 90)}` : name === 'search_files' ? `Searching files: ${cut(visible(a.query), 80)}`
      : name === 'write_file' ? `Writing: ${cut(a.path, 90)}` : name === 'edit_file' ? `Editing: ${cut(a.path, 90)}` : name === 'look_at_page' ? preview.label(a) : null);
    return { definitions: () => (pages ? [...DEFS, preview.OWN_DEF] : DEFS), wantPages,
      // The install the user said yes to on its card: Oakbloom runs it itself, before the model is asked anything.
      get first() { const c = expected.get(chatId); return c ? { name: 'run_command', args: { command: c } } : null; },
      // Is this address a page made here (not one on the web)?
      ownPage: t => { t = String(t || '').trim(); if (/^file:/i.test(t)) return true; try { return ownpages.isLocal(new URL(/^https?:/i.test(t) ? t : /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(t) ? `http://${t}` : 'x:').hostname); } catch { return false; } },
      get unseen() { return dirty ? page : null; },
      // At the end of an answer: what is still wrong with the page. One that nobody looked at is opened now.
      async pageFaults(signal) { if (dirty && page) { const r = await lookAt({ file: page }, signal); if (!r.ok) return null; } return page && faults.length ? { page, faults } : null; },
      terminal: !!terminal, rules: () => RULES, question, allow, allowAll, execute, label, unread, writeBytes, readBytes, copied: () => copied,
      get documents() { return documents; }, get reminders() { return ABOUT_REMINDERS.test(said); }, get version() { return version; }, wantDocuments() { if (!documents) { documents = true; version++; } } };
  }

  return { forChat, LOG, COPIES, dir, prepare, mine, expect: (id, command) => { if (command) expected.set(id, command); else expected.delete(id); }, forget: id => { places.delete(id); trusted.delete(id); expected.delete(id); chats.delete(id); } };
}

module.exports = { make, part, ABOUT_DOCUMENTS, ABOUT_PAGES, WRAP, SUDO, warningsFor, hopeless, visible, changed, supported: () => platform.LINUX || platform.WIN };
