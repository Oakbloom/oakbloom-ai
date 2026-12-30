// Oakbloom Core - "This computer" on Windows (2.176): which PowerShell commands only look, so they run without asking. As
// lib/readonly.js for Linux: a list of what is allowed; whatever this file does not follow for certain is asked about.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path').win32;

const env = () => { const h = os.homedir(), w = process.env.SystemRoot || 'C:\\Windows'; return { home: h, windir: w, drive: w.slice(0, 2) }; };
// The few variables that stand for a folder. Everything else with a $ is not followed.
function folderOf(name, e) {
  const n = name.toLowerCase();
  return { home: e.home, 'env:userprofile': e.home, 'env:systemroot': e.windir, 'env:windir': e.windir, 'env:systemdrive': e.drive, 'env:programfiles': e.drive + '\\Program Files',
    'env:programdata': e.drive + '\\ProgramData', 'env:appdata': e.home + '\\AppData\\Roaming', 'env:localappdata': e.home + '\\AppData\\Local', 'env:temp': e.home + '\\AppData\\Local\\Temp' }[n] || null;
}
const VAR = /^\$(?:\{(home|env:\w+)\}|(env:\w+|home)(?![\w:?]))/i;
const LIT = "(?:'[^'\u2018-\u201b\\r\\n]*'|\"[^\"$`\u201c-\u201e\\r\\n]*\"|\\d+(?:\\.\\d+)?(?:[KMGT]B)?|\\$true|\\$false|\\$null|\\(Get-Date\\)(?:\\.Add(?:Days|Hours|Minutes)\\(-?\\d+\\))?)";
const PROP = '\\$_(?:\\.\\w+)+(?![\\w(\\[])', TEST = `(?:-not\\s+)?(?:${PROP}(?:\\s+-[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch)\\s+${LIT}|\\s+-[ci]?(?:not)?in\\s+(?:@\\(\\s*${LIT}(?:\\s*,\\s*${LIT})*\\s*\\)|${LIT}(?:\\s*,\\s*${LIT})*))?)`;
// 2.209: ( ) around such comparisons and nothing else: whatever else a bracket holds in PowerShell can be a command that runs.
const TESTS = `${TEST}(?:\\s+-(?:and|or)\\s+${TEST})*`, PART = `(?:${TEST}|(?:-not\\s+)?\\(\\s*${TESTS}\\s*\\))`;
const FILTER = new RegExp(`^\\{\\s*${PART}(?:\\s+-(?:and|or)\\s+${PART})*\\s*\\}`, 'i');           // { $_.Status -eq 'Error' -and ... }
const TABLE = new RegExp(`^@\\{\\s*\\w+\\s*=\\s*${LIT}(?:\\s*,\\s*${LIT})*(?:\\s*[;\\n]\\s*\\w+\\s*=\\s*${LIT}(?:\\s*,\\s*${LIT})*)*\\s*;?\\s*\\}`, 'i');   // @{LogName='System'; Level=2}

// Splits a command line into commands of plain words. null: something in it that this file does not follow.
function split(text, e = env()) {
  const s = String(text || ''); let i = 0;
  const run = inner => {
    const cmds = []; let words = [], w = null, whole = false, piped = false;                      // whole: a ( ) stood at the command's start
    const endWord = () => { if (w) { words.push(w); w = null; } };
    const endCmd = () => { endWord(); const any = words.length > 0 || whole; if (words.length) { words.piped = piped; cmds.push(words); } piped = false; words = []; whole = false; return any; };
    const add = (t, quoted) => { w = w || { t: '', quoted: false }; w.t += t; if (quoted) w.quoted = true; };
    while (i < s.length) {
      const c = s[i], rest = s.slice(i);
      if (/[^\x20-\x7e\t\r\n\p{L}\p{M}\p{N}]/u.test(String.fromCodePoint(s.codePointAt(i)))) return null;   // other quotes and dashes mean something to PowerShell
      if (c === ')' && inner) { endCmd(); return cmds; }
      if (whole && !/[\s|;)]/.test(c)) return null;
      if (c === "'") {
        const m = /^'((?:[^'\u2018-\u201b]|'')*)'/.exec(rest); if (!m) return null;
        if (!w) w = { t: '', quoted: true, text: true };
        add(m[1].replace(/''/g, "'"), true); i += m[0].length; continue;
      }
      if (c === '"') {
        if (!w) w = { t: '', quoted: true, text: true };
        add('', true); i++;
        for (;;) {
          if (i >= s.length || s[i] === '`' || /[\u201c-\u201e]/.test(s[i])) return null;
          if (s[i] === '"') { if (s[i + 1] !== '"') { i++; break; } w.t += '"'; i += 2; continue; }
          if (s[i] === '$') { const m = VAR.exec(s.slice(i)), f = m && folderOf(m[1] || m[2], e); if (!f) return null; w.t += f; i += m[0].length; continue; }
          w.t += s[i++];
        }
        continue;
      }
      if (c === '$' && !w) { const m = VAR.exec(rest), f = m && folderOf(m[1] || m[2], e); if (!f) return null; add(f, true); i += m[0].length; continue; }
      if (c === '{' && !w && words.length) { const m = FILTER.exec(rest); if (!m) return null; words.push({ t: m[0], block: true }); i += m[0].length; continue; }
      if (c === '@' && !w && words.length) { const m = TABLE.exec(rest); if (!m) return null; words.push({ t: m[0], table: true }); i += m[0].length; continue; }
      if (c === '(') {
        if (w || words.length || whole) return null;
        i++; const sub = run(true); if (!sub || !sub.length || s[i] !== ')') return null;
        i++; const m = /^(?:\.[A-Za-z]\w*)*(?=[\s|;)]|$)/.exec(s.slice(i)); if (!m) return null;
        i += m[0].length; cmds.push(...sub); whole = true; continue;
      }
      if (/[$`(){}@&<%\[\]]/.test(c) && !(c === '%' && !w && !words.length)) return null;
      if (c === '#' && !w) { while (i < s.length && s[i] !== '\n') i++; continue; }
      if (c === '>' || (/[12*]/.test(c) && s[i + 1] === '>' && !w)) { const m = /^(?:2>&1|[12*]?>\s*\$null)(?=[\s|;)]|$)/i.exec(rest); if (!m) return null; endWord(); i += m[0].length; continue; }
      if (c === '|') { if (s[i + 1] === '|' || !endCmd()) return null; piped = true; i++; const m = /^\s*/.exec(s.slice(i)); i += m[0].length; if (i >= s.length) return null; continue; }
      if (c === ';' || c === '\n' || c === '\r') { endCmd(); i++; continue; }
      if (c === ' ' || c === '\t' || c === ',') { endWord(); i++; continue; }
      if (c === '~' && !w && /^~(?=[\\/\s;|]|$)/.test(rest)) { add(e.home); i++; continue; }
      add(c); i++;
    }
    if (inner) return null;
    endCmd(); return cmds;
  };
  return run(false);
}

// Files that may be read without asking: Windows' own and the user's visible ones. AppData, hidden folders and other
// people's folders hold sign-ins, keys and browser data. Never a network path: Windows would send it your sign-in.
const SECRET = /(^|\\)(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|[^\\]*\.(pem|key|pfx|p12|kdbx|ovpn|ppk|jks|keyring|rdp|cred)|credentials(\.json)?|secrets?(\.\w+)?|wallet\.dat|core\.key|unattend\.xml|autounattend\.xml|sysprep\.inf|ntuser\.dat.*|sam|security|consolehost_history\.txt)$|(^|\\)(\.ssh|\.gnupg|\.aws|\.azure|panther|config\\regback|system32\\config|wlansvc|ntds)(\\|$)/i;
const under = (p, d) => { p = p.toLowerCase(); d = d.toLowerCase().replace(/\\$/, ''); return p === d || p.startsWith(d + '\\'); };
const plain = p => !/^[\\/]{2}|::|^\\?\\\?\\|~\d/.test(p) && !/[:*?"<>|\x00-\x1f]/.test(p.replace(/^[A-Za-z]:/, '')) && !/^[A-Za-z]{2,}:/.test(p) && !/[. ](?=[\\/]|$)/.test(p.replace(/(^|[\\/])\.{1,2}(?=[\\/]|$)/g, '$1'));
function mayRead(p, cwd, home) {
  const e = env(); if (home) e.home = home;
  if (!plain(p) || /^[\\/]{2}/.test(cwd || '')) return false;
  if (/^[A-Za-z]:(?![\\/])/.test(p)) return false;                                  // "D:x": in that drive's own folder
  let full = path.resolve(cwd || e.home, p), h = e.home;
  if (process.platform === 'win32') {
    try { full = fs.realpathSync.native(full); } catch { /* not there: judged by its name */ }
    try { h = fs.realpathSync.native(h); } catch { /* as it is */ }
  }
  if (/^\\\\/.test(full) || SECRET.test(full) || SECRET.test(p)) return false;
  if (under(full, h)) return !path.relative(h, full).split('\\').some(x => /^(\.(?!gitignore$|editorconfig$|github$|vscode$)|appdata$)/i.test(x));
  if (under(full, path.dirname(h)) || under(full, e.drive + '\\Users')) return under(full, e.drive + '\\Users\\Public');
  if (under(full, e.drive + '\\ProgramData')) return /^\.(log|txt|etl)$/i.test(path.extname(full));
  return true;
}
// Only names are shown (a list of files, whether one is there): any place of this computer, but no network path.
const mayList = p => !/^[\\/]{2}|::|^[A-Za-z]{2,}:/.test(p) || /^HK(LM|CU):\\/i.test(p) || /^(HKLM|HKCU):$/i.test(p);

// ---------- PowerShell's own commands ----------
const NAME = /^(algorithm|name|displayname|path|literalpath|filter|include|exclude|recurse|depth|force|file|directory|hidden|class|classname|namespace|property|expandproperty|excludeproperty|first|last|skip|unique|descending|autosize|wrap|maxevents|filterhashtable|logname|listlog|listprovider|providername|newest|entrytype|instanceid|source|after|before|status|presentonly|friendlyname|id|tail|totalcount|head|raw|encoding|pattern|simplematch|context|casesensitive|list|quiet|notmatch|allmatches|addressfamily|interfacealias|interfaceindex|state|localport|remoteport|localaddress|physical|includehidden|driveletter|disknumber|number|uniqueid|type|width|stream|groupby|hidetableheaders|count|sum|average|maximum|minimum|line|word|character|erroraction|warningaction|oldest|module|all|allusers|packagetypefilter|taskname|taskpath|psprovider|isvalid|pathtype|leaf|parent|resolve|childpath|format|uformat|date|culture|keyname|devicename|online|compress|notypeinformation|delimiter|exact|commandtype|syntax|displayroot|physicaldisk|profile|dnsonly|type|errorid|ea|n|l|asstring|noelement|inputobject|referenceobject|differenceobject|includeequal|value|contains|eq|ne|like|match|gt|lt|ge|le|notlike|not|month|year|day|hour|minute|second|useculture|autoconfiguration)$/i;
const flag = w => !w.quoted && !w.block && !w.table && /^-[A-Za-z]/.test(w.t);
const VALUED = /^-(algorithm|filter|include|exclude|depth|property|expandproperty|first|last|skip|tail|totalcount|head|encoding|pattern|context|erroraction|warningaction|ea|format|width|name|count|delimiter)$/i;
const flags = a => a.every(w => !flag(w) || NAME.test(w.t.slice(1)));
const look = (a, cwd) => flags(a) && a.every(w => w.block || w.table || flag(w) || mayList(w.t));
const shape = a => flags(a);
const reads = (skip = 0) => (a, cwd) => {
  if (!flags(a)) return false;
  let left = skip;
  return a.every((w, i) => {
    if (flag(w)) { if (/^-(pattern)$/i.test(w.t)) left = 0; return true; }
    if (w.block || w.table) return false;
    if (i && flag(a[i - 1]) && VALUED.test(a[i - 1].t)) return true;
    if (left > 0) { left--; return true; }
    if (/[*?[\]]/.test(w.t)) {                                                        // C:\Windows\Logs\*.log
      const at = w.t.slice(0, w.t.search(/[*?[\]]/)), dir = at.slice(0, at.lastIndexOf('\\') + 1);
      return /^[A-Za-z]:\\/.test(dir) && plain(dir + 'x') && !/\.\./.test(w.t) && under(path.normalize(dir), env().windir) && !SECRET.test(w.t) && mayRead(dir + 'x', cwd);
    }
    return mayRead(w.t, cwd);
  });
};
const REG = /^(?:HKLM|HKCU):\\/i, REGSECRET = /winlogon|\\sam(\\|$)|\\security(\\|$)|\\lsa(\\|$)|sessions|password|credential|\\putty|\\identit|\\account|oauth|token/i;
const item = (a, cwd) => look(a, cwd) && !a.some(w => REG.test(w.t) && REGSECRET.test(w.t));
const GET = new Map(Object.entries({
  // files
  'get-childitem': look, 'get-item': item, 'get-itemproperty': item, 'get-itempropertyvalue': item, 'test-path': look, 'resolve-path': look, 'split-path': look, 'join-path': look, 'get-content': reads(), 'select-string': reads(1), 'get-filehash': reads(), 'get-acl': look, 'get-authenticodesignature': look, 'get-location': shape, 'get-psdrive': shape,
  // the shape of what is shown
  'select-object': shape, 'where-object': shape, 'sort-object': shape, 'group-object': shape, 'measure-object': shape, 'format-table': shape, 'format-list': shape, 'format-wide': shape, 'out-string': shape, 'out-null': shape, 'out-host': shape, 'convertto-json': shape, 'convertto-csv': shape, 'get-member': shape, 'get-unique': shape, 'write-output': shape, 'write-host': shape, 'get-date': shape,
}));
for (const n of ('Get-CimClass Get-WmiObject Get-CimInstance Get-ComputerInfo Get-Process Get-Service Get-WinEvent Get-EventLog Get-HotFix Get-Command Get-Help Get-Module Get-Culture Get-UICulture Get-TimeZone Get-Uptime Get-Host Get-Counter ' +
  'Get-PnpDevice Get-PnpDeviceProperty Get-WindowsDriver Get-Printer Get-PrinterDriver Get-PrinterPort Get-PrintJob Get-AudioDevice ' +
  'Get-Disk Get-PhysicalDisk Get-Partition Get-Volume Get-StorageReliabilityCounter Get-StoragePool Get-VirtualDisk Get-BitLockerVolume ' +
  'Get-NetAdapter Get-NetAdapterStatistics Get-NetAdapterAdvancedProperty Get-NetAdapterPowerManagement Get-NetIPAddress Get-NetIPConfiguration Get-NetIPInterface Get-NetRoute Get-NetTCPConnection Get-NetUDPEndpoint Get-NetNeighbor Get-NetConnectionProfile Get-NetFirewallProfile Get-NetFirewallRule Get-DnsClientServerAddress Get-DnsClientCache Get-DnsClient ' +
  'Get-AppxPackage Get-AppxPackageManifest Get-Package Get-WindowsOptionalFeature Get-WindowsCapability Get-WindowsPackage Get-WindowsErrorReporting Get-ScheduledTask Get-ScheduledTaskInfo Get-StartApps Get-LocalUser Get-LocalGroup Get-LocalGroupMember Get-MpComputerStatus Get-MpPreference Get-MpThreat Get-MpThreatDetection Get-Tpm Confirm-SecureBootUEFI Get-ExecutionPolicy Get-ComputerRestorePoint Get-WinUserLanguageList Get-WinSystemLocale Get-SmbShare Get-SmbMapping Get-VpnConnection').split(' ')) GET.set(n.toLowerCase(), look);
const ALIAS = { ls: 'get-childitem', dir: 'get-childitem', gci: 'get-childitem', gi: 'get-item', gp: 'get-itemproperty', cat: 'get-content', type: 'get-content', gc: 'get-content', sls: 'select-string', pwd: 'get-location', gl: 'get-location', select: 'select-object', where: 'where-object', '?': 'where-object', sort: 'sort-object', group: 'group-object', measure: 'measure-object', ft: 'format-table', fl: 'format-list', fw: 'format-wide', echo: 'write-output', write: 'write-output', ps: 'get-process', gps: 'get-process', gsv: 'get-service', gcim: 'get-ciminstance', gwmi: 'get-wmiobject', gm: 'get-member', gcm: 'get-command', gu: 'get-unique', rvpa: 'resolve-path', oh: 'out-host' };

// ---------- programs ----------
const all = re => a => a.every(w => re.test(w.t));
const none = a => a.length === 0;
const start = (...ok) => a => { const t = a.map(w => w.t.toLowerCase()).join(' '); return ok.some(o => (o instanceof RegExp ? o.test(t) : t === o || t.startsWith(o + ' '))); };
const PROG = {
  hostname: none, whoami: all(/^\/(all|user|groups|priv|fo|nh|upn|fqdn)$|^(list|table|csv)$/i), systeminfo: all(/^\/(fo|nh)$|^(list|table|csv)$/i), ipconfig: all(/^\/(all|displaydns|allcompartments)$/i), getmac: all(/^\/(v|nh|fo)$|^(list|table|csv)$/i),
  tasklist: all(/^\/(v|svc|m|fo|nh|fi|apps)$|^[\w .*-]+$/i), netstat: all(/^-[abefnopqrsty]+$|^(tcp|udp|tcpv6|udpv6|ip|icmp)$/i), arp: all(/^-[agv]$/i), route: start(/^print( -[46])?$/), driverquery: all(/^\/(v|si|fo|nh)$|^(list|table|csv)$/i),
  ping: all(/^(-[n46aw]|\d{1,4}|[\w][\w.:-]*)$/i), tracert: all(/^(-[dhw46]|\d{1,4}|[\w][\w.:-]*)$/i), nslookup: a => a.length > 0 && all(/^[\w][\w.:-]*$/)(a), tree: a => a.every(w => /^\/[fa]$/i.test(w.t) || (plain(w.t) && mayList(w.t))),
  pnputil: a => /^[/-]enum-(drivers|devices|interfaces|classes|devicetree|containers)$/i.test((a[0] || { t: '' }).t) && all(/^[/-](enum-\w+|connected|disconnected|class|problem|drivers|ids|relations|services|stack|bus|instanceid|deviceids|files|interfaces|properties)$|^[^/-][\w {}&\\.-]*$/i)(a),
  powercfg: a => a.length > 0 && start(/^[/-](l|list|q|query|a|availablesleepstates|getactivescheme|lastwake|waketimers|requests|devicequery)( [\w-]+)*$/)(a),
  sc: start(/^(query|queryex|qc|qdescription|qfailure|qtriggerinfo)( (?!\\)[\w .=$-]+)*$/), 'sc.exe': null, reg: a => a.length === 2 || a.length > 2 ? /^query$/i.test(a[0].t) && /^(hklm|hkcu|hkcr|hkey_local_machine|hkey_current_user|hkey_classes_root)(\\|$)/i.test(a[1].t) && !REGSECRET.test(a[1].t) && a.slice(2).every(w => /^\/(v|ve|s|k|d|c|e|t|z)$/i.test(w.t) || !/^[/\\]/.test(w.t)) && !(a.some(w => /^\/s$/i.test(w.t)) && a[1].t.split('\\').length < 4) : false,
  netsh: start(/^(wlan show (interfaces|networks|drivers|profiles|settings|all|wlanreport)( mode=\w+)?|(interface|int) (ip|ipv4|ipv6|tcp) show \w+|(interface|int) show interface|advfirewall show \w+( state)?|winhttp show proxy|winsock show catalog)$/),
  bcdedit: start(/^$|^\/enum( (all|active|firmware|bootmgr|osloader|\{\w+\}))?( \/v)?$/), 'nvidia-smi': all(/^(-L|-q|--query-[a-z-]+=.*|--format=.*)$|^(csv|noheader|nounits|[\w.]+)$/), wevtutil: a => /^(el|gl|gli|gp|ep|enum-logs|get-log)$/i.test((a[0] || { t: '' }).t) && a.slice(1).every(w => /^[^/\\-][\w /.-]*$/.test(w.t)),
  schtasks: a => /^\/query$/i.test((a[0] || { t: '' }).t) && all(/^\/(query|fo|nh|v|tn)$|^(?!\/)[\w \\.-]+$/i)(a), w32tm: start(/^\/query \/(status|configuration|source|peers)( \/verbose)?$/), wsl: start(/^(-l|--list)( (-v|--verbose|-q|--quiet|--all|--running))*$|^(--status|--version)$/), vssadmin: start(/^list \w+$/), 'manage-bde': start(/^-status( [a-z]:)?$/), quser: none, qwinsta: none,
  winget: a => /^(list|ls|search|show|source|--version|--info)$/i.test((a[0] || { t: '' }).t) && (!/^source$/i.test(a[0].t) || /^list$/i.test((a[1] || { t: '' }).t)) && !a.some(w => /^(--(log|open-logs|logs|manifest|header|proxy|authentication.*|rainbow)|-m|-o)$/i.test(w.t)) && a.every(w => !/^[\\/]/.test(w.t)),
  dism: start(/^\/online( \/english)? \/(get-features|get-packages|get-drivers|get-capabilities|get-intl|get-currentedition)( \/format:(table|list))?$/), where: null, 'where.exe': a => a.length > 0 && all(/^[\w.*-]+$/)(a), findstr: null, more: none,
};
PROG['sc.exe'] = PROG.sc; delete PROG.sc;                                            // "sc" alone is Set-Content
delete PROG.where; delete PROG.findstr;

// One simple command that only looks: the folder the next one runs in. null: it does more, or it is not known.
function looksOnce([name, ...a], at) {
  // 2.209: a line of text to show ("---", "not there"), quoted from its first letter: PowerShell writes it out. One that could be a command's name is asked about.
  if (name.text && !a.length && /^[-=*_#]+$|\s|:$/.test(name.t)) return at;
  if (name.quoted || name.block || name.table) return null;
  let n = name.t.toLowerCase();
  if (/^(cd|chdir|sl|set-location)$/.test(n)) return a.length !== 1 || flag(a[0]) || !plain(a[0].t) || /^[A-Za-z]:$/.test(a[0].t) ? null : path.resolve(at, a[0].t);
  if (Object.prototype.hasOwnProperty.call(ALIAS, n)) n = ALIAS[n];
  if (GET.has(n)) return GET.get(n)(a, at) ? at : null;
  if (a.some(w => w.block || w.table)) return null;
  n = n === 'sc.exe' || n === 'where.exe' ? n : n.replace(/\.exe$/, '');
  return Object.prototype.hasOwnProperty.call(PROG, n) && PROG[n] && PROG[n](a) ? at : null;
}
// 2.203: a sum with dates ("how many days until…"): every piece must be one of these, so no other command, file or .NET call fits in.
// A word alone would be a command's name: the only ones are Get-Date, New-TimeSpan, Select-Object and Write-Output with their own switches.
const SUM = [/\s+|;/y, /'[^'\u2018-\u201b\r\n]*'/y, /\d+(?:\.\d+)?(?![\w.])/y, /\$(?!(?:env|function|variable|global|script|using|private|local)\b)[A-Za-z]\w*(?![\w:?])/iy, /\$(?=\()/y, /[()=,]/y, /[*/%+-](?![A-Za-z])/y,
  /(?:Get-Date|New-TimeSpan|Write-Output|Select-Object)(?![\w:.\\/-])/iy, /-(?:Date|Format|Year|Month|Day|Hour|Minute|Second|Start|End|Days|Hours|Minutes|ExpandProperty)(?![\w-])/iy, /\|(?=\s*Select-Object\s+-ExpandProperty\s+(?:Days|TotalDays|TotalHours|DayOfWeek|Date)\s*(?:$|[;\n]))/iy, /(?<=-ExpandProperty\s+)(?:Days|TotalDays|TotalHours|DayOfWeek|Date)\b/iy,
  /\[(?:datetime|timespan|int|double|math|string)\]/iy, /::(?:Parse|ParseExact|Today|Now|Round|Floor|Ceiling|Abs|DaysInMonth|IsLeapYear|new)\b/iy, /\.(?:Days|TotalDays|Hours|TotalHours|Minutes|TotalMinutes|Date|DayOfWeek|DayOfYear|Year|Month|Day|Hour|Minute|AddDays|AddHours|AddMinutes|AddMonths|AddYears|Subtract|ToString|value__)\b/iy];
function onlySums(command) {
  const s = String(command || ''); if (s.length > 2000 || !/Get-Date|\[datetime\]/i.test(s)) return false;
  const walk = t => {
    for (let i = 0; i < t.length;) {
      if (t[i] === '"') {                                                                          // "… $($x.Days) …"
        let j = i + 1;
        for (; t[j] !== '"'; j++) {
          if (j >= t.length || /[`\r\n\u201c-\u201e]/.test(t[j])) return false; if (t[j] !== '$') continue;
          if (t[j + 1] !== '(') { const m = /^\$[A-Za-z]\w*(?![\w:?])/.exec(t.slice(j)); if (!m) return false; j += m[0].length - 1; continue; }
          const m = /^\$\(((?:[^()"`]|\((?:[^()"`]|\([^()"`]*\))*\))*)\)/.exec(t.slice(j)); if (!m || !walk(m[1])) return false; j += m[0].length - 1;
        }
        i = j + 1; if (/[\w$'"]/.test(t[i] || '')) return false; continue;
      }
      const hit = SUM.find(re => { re.lastIndex = i; return re.test(t); }); if (!hit) return false; i = hit.lastIndex;
    }
    return true;
  };
  return walk(s);
}
// 2.203: "show me each of these files": Get-ChildItem of one folder's files, and for each its name and its text, nothing else. The files
// are looked up here, now: each must be one that may be read.
const EACH = /^\s*(?:Get-ChildItem|gci|ls|dir)((?:\s+(?:-File|-Path|-Filter|'[^'$`\u2018-\u201b]+'|"[^"$`\u201c-\u201e]+"|[\w.*\\:-]+))*)\s*\|\s*(?:Sort-Object(?:\s+Name)?\s*\|\s*)?(?:ForEach-Object|foreach|%)\s*\{([^{}]*)\}\s*;?\s*$/i;
const ITS = String.raw`\$_\.(?:Name|BaseName|FullName|Length|LastWriteTime|Extension)`;
const SHOWN = new RegExp(String.raw`^\s*(?:(?:Write-Output\s+|Write-Host\s+)?(?:"(?:[^"$\x60\u201c-\u201e]|\$_(?![\w.:])|\$\(${ITS}\))*"|'[^'\u2018-\u201b]*'|${ITS})|(?:Get-Content|cat|gc|type)(?:\s+(?:-Raw|-Path|-LiteralPath|-Encoding\s+\w+|-TotalCount\s+\d+|\$_(?:\.FullName)?|\$_\.Name|"\$\(\$_\.FullName\)")(?![\w.]))+)\s*$`, 'i');
function showsEach(command, cwd) {
  const m = EACH.exec(String(command || '')); if (!m || /[\u2018-\u201e]/.test(command)) return false;
  const said = m[2].split(/[;\n]/).filter(x => x.trim()); if (!said.length || !said.every(x => SHOWN.test(x))) return false;
  const words = (m[1].match(/'[^']+'|"[^"]+"|\S+/g) || []).map(w => w.replace(/^(['"])(.*)\1$/, '$2')); let at = null, filter = null;
  for (let i = 0; i < words.length; i++) {
    if (/^-file$/i.test(words[i])) continue; if (/^-filter$/i.test(words[i])) { if (filter !== null) return false; filter = words[++i] || ''; continue; } if (/^-path$/i.test(words[i])) i++;
    if (at !== null || !words[i] || /^-/.test(words[i])) return false; at = words[i];
  }
  at = at === null ? '.' : at;
  if (/[*?]/.test(at)) { if (filter !== null) return false; const k = at.lastIndexOf('\\'); filter = at.slice(k + 1); at = k < 0 ? '.' : at.slice(0, k + 1); }
  if (/[*?[\]]/.test(at) || (filter !== null && !/^[\w .*-]+$/.test(filter)) || !mayRead(at, cwd)) return false;
  const like = filter === null ? /./ : new RegExp(`^${filter.replace(/[.]/g, '\\.').replace(/\*/g, '.*')}$`, 'i'), dir = path.resolve(cwd, at);
  let names; try { names = fs.readdirSync(dir); } catch { return false; }
  return names.length <= 2000 && names.filter(n => like.test(n)).every(n => mayRead(path.join(dir, n), cwd));
}
// 2.203: "$folders = @('…', '…'); Get-ChildItem $folders": the texts are put where the name stands, and that is judged. The name must be
// the model's own and set once; 2.209: also inside "…" when it is one text ("$d\a.txt").
const TEXT = String.raw`(?:'[^'\u2018-\u201b\r\n]*'|"[^"\x60\u201c-\u201e\r\n]*")`, SET = new RegExp(String.raw`^\s*\$([A-Za-z]\w*)\s*=\s*(?:@\(\s*(${TEXT}(?:\s*,\s*${TEXT})*)\s*\)|(${TEXT}(?:\s*,\s*${TEXT})*))\s*(?:;|\r?\n)`);
function filledIn(command) {
  let s = String(command || '');
  for (let n = 0; n < 5; n++) {
    const m = SET.exec(s); if (!m) return s;
    const k = m[1].toLowerCase(); if (/^(?:home|env|true|false|null|input|args|this|pwd|host|error|profile|\w*preference|ps\w+)$/.test(k)) return s;
    let out = ''; const one = m[3] && m[3].match(new RegExp(TEXT, 'g')).length === 1 ? m[3].slice(1, -1) : null, inText = new RegExp(`\\$${k}(?!\\w)`, 'ig');
    for (const p of s.slice(m[0].length).match(new RegExp(`${TEXT}|"[^"\\x60\\u201c-\\u201e\\r\\n]*"|\\$\\w+|[\\s\\S]`, 'g')) || []) {
      if (p.length > 2 && p[0] === '"' && p.search(inText) >= 0) {
        if (one === null || /["$`\u201c-\u201e]/.test(one) || new RegExp(`\\$${k}[:?]`, 'i').test(p)) return s;
        out += p.replace(inText, () => one);
      } else out += p.toLowerCase() === '$' + k ? `\0` : p;
    }
    if (/\0\s*(?:[-+*/%]?=|\+\+|--)|\0[\w:.[({'"$]|[\w:.\])}'"$@&]\0/.test(out)) return s;                         // set again, a part of it, or joined to something
    s = out.replace(/\0/g, () => m[2] || m[3]);
  }
  return s;
}
// 2.209: "if (Test-Path X) { look } else { 'not there' }": the question and each branch are judged by themselves. No branch in a branch.
// (Seen: a file to be deleted was looked at this way first, so the user got two questions for one deletion.)
const QT = String.raw`(?:'[^'\r\n]*'|"[^"\x60\r\n]*")`, INNER = String.raw`((?:${QT}|[^'"\x60#{}])*)`;
const IF = new RegExp(String.raw`^((?:${QT}|[^'"\x60#{}])*?[;\n]|)\s*if\s*\(\s*((?:-not|!)\s*\(\s*)?(Test-Path\s(?:${QT}|[^'"\x60#{}();|])*)\)\s*(\)?)\s*\{${INNER}\}(?:\s*else\s*\{${INNER}\})?`, 'i');
const WORD = /^\s*(?:'[\p{L}\d ]+'|"[\p{L}\d ]+")\s*;?\s*$/u;                         // { "yes" }: a branch that is one quoted word only writes it out
function walk(text, at) {                                    // the folder it ends in, or null: something in it does more than look
  const m = /[\u2018-\u201e]/.test(text) ? null : IF.exec(text);
  if (!m) { const cmds = split(text); return cmds && cmds.length && cmds.every(c => (at = looksOnce(c, at)) !== null) ? at : null; }
  if (!!m[2] !== !!m[4]) return null;
  if (m[1].trim() && (at = walk(m[1], at)) === null) return null;
  if (walk(m[3], at) !== at || ![m[5], m[6] || ''].every(x => !x.trim() || WORD.test(x) || walk(x, at) === at)) return null;
  const rest = text.slice(m[0].length); return rest.trim() ? walk(rest, at) : at;
}
// Does this command only look? cwd: the folder it runs in.
function onlyLooks(command, cwd = os.homedir()) {
  if (onlySums(command) || (!/^[\\/]{2}/.test(cwd) && showsEach(command, cwd))) return true;
  return !/^[\\/]{2}/.test(cwd) && walk(filledIn(command), cwd) !== null;
}

module.exports = { onlyLooks, looksOnce, mayRead, split };
