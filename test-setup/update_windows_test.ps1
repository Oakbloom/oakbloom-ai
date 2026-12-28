# 2.203: the updater, as the Core starts it (through WMI), on a throwaway Windows with a made-up Oakbloom: the new version must
# be started by the desktop (Explorer), not by a descendant of WMI, and a version that does not start must go back.
# ONLY on a computer without Oakbloom: it uses the real folder %LOCALAPPDATA%\Oakbloom2.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot; $root = Join-Path $env:LOCALAPPDATA 'Oakbloom2'
if (Test-Path $root) { throw "There is an Oakbloom here: $root" }
$upd = Join-Path $root 'update'; $staged = Join-Path $upd 'staged'
# Stands in for start.ps1: writes which version it is, who started it and how Windows runs it.
$stub = @'
param([switch]$Quiet, [switch]$NoFailBox)
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Oak -Name P -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct T { public uint V, C, S; } [DllImport("kernel32.dll")] public static extern bool GetProcessInformation(IntPtr h, int c, ref T t, int n); [DllImport("kernel32.dll")] public static extern bool IsProcessInJob(IntPtr p, IntPtr j, out bool r); [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();'
$t = New-Object Oak.P+T; $t.V = 1; $j = $false
[void][Oak.P]::GetProcessInformation([Oak.P]::GetCurrentProcess(), 4, [ref]$t, 12); [void][Oak.P]::IsProcessInJob([Oak.P]::GetCurrentProcess(), [IntPtr]::Zero, [ref]$j)
$chain = @(); $id = $PID
for ($i = 0; $i -lt 8 -and $id; $i++) { $p = Get-CimInstance Win32_Process -Filter "ProcessId = $id"; if (-not $p) { break }; $chain += $p.Name; $id = $p.ParentProcessId }
$v = Get-Content (Join-Path $PSScriptRoot 'core.js') -Raw
Add-Content (Join-Path $env:LOCALAPPDATA 'Oakbloom2\started.txt') ("{0} box={1} job={2} throttled={3}/{4} priority={5} by {6}" -f $v.Trim(), (-not $NoFailBox), $j, $t.C, $t.S, (Get-Process -Id $PID).PriorityClass, ($chain -join ' < '))
if ($v -match 'broken') { exit 2 }
exit 0
'@
function Fill($dir, $v) { New-Item -ItemType Directory -Force $dir | Out-Null; Set-Content (Join-Path $dir 'core.js') $v; Set-Content (Join-Path $dir 'start.ps1') $stub }
function Update($v) {
    Fill $staged $v; Copy-Item (Join-Path $repo 'app\core\update.ps1') $upd -Force; Remove-Item (Join-Path $upd 'result.json'), (Join-Path $root 'started.txt') -Force -ErrorAction SilentlyContinue
    $env:OAK_LINE = "$env:SystemRoot\System32\conhost.exe --headless $env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$upd\update.ps1`" -Version 9.9.9 -From 1.0.0 -CorePid 0 -Root `"$root`""
    $env:OAK_DIR = $upd
    node -e "require(process.argv[1]).launchViaWmi(process.env.OAK_LINE, process.env.OAK_DIR).then(r => console.log(JSON.stringify(r)))" (Join-Path $repo 'app\core\lib\update.js') | Out-Host
    for ($i = 0; $i -lt 240 -and -not (Test-Path (Join-Path $upd 'result.json')); $i++) { Start-Sleep -Milliseconds 500 }
    Start-Sleep 3
    Get-Content (Join-Path $upd 'progress.txt'), (Join-Path $root 'started.txt') -ErrorAction SilentlyContinue | Out-Host; Remove-Item (Join-Path $upd 'progress.txt') -Force -ErrorAction SilentlyContinue
    return Get-Content (Join-Path $upd 'result.json') -Raw | ConvertFrom-Json
}
"Explorer here: $(@(Get-Process explorer -ErrorAction SilentlyContinue).Count)"
Fill (Join-Path $root 'app') 'old'
$r = Update 'new'; $s = @(Get-Content (Join-Path $root 'started.txt'))
if (-not $r.ok -or $s.Count -ne 1 -or $s[0] -notmatch '^new box=False') { throw 'The update did not start the new version once.' }
if ($s[0] -notmatch 'explorer\.exe' -or $s[0] -match 'WmiPrvSE') { throw 'Not started by the desktop.' }
if (Test-Path (Join-Path $upd 'start.ticket')) { throw 'A ticket was left.' }
$r = Update 'broken'; $s = @(Get-Content (Join-Path $root 'started.txt'))
if ($r.ok -or $s.Count -ne 2 -or $s[0] -notmatch '^broken box=False' -or $s[1] -notmatch '^new box=True') { throw 'A version that does not start did not go back.' }
# Without a desktop it is started as before.
$ex = @(Get-Process explorer -ErrorAction SilentlyContinue); New-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' AutoRestartShell -Value 0 -PropertyType DWord -Force | Out-Null
$ex | Stop-Process -Force; Start-Sleep 2
$r = Update 'again'; $s = @(Get-Content (Join-Path $root 'started.txt'))
if (-not $r.ok -or $s.Count -ne 1 -or $s[0] -notmatch '^again') { throw 'Without a desktop the update did not start Oakbloom once.' }
Remove-Item $root -Recurse -Force
'UPDATE ON WINDOWS PASSED'
