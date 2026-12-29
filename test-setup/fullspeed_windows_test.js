// 2.203: fullspeed.ps1 on Windows: this process, what it started before and after, and what those started are told to run at full
// speed; a program that is not ours is left alone; and the helper ends with the Core. (A test machine has no slow cores: what is
// checked is what Windows has written down for each process.)   node fullspeed_windows_test.js [show PID]
const assert = require('node:assert'), { spawn, execFileSync } = require('node:child_process'), path = require('node:path');
const states = ids => Object.fromEntries(execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -Namespace Oak -Name P -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct T { public uint V, C, S; } [DllImport("kernel32.dll")] public static extern bool GetProcessInformation(IntPtr h, int c, ref T t, int n);'
foreach ($i in ${ids.join(',')}) { $t = New-Object Oak.P+T; $t.V = 1; $p = Get-Process -Id $i -ErrorAction SilentlyContinue; $ok = $p -and [Oak.P]::GetProcessInformation($p.Handle, 4, [ref]$t, 12); "$i $ok $($t.C)/$($t.S)" }`], { encoding: 'utf8' }).trim().split(/\r?\n/).map(l => [l.split(' ')[0], l.split(' ').slice(1).join(' ')]));
if (process.argv[2] === 'show') { console.log('full speed asked for (1/0 = yes):', states([process.argv[3]])); process.exit(0); }
if (process.argv[2] === 'refused') {                                     // strict rules (Constrained Language): one line in the log, and no more tries
  const platform = require('../app/core/lib/platform'), said = [], log = console.log; console.log = l => said.push(l);
  platform.fullSpeed(); let n = 0; const wait = setInterval(() => {
    if (!said.length && ++n < 120) return;
    clearInterval(wait); for (let i = 0; i < 3; i++) platform.fullSpeed(); console.log = log; console.log(said);
    setTimeout(() => { assert.strictEqual(said.length, 1); assert.ok(/fullspeed\.ps1 ended/.test(said[0])); console.log('REFUSED HELPER PASSED'); process.exit(0); }, 5000);
  }, 500);
} else if (process.argv[2] === 'core') {                                        // stands in for the Core
  const platform = require('../app/core/lib/platform'), kid = () => spawn(process.execPath, ['-e', 'const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"]); process.stdout.write(c.pid + "\\n"); setInterval(() => {}, 1e3)'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const ids = [process.pid], one = () => new Promise(ok => { const c = kid(); ids.push(c.pid); c.stdout.once('data', d => { ids.push(Number(String(d))); ok(); }); });
  (async () => { await one(); platform.fullSpeed(); await new Promise(r => setTimeout(r, 8000)); await one(); platform.fullSpeed(); await new Promise(r => setTimeout(r, 4000)); console.log(JSON.stringify(ids)); setInterval(() => {}, 1e3); })();
} else {
  const helpers = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process -Filter \"Name = 'powershell.exe'\" | Where-Object { $_.CommandLine -like '*fullspeed.ps1*' -and $_.ProcessId -ne $PID }).Count"], { encoding: 'utf8' }).trim();
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)'], { stdio: 'ignore' }), core = spawn(process.execPath, [__filename, 'core'], { stdio: ['ignore', 'pipe', 'inherit'] });
  core.stdout.once('data', async d => {
    try {
      const ids = JSON.parse(d), s = states([...ids, other.pid]); console.log(s, 'helpers:', helpers());
      assert.strictEqual(ids.length, 5); for (const i of ids) assert.strictEqual(s[i], 'True 1/0', `process ${i}`); assert.notStrictEqual(s[other.pid], 'True 1/0', 'not ours');
      assert.strictEqual(helpers(), '1'); core.kill(); await new Promise(r => setTimeout(r, 4000)); assert.strictEqual(helpers(), '0', 'it ends with the Core');
      for (const i of ids) try { process.kill(i); } catch { /* gone */ }
      console.log('FULL SPEED ON WINDOWS PASSED'); other.kill(); process.exit(0);
    } catch (e) { console.error(e); process.exit(1); }
  });
  setTimeout(() => { console.error('no answer from the stand-in'); process.exit(1); }, 90000).unref();
}
