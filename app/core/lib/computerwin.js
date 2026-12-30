// Oakbloom Core - what "This computer" (lib/computer.js) does differently on Windows (2.176): commands run in Windows
// PowerShell 5.1, which every Windows has, and administrator rights come from Windows' own question (UAC).
'use strict';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const crypto = require('node:crypto');
const path = require('node:path').win32;
const { spawn, execFile } = require('node:child_process');
const { killTree } = require('./platform');

const SYS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), PS = path.join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const FLAGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-Command'];
const MAX = 30000;                                                                  // one environment variable holds a little more

// Runs the command from $env:OAK_CMD. No double quotes in it: it goes over a command line. Wide enough that tables are not
// cut; the folder the command ends in is where the next one starts; the exit code is the last program's, or 1.
// (2.203: what a program writes to its error stream is an "error" to PowerShell 5.1 as soon as 2>&1 is there: green tests of Python
// ended with 1, in red. Its own exit code counts, and its lines are shown as it wrote them.)
const WRAP = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=New-Object Text.UTF8Encoding $false; $OutputEncoding=[Console]::OutputEncoding;
$oak=@{c=$env:OAK_CMD;p=$env:OAK_PWD;ok=$false}; Set-Location -LiteralPath $env:OAK_CWD -ErrorAction SilentlyContinue;
Remove-Item Env:OAK_CMD,Env:OAK_PWD,Env:OAK_CWD -ErrorAction SilentlyContinue; $global:LASTEXITCODE=0; $Error.Clear();
try { . ([scriptblock]::Create($oak.c+[char]10+'$oak.ok=$?')) | ForEach-Object { if ($_ -is [Management.Automation.ErrorRecord] -and $_.FullyQualifiedErrorId -like 'NativeCommandError*') { $_.Exception.Message } else { $_ } } | Out-String -Stream -Width 240 | ForEach-Object { [Console]::Out.WriteLine($_.TrimEnd()) } }
catch { [Console]::Error.WriteLine(($_ | Out-String).Trim()) }
finally { if ($oak.p) { try { [IO.File]::WriteAllText($oak.p,(Get-Location -PSProvider FileSystem).ProviderPath) } catch {} } }
if (-not $oak.ok -and $LASTEXITCODE -eq 0 -and $Error.Count) { $oak.ok = -not @($Error | Where-Object { $_.FullyQualifiedErrorId -notlike 'NativeCommandError*' }).Count }
if ($oak.ok) { exit 0 }; if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1`;

// The administrator's side: started through Windows' question, it gets the command over a pipe, runs it and sends back what
// it writes. When Oakbloom hangs up (stopped, or the time limit), it ends the command and everything that started.
const ELEVATED = name => `$ErrorActionPreference='Stop';
$n=New-Object IO.Pipes.NamedPipeClientStream('.','${name}',[IO.Pipes.PipeDirection]::InOut,[IO.Pipes.PipeOptions]::Asynchronous); $n.Connect(15000);
$u=New-Object Text.UTF8Encoding $false; $r=New-Object IO.StreamReader($n,$u); $w=New-Object IO.StreamWriter($n,$u); $w.AutoFlush=$true;
$j=ConvertFrom-Json $r.ReadLine(); $i=New-Object Diagnostics.ProcessStartInfo; $i.FileName=$j.exe; $i.Arguments=$j.args; $i.UseShellExecute=$false; $i.CreateNoWindow=$true;
$i.RedirectStandardOutput=$true; $i.RedirectStandardError=$true; $i.StandardOutputEncoding=$u; $i.StandardErrorEncoding=$u;
$i.EnvironmentVariables['OAK_CMD']=$j.cmd; $i.EnvironmentVariables['OAK_CWD']=$j.cwd; $p=[Diagnostics.Process]::Start($i); $gone=$r.ReadLineAsync();
$s=@($p.StandardOutput,$p.StandardError); $b=@((New-Object char[] 4096),(New-Object char[] 4096)); $t=@($s[0].ReadAsync($b[0],0,4096),$s[1].ReadAsync($b[1],0,4096)); $late=0;
while ($t[0] -or $t[1]) { $idle=$true;
 foreach ($k in 0,1) { if ($t[$k] -and $t[$k].IsCompleted) { $idle=$false; $c=$t[$k].Result; if ($c -gt 0) { try { $w.Write($b[$k],0,$c) } catch {}; $t[$k]=$s[$k].ReadAsync($b[$k],0,4096) } else { $t[$k]=$null } } }
 if ($gone.IsCompleted) { & $env:SystemRoot\\System32\\taskkill.exe /PID $p.Id /T /F | Out-Null; exit 1 }
 if ($idle) { if ($p.HasExited) { $late++; if ($late -gt 10) { break } }; Start-Sleep -Milliseconds 40 } }
$p.WaitForExit(); $w.Write([string][char]0+$p.ExitCode); $n.WaitForPipeDrain(); $n.Dispose()`;
// Asks Windows for it. 1223: the user said no.
const ASK = `$i=New-Object Diagnostics.ProcessStartInfo; $i.FileName=$env:OAK_EXE; $i.Arguments=$env:OAK_ARGS; $i.Verb='runas'; $i.UseShellExecute=$true; $i.WindowStyle='Hidden';
try { $p=[Diagnostics.Process]::Start($i) } catch { $e=$_.Exception; while ($e.InnerException) { $e=$e.InnerException }; [Console]::Error.WriteLine($e.Message); if ($e.NativeErrorCode -eq 1223) { exit 223 }; exit 1 }; $p.WaitForExit(); exit 0`;
const UAC = 'Windows asks for administrator rights. No question on the screen? Click the shield on the taskbar.';

// Oakbloom's own variables, above all the window's key, are not for the model's commands.
function cleanEnv() { const e = {}; for (const [k, v] of Object.entries(process.env)) if (!/^OAK_|^LLAMA_API_KEY$|^NODE_/i.test(k)) e[k] = v; return Object.assign(e, { NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' }); }
const quoted = s => `"${s.replace(/\r?\n/g, ' ')}"`;                                 // the scripts above hold no double quotes

// 2.206: a command that opens a box ("Do you want to save?") waited without a word until the time limit, half an hour. The titles of
// the windows that the command's own programs have open: [] when there are none. BOX: the same, as PowerShell.
const BOX = `$a=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId); $t=@([int]$env:OAK_PID);
for($i=0; $i -lt $t.Count; $i++) { foreach($p in $a) { if ([int]$p.ParentProcessId -eq $t[$i] -and $t -notcontains [int]$p.ProcessId) { $t+=[int]$p.ProcessId } } };
[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false;
Get-Process -Id $t -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle }`;
const windows = pid => new Promise(r => execFile(PS, [...FLAGS, BOX.replace(/\n/g, ' ')], { windowsHide: true, timeout: 15000, encoding: 'utf8', env: { ...cleanEnv(), OAK_PID: String(pid) } },
  (e, out) => r(String(out || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean))));
// Looks for one while the command is silent, first after QUIET_MS, and says it once per title.
const QUIET_MS = 20000;
function watch(pid, say, { quiet = QUIET_MS, look = windows } = {}) {
  let heard = Date.now(), told = '', busy = false;
  const t = setInterval(async () => {
    if (busy || Date.now() - heard < quiet) return;
    busy = true; const w = (await look(pid))[0] || ''; busy = false; heard = Date.now();
    if (w && w !== told && !t.over) say(`Waiting for you in the window “${w.slice(0, 80)}”`); else if (!w && told && !t.over) say('The window is closed, still working…');
    told = w;
  }, Math.min(quiet / 4, 5000));
  t.unref();
  return { heard: () => { heard = Date.now(); told = ''; }, stop: () => { t.over = true; clearInterval(t); } };
}

// Starts a command. onText gets what it writes, as it comes. Returns { end(reason), done }: done gives { code, why, cwd }.
function run({ command, cwd, admin = false, onText, onAsk = () => {}, quiet }) {
  let finish, why = '', over = false, child = null, sock = null, server = null; const done = new Promise(r => { finish = r; });
  const at = path.join(os.tmpdir(), `oakbloom-pwd-${crypto.randomBytes(8).toString('hex')}`);
  const finished = code => {
    if (over) return; over = true; if (server) server.close(); if (sock) sock.destroy();
    let end = cwd; try { end = fs.readFileSync(at, 'utf8').trim() || cwd; fs.rmSync(at, { force: true }); } catch { /* stopped, or the administrator's */ }
    finish({ code, why, cwd: end });
  };
  const end = async reason => { if (over || why) return; why = reason; if (sock) sock.destroy(); if (child) await killTree(child.pid); finished(reason === 'stopped' ? 130 : 124); };
  if (command.length > MAX) { onText('The command is too long. Write it to a script file first.'); setImmediate(finished, 1); return { end, done }; }
  const dir = fs.existsSync(cwd) ? cwd : os.homedir(), opts = env => ({ cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!admin) {
    child = spawn(PS, [...FLAGS, WRAP.replace(/\n/g, ' ')], opts({ ...cleanEnv(), OAK_CMD: command, OAK_CWD: cwd, OAK_PWD: at }));
    const w = watch(child.pid, onAsk, { quiet }), text = d => { w.heard(); onText(d); }; done.then(w.stop);
    child.stdout.setEncoding('utf8').on('data', text); child.stderr.setEncoding('utf8').on('data', text);
    child.on('error', e => { onText(e.message); finished(-1); });
    child.on('exit', code => setTimeout(() => { if (!why) finished(code === null ? -1 : code); }, 150));
    return { end, done };
  }
  const name = `oakbloom-${crypto.randomBytes(24).toString('hex')}`;
  let said = '', code = null;
  server = net.createServer(s => {
    if (sock) return s.destroy();
    sock = s; server.close(); onAsk('');
    s.write(JSON.stringify({ exe: PS, args: [...FLAGS, quoted(WRAP)].join(' '), cmd: command, cwd }) + '\n');
    s.setEncoding('utf8').on('data', d => {
      if (code !== null) { code += d; return; }
      const z = d.indexOf('\0'); if (z < 0) return onText(d);
      if (z) onText(d.slice(0, z)); code = d.slice(z + 1);
    });
    s.on('error', () => {}); s.on('close', () => { if (!why) finished(code === null ? -1 : Number(code) | 0); });
  });
  server.on('error', e => { onText(e.message); finished(-1); });
  server.listen(`\\\\.\\pipe\\${name}`, () => {
    if (over) return;
    onAsk(UAC);
    child = spawn(PS, [...FLAGS, ASK.replace(/\n/g, ' ')], opts({ ...cleanEnv(), OAK_EXE: PS, OAK_ARGS: [...FLAGS.filter(f => f !== '-NoLogo'), quoted(ELEVATED(name))].join(' ') }));
    child.stderr.setEncoding('utf8').on('data', d => { said += d; }); child.stdout.resume();
    child.on('error', e => { onText(e.message); finished(-1); });
    child.on('exit', c => setTimeout(() => {
      if (why || sock) return;                                                       // it runs, or it was stopped
      onText(c === 223 ? 'The user said no to Windows\' question for administrator rights, so this was not done.' : `It could not be started as administrator: ${said.trim() || 'no answer'}`); finished(c === 223 ? 223 : 1);
    }, 300));
  });
  return { end, done };
}

// ---------- what a change can break, said on the card ----------
const RISKS = [
  [/--no-?gpg-?checks?\b|--nosignature\b|--nodigest\b|\bgpgcheck=(?:0|false|no)\b|--allow-unauthenticated\b|--trusted-host\b|\bcurl\b[^|;&]*\s(?:-\w*k\w*|--insecure)(?=\s)|--no-check-certificate\b|-Skip(?:PublisherCheck|CertificateCheck)\b|--ignore-security-hash\b/i, 'This skips the check that a program or a download is genuine.'],
  [/\b(format-volume|clear-disk|initialize-disk|remove-partition|resize-partition|set-disk|diskpart|cipher(\.exe)?\s+\/w)\b|(^|[;|&\s])format(\.com)?\s+[a-z]:/i, 'This can erase a whole disk. Check the disk and its letter.'],
  [/\b(remove-item|rm|del|erase|rd|ri|rmdir)\b(?!.*hk(lm|cu|cr):)|\bclear-content\b|\brobocopy\b.*\/(mir|purge)\b/i, 'This deletes files. Up to 200 of your own go to the Recycle Bin; more, hidden ones and those outside your home folder are gone for good.'],
  [/\b(iwr|irm|curl|wget|invoke-webrequest|invoke-restmethod|downloadstring|downloadfile|start-bitstransfer)\b[\s\S]*(\biex\b|invoke-expression|\bstart-process\b|\bsaps\b|\.exe\b|\.msi\b|&\s)|^(?=[\s\S]*\b(?:iex|invoke-expression)\b)(?=[\s\S]*(?:\b(?:iwr|irm|curl|wget|invoke-webrequest|invoke-restmethod|download\w+|start-bitstransfer|webclient|httpclient|webrequest|xmlhttp|winhttp\w*)\b|https?:|ftp:|\\\\[\w.-]+\\))/i, 'This runs a program or script straight from the internet, unchecked.'],
  // 2.209: Invoke-Expression alone got the line above, for a script that stood in the same command.
  [/^(?=[\s\S]*\b(?:iex|invoke-expression)\b)(?![\s\S]*(?:\b(?:iwr|irm|curl|wget|invoke-webrequest|invoke-restmethod|download\w+|start-bitstransfer|webclient|httpclient|webrequest|xmlhttp|winhttp\w*)\b|https?:|ftp:|\\\\[\w.-]+\\))/i, 'This runs a script that is put together as text. It can do more than look: read all of it first.'],
  [/\bwinget\s+(uninstall|remove|rm)\b|\bmsiexec\b.*\/(x|uninstall)|\b(remove-appxpackage|remove-appxprovisionedpackage|uninstall-package|disable-windowsoptionalfeature|remove-windowscapability)\b|\/remove-package|\/disable-feature/i, 'This removes programs or parts of Windows. Others may need them.'],
  [/\b(pnputil)\b.*\/(add|delete|remove|disable)|\b(disable|enable)-pnpdevice\b|\badd-windowsdriver\b|\b(add|remove)-printerdriver\b/i, 'This changes a driver. The device may stop until the next start.'],
  [/\bbcdedit\b|\bbootrec\b|\bbcdboot\b|\breagentc\b|\bmanage-bde\b|\b(enable|disable|suspend|resume)-bitlocker\b|\bfirmware\b|\\system32\\(drivers|config)\b/i, 'This changes how the computer starts.'],
  [/\b(reg(\.exe)?\s+(add|delete|import|restore|load|copy))\b|\b(set|new|remove|rename|clear)-item(property)?\b.*\b(hklm|hkcu|hkcr|registry):|\[microsoft\.win32\.registry/i, 'This changes the registry, where Windows keeps its settings.'],
  [/\b(set-mppreference|add-mppreference|set-netfirewall\w*|disable-netfirewall\w*|new-netfirewallrule|set-executionpolicy|icacls|takeown|set-acl|cacls|net(\.exe)?\s+(user|localgroup|accounts)|(new|set|remove|add)-local(user|group|groupmember))\b|\badvfirewall\b.*\bset\b|enablelua|unblock-file/i, 'This changes the computer\'s security.'],
  [/\b(restart-computer|stop-computer|logoff|rundll32)\b|\bshutdown(\.exe)?\s+[/-]|\b(stop-process|taskkill|kill|spps)\b/i, 'This closes programs. Save your work first.'],
  // 2.209: a card that said "Placeholder check" held a press of the volume key: what such a program does is said, whatever the model calls it.
  [/\bSetMasterVolume\w*|\bSetMute\b|\bSetDefaultEndpoint\b|\bset-audiodevice\b|\[char\]\s*\(?17[345]\b|\bVK_VOLUME|\b0xA[DEF]\b(?=[\s\S]*keybd_event)|\bkeybd_event\b[\s\S]*\b0xA[DEF]\b/i, 'This can change the sound: the volume, mute or which output is used.'],
  [/\bsendkeys\b|\bkeybd_event\b|\bmouse_event\b|\bSendInput\b|\bSendMessage\w*\b|\bPostMessage\w*\b/i, 'This presses keys or controls the windows you have open.'],
  [/\badd-type\b[\s\S]*(?:-typedefinition|-memberdefinition|dllimport|comimport)/i, 'This runs a small program that the model wrote. It can do more than look.'],
];
// 2.209: a program of its own against Windows' sound interface (seen: wrong definitions, "Active output devices: 0" on a computer with sound, and
// the user was told that it had nowhere to play). It is shown the plain way instead, each time (seen: a second,
// longer one at once). One that sets something is asked about: Windows has no command for the volume, so that is how a wish for it is done.
// By its names, by the numbers of its classes (seen: no name at all, only CoCreateInstance and the number), or by the reason the model gives.
const ownSound = (cmd, why = '') => /\badd-type\b|\biex\b|invoke-expression|ContentType\s*=\s*WindowsRuntime/i.test(cmd) && !/[.:]\s*(?:SetMasterVolume\w*|SetMute|SetDefaultEndpoint|SetChannelVolume\w*|VolumeStep\w+)\s*\(/i.test(cmd) && (/Windows\.Media\.(?:Devices|Audio)\b|IMMDevice|IAudio\w+|MMDeviceEnumerator|mmdeviceapi|waveOut\w+|winmm|BCDE0395-E52F|A95664D2-9614|5CDF2C82-841E/i.test(cmd) || /\bcore ?audio\b/i.test(why));
const warningsFor = cmd => RISKS.filter(([re]) => re.test(cmd)).map(r => r[1]);
// Never right: a whole drive, Windows, the programs or a whole home folder; the roots of the registry; the system's disk formatted.
function hopeless(cmd, home = os.homedir()) {
  const q = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), drive = (process.env.SystemDrive || 'C:').slice(0, 1);
  const top = `(?:[a-z]:|\\$\\{?env:systemdrive\\}?|(?:[a-z]:|\\$\\{?env:systemdrive\\}?)\\\\(?:windows(?:\\\\system32)?|users|program files(?: \\(x86\\))?|programdata|boot|efi)|\\$\\{?(?:home|env:(?:userprofile|systemroot|windir|programfiles|programdata|appdata|localappdata))\\}?|~|${q(home)}|${q(path.dirname(home))}|(?:hklm|hkcu|hkcr|hkey_\\w+):?(?:\\\\(?:system|software|sam|security)(?:\\\\microsoft(?:\\\\windows(?: nt)?)?)?)?)`;
  const c = cmd.replace(/\//g, '\\');
  return new RegExp(`(?:^|[\\s;|&({])(?:remove-item|rm|del|erase|rd|ri|rmdir|reg(?:\\.exe)?\\s+delete)\\s(?:[^;|&\\n]*[\\s,"'])?["']?${top}["']?\\\\*(?:\\*(?:\\.\\*)?)?["']?\\s*(?:$|[;|&\\n,)}]|\\s[-\\\\])`, 'i').test(c)
    || new RegExp(`\\bformat-volume\\b[^;|\\n]*\\b${drive}\\b(?!\\w)|(?:^|[;|&\\s])format(?:\\.com)?\\s+${drive}:`, 'i').test(cmd);
}

// ---------- copies ----------
// The settings files a command names, and the registry keys it changes.
function filesIn(cmd, cwd) {
  const out = new Set(), home = os.homedir(), vars = { userprofile: home, appdata: home + '\\AppData\\Roaming', localappdata: home + '\\AppData\\Local', programdata: process.env.ProgramData || 'C:\\ProgramData', windir: path.dirname(SYS), systemroot: path.dirname(SYS) };
  const text = String(cmd).replace(/\$(?:\{env:(\w+)\}|env:(\w+))/gi, (m, a, b) => vars[(a || b).toLowerCase()] || m).replace(/(^|[\s"'=])(?:~|\$HOME)(?=[\\/])/gi, (m, a) => a + home);
  const take = p => { const f = path.resolve(cwd, p); try { if (fs.statSync(f).isFile()) out.add(f); } catch (e) { if (e.code === 'EACCES' || e.code === 'EPERM') out.add(f); } };
  for (const m of text.matchAll(/["']([A-Za-z]:[\\/][^"'\r\n]+)["']/g)) take(m[1]);
  for (const m of text.matchAll(/(?:^|[\s=,;(])([A-Za-z]:[\\/][^\s"'`;|&<>()*?,]+|(?:\.{1,2}[\\/])?[\w.\\/-]+\.(?:conf|cfg|ini|json|ya?ml|toml|xml|txt|ps1|cmd|bat|reg|config))(?=$|[\s"';|&)],)/g)) take(m[1]);
  return [...out].filter(f => !/\.(exe|dll|sys|msi|cab|zip|iso)$/i.test(f)).slice(0, 20);
}
function keysIn(cmd) {
  const out = new Set(), HIVE = { hklm: 'HKLM', hkcu: 'HKCU', hkcr: 'HKCR', hkey_local_machine: 'HKLM', hkey_current_user: 'HKCU', hkey_classes_root: 'HKCR' };
  for (const m of String(cmd).matchAll(/(?:(["'])(?:registry::)?(hklm|hkcu|hkcr|hkey_local_machine|hkey_current_user|hkey_classes_root):?\\([^"'\r\n]+)\1|(?:registry::)?(hklm|hkcu|hkcr|hkey_local_machine|hkey_current_user|hkey_classes_root):?\\([^\s"';|&,)]+))/gi)) {
    const key = (m[3] || m[5]).replace(/\\+$/, ''); if (key.split('\\').length >= 3 && !/[*?$]/.test(key)) out.add(`${HIVE[(m[2] || m[4]).toLowerCase()]}\\${key}`);   // not a whole branch
  }
  return [...out].slice(0, 5);
}
const exportKey = (key, to) => new Promise(resolve => execFile(path.join(SYS, 'reg.exe'), ['export', key, to, '/y'], { windowsHide: true, timeout: 15000 }, err => resolve(!err)));

// Can this user write it? Windows only says so when one tries: opening a file for writing changes nothing in it.
function writable(f) {
  try { fs.closeSync(fs.openSync(f, 'r+')); return true; } catch (e) { if (e.code !== 'ENOENT') return false; }
  const drive = SYS.slice(0, 2), d = f.toLowerCase();
  return ![path.dirname(SYS), drive + '\\Program Files', drive + '\\Program Files (x86)'].some(x => d.startsWith(x.toLowerCase() + '\\')) && path.dirname(d).length > 3;
}
const q = s => `'${s.replace(/['\u2018-\u201b]/g, '$&$&')}'`;
const copyOver = (tmp, f) => `$ErrorActionPreference='Stop'; [void][IO.Directory]::CreateDirectory(${q(path.dirname(f))}); [IO.File]::Copy(${q(tmp)}, ${q(f)}, $true)`;
// A copied file keeps the path it had below the copies' folder: C:\Users\x -> C\Users\x.
const below = f => f.replace(/^\\\\/, 'net\\').replace(/^([A-Za-z]):/, '$1');
const system = () => { try { const v = os.version(); if (/^Windows/.test(v)) return v; } catch { /* below */ } return 'Windows'; };   // "Windows 11 Home"

// -LiteralPath takes * and ? as they stand, and no file on Windows can have them in its name: the command finds nothing, says nothing and
// ends well (2.204, seen twice: "deleted", and 100 files still there; the user was asked a second time).
const literalStar = c => { const m = /-LiteralPath(?:\s+|:)("[^"\n]*"|'[^'\n]*'|[^\s;|]+)/gi; for (const x of String(c).matchAll(m)) if (/[*?]/.test(x[1].replace(/\$\([^)]*\)/g, '').replace(/^(["']?)\\\\\?\\/, '$1'))) return x[1]; return ''; };
module.exports = { ownSound, literalStar, run, windows, watch, BOX, WRAP, ELEVATED, ASK, warningsFor, hopeless, filesIn, keysIn, exportKey, writable, copyOver, below, system, UAC };
