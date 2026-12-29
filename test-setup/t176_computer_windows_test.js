// 2.176 "This computer" for real on Windows: commands in PowerShell, exit codes, Swedish letters, the folder, the time
// limit, administrator rights, copies of files and registry keys. Changes only its own temporary folder, one registry key
// of its own and one file in C:\Program Files (OAK_ADMIN_TEST=1, on a throwaway Windows whose UAC does not ask).
//   node test-setup/t176_computer_windows_test.js
'use strict';
if (process.platform !== 'win32') { console.log('Windows only: skipped'); process.exit(0); }
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const T = fs.mkdtempSync(path.join(os.homedir(), 'oak åäö ')), C = require('../app/core/lib/computer').make({ dataDir: path.join(T, 'data') });
const w = C.forChat('c1', { title: () => 'Test' }), KEY = 'HKCU:\\Software\\OakbloomTest176\\Deep';
async function run(name, args, { yes = false, signal, on } = {}) { const q = await w.question(name, args); if (q && yes) w.allow(name, args, q); return { q, r: await w.execute(name, args, signal, on) }; }
const cmd = (command, o = {}) => run('run_command', { command, ...(o.args || {}) }, o);
(async () => {
  let x = await cmd('(Get-CimInstance Win32_OperatingSystem).Caption'); assert(!x.q && x.r.ok && /Windows/.test(x.r.output), x.r.text);
  x = await cmd('ipconfig /all'); assert(!x.q && x.r.ok && /IPv4/.test(x.r.output), x.r.text);
  x = await cmd('Get-Service | Where-Object { $_.Status -eq \'Running\' } | Select-Object -First 3 Name, DisplayName | Format-Table -AutoSize'); assert(!x.q && x.r.ok && /DisplayName/.test(x.r.output), x.r.text);
  x = await cmd("Get-WinEvent -FilterHashtable @{LogName='System'; StartTime=(Get-Date).AddDays(-30)} -MaxEvents 2 | Format-List TimeCreated, Message"); assert(!x.q && x.r.ok && /TimeCreated/.test(x.r.output), x.r.text);
  console.log('ok: what only looks runs without a question');
  x = await cmd(`cd '${T}'`); assert(!x.q && x.r.ok && x.r.text.includes('Current folder: ' + T), x.r.text);
  x = await cmd("Set-Content å.txt 'räksmörgås' -Encoding UTF8"); assert(x.q && !x.r.ok && !fs.existsSync(path.join(T, 'å.txt')), 'nothing without a yes');
  x = await cmd("Set-Content å.txt 'räksmörgås' -Encoding UTF8", { yes: true }); assert(x.r.ok, x.r.text);
  x = await cmd('Get-Content å.txt -Encoding UTF8'); assert(!x.q && x.r.output.trim() === 'räksmörgås', x.r.text);
  x = await cmd('cmd /c exit 7', { yes: true }); assert.strictEqual(x.r.summary, 'exit code 7', x.r.text);
  x = await cmd('Get-Item C:\\not-there'); assert(!x.r.ok && /not-there/.test(x.r.text) && !/CLIXML/.test(x.r.text), x.r.text);
  x = await cmd('Get-Item C:\\not-there -ErrorAction SilentlyContinue; Get-Date'); assert(x.r.ok, 'the last part counts: ' + x.r.text);
  x = await cmd('if (', { yes: true }); assert(!x.r.ok && x.r.output.length > 10, x.r.text);
  x = await cmd("throw 'oops'", { yes: true }); assert(!x.r.ok && /oops/.test(x.r.text), x.r.text);
  x = await cmd("'a' * 1000", { yes: true }); assert(x.r.output.replace(/\s/g, '').length === 1000, 'nothing is cut');
  x = await cmd('$env:OAK_CMD; $env:OAK_TOKEN; Get-ChildItem Env:OAK*', { yes: true }); assert(/no output/.test(x.r.text), x.r.text);
  x = await cmd('Read-Host x', { yes: true }); assert(!x.r.ok, 'nobody can type: ' + x.r.text);
  // 2.203: a program that writes to its error stream and went well; one that did not; and a failed cmdlet beside it
  const err = c => `& '${process.execPath}' -e "console.error('two tests OK'); process.exit(${c})" 2>&1`;
  x = await cmd(err(0), { yes: true }); assert(x.r.ok && /two tests OK/.test(x.r.output) && !/NativeCommandError|CategoryInfo/.test(x.r.output), x.r.text);
  x = await cmd(err(3), { yes: true }); assert.strictEqual(x.r.summary, 'exit code 3', x.r.text);
  x = await cmd(`${err(0)}; Get-Item C:\\not-there-203`, { yes: true }); assert(!x.r.ok && /not-there-203/.test(x.r.output), x.r.text);
  console.log('ok: exit codes, errors, letters, the folder');
  let t = Date.now(); x = await cmd("Start-Process ping -ArgumentList '-n 47 127.0.0.1' -NoNewWindow -Wait", { yes: true, args: { timeout_seconds: 4 } }); assert(/time limit/.test(x.r.text) && Date.now() - t < 15000, x.r.text);
  assert(!/ping\.exe/i.test(execFileSync('tasklist', { encoding: 'utf8' })), 'nothing left');
  const ab = new AbortController(), lines = []; setTimeout(() => ab.abort(), 5000);
  x = await cmd('1..100 | % { "line $_"; Start-Sleep 1 }', { yes: true, signal: ab.signal, on: p => lines.push(p.line) }); assert(/stopped/.test(x.r.text) && lines.some(l => /^line \d/.test(l)), 'comes as it goes: ' + lines);
  // 2.206: a box that waits is named on the running step; stopping closes it
  const ab2 = new AbortController(), said = []; t = Date.now(); setTimeout(() => ab2.abort(), 90000).unref();
  x = await cmd("Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.MessageBox]::Show('Go on?', 'Oak box 206')", { yes: true, signal: ab2.signal, on: p => { said.push(p.line); if (/Oak box 206/.test(p.line)) ab2.abort(); } });
  assert(said.some(l => /Waiting for you in the window .Oak box 206/.test(l)), 'the box is named: ' + said); assert(/stopped/.test(x.r.text) && Date.now() - t < 85000, x.r.text);
  console.log(`ok: a box that waits is named after ${Math.round((Date.now() - t) / 1000)} s`);
  console.log('ok: the time limit and stop');
  // Files: CRLF stays, an older encoding is not damaged, copies.
  const f = path.join(T, 'a.ini'); fs.writeFileSync(f, 'a=1\r\nb=2\r\n');
  x = await run('edit_file', { path: 'a.ini', old_text: 'a=1\nb=2', new_text: 'a=1\nb=3' }, { yes: true }); assert(x.r.ok && fs.readFileSync(f, 'utf8') === 'a=1\r\nb=3\r\n', x.r.text);
  const copy = /Copy of the earlier file: ([^\]]+)\]/.exec(x.r.text)[1]; assert.strictEqual(fs.readFileSync(copy, 'utf8'), 'a=1\r\nb=2\r\n');
  fs.writeFileSync(path.join(T, 'old.txt'), Buffer.from([0x72, 0xe4, 0x6b, 0x0d, 0x0a])); x = await run('edit_file', { path: 'old.txt', old_text: 'k', new_text: 'g' }, { yes: true }); assert(/another encoding/.test(x.r.summary), x.r.text);
  fs.writeFileSync(path.join(T, 'u16.txt'), Buffer.from('\ufeffhej å', 'utf16le')); x = await run('read_file', { path: 'u16.txt' }); assert.strictEqual(x.r.text, 'hej å');
  x = await cmd(`New-Item '${KEY}' -Force | Out-Null; Set-ItemProperty '${KEY}' a 1`, { yes: true }); assert(x.r.ok, x.r.text);
  x = await cmd(`Set-ItemProperty '${KEY}' a 2`, { yes: true }); const reg = /Copies made before this step: ([^\]]+\.reg)/.exec(x.r.text); assert(x.r.ok && reg && /"a"=/.test(fs.readFileSync(reg[1], 'utf16le')), x.r.text);
  x = await cmd("Remove-Item 'HKCU:\\Software\\OakbloomTest176' -Recurse", { yes: true }); assert(x.r.ok, x.r.text);
  x = await cmd('Remove-Item $HOME -Recurse'); assert(x.q.refuse && !x.r.ok);
  console.log('ok: files, their copies, the registry');
  if (process.env.OAK_ADMIN_TEST) {
    const A = { yes: true, args: { admin: true } };
    x = await cmd("([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators'); 'å' ; [Console]::Error.WriteLine('err'); cmd /c exit 5", A);
    assert(/administrator rights/.test(x.q.title) && /True/.test(x.r.output) && /å/.test(x.r.output) && /err/.test(x.r.output) && x.r.summary === 'exit code 5', x.r.text);
    t = Date.now(); x = await cmd("ping -n 47 127.0.0.1", { ...A, args: { admin: true, timeout_seconds: 6 } }); assert(/time limit/.test(x.r.text) && /127\.0\.0\.1/.test(x.r.output), x.r.text);
    await new Promise(r => setTimeout(r, 1500)); assert(!/ping\.exe/i.test(execFileSync('tasklist', { encoding: 'utf8' })), 'the administrator\'s part is stopped too');
    x = await cmd("1..3000 | % { \"line $_ \" + ('x' * 60) }", A); assert(x.r.ok && /line 3000 x/.test(x.r.output), x.r.text.slice(-300));
    const P = 'C:\\Program Files\\OakbloomTest176\\a b.txt', win = require('../app/core/lib/computerwin'); fs.writeFileSync(path.join(T, 'n.txt'), 'nytt å');
    x = await cmd(win.copyOver(path.join(T, 'n.txt'), P), A); assert(x.r.ok && fs.readFileSync(P, 'utf8') === 'nytt å', x.r.text);
    x = await cmd("Remove-Item 'C:\\Program Files\\OakbloomTest176' -Recurse", A); assert(x.r.ok && !fs.existsSync(P), x.r.text);
    console.log('ok: with administrator rights');
  }
  const left = execFileSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*NamedPipe*' -and $_.ProcessId -ne $PID }).Count"], { encoding: 'utf8' }).trim(); assert.strictEqual(left, '0', 'no helper is left');
  const log = fs.readFileSync(C.LOG, 'utf8'); assert(/exit code 7/.test(log) && /copy made first/.test(log));
  console.log('T176 COMPUTER WINDOWS TEST PASSED');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { process.chdir(os.tmpdir()); fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
