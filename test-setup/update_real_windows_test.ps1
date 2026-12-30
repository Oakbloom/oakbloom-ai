# 2.203: a released Oakbloom updated from inside the app to this version, in the standard folder, as a user's is: it opens again by
# itself, once, no console window shows on the way, and the new Core is asked to run at full processor speed (fullspeed.ps1).
# It really installs Oakbloom for the current user: only for a throwaway Windows (GitHub Actions).
param([string]$From = '2.201.0')
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
if (-not $env:GITHUB_ACTIONS) { throw 'This installs Oakbloom for real; it only runs in GitHub Actions.' }
$repo = Split-Path $PSScriptRoot; $root = Join-Path $env:LOCALAPPDATA 'Oakbloom2'; $tmp = Join-Path $env:RUNNER_TEMP 'oak-update'; $url = 'http://127.0.0.1:3090'
if (Test-Path $root) { throw "There is an Oakbloom here: $root" }
New-Item -ItemType Directory -Force $tmp | Out-Null
$to = [regex]::Match((Get-Content (Join-Path $repo 'app\core\core.js') -Raw), "const VERSION = '([^']+)'").Groups[1].Value
Push-Location $repo; git archive --format=zip "--prefix=oakbloom-$to/" -o "$tmp\new.zip" HEAD:app; Pop-Location
Invoke-WebRequest -UseBasicParsing "https://github.com/oakbloom/oakbloom-ai/releases/download/v$From/oakbloom-$From.zip" -OutFile "$tmp\old.zip"
Expand-Archive "$tmp\old.zip" "$tmp\old"
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$tmp\old\oakbloom-$From\start.ps1" -Quiet -NoFailBox
if ($LASTEXITCODE -ne 0) { throw "Oakbloom $From did not start (code $LASTEXITCODE)." }
function Core { Get-Process -Id ([int](Get-Content (Join-Path $root 'core.pid'))) -ErrorAction SilentlyContinue }
function Ask($method, $path, $file) {
    $h = @{ 'X-Oak-Key' = (Get-Content (Join-Path $root 'core.key') -Raw).Trim() }
    if ($file) { return Invoke-RestMethod "$url$path" -Method $method -Headers $h -ContentType 'application/json' -Body (@{ name = "oakbloom-$to.zip"; data = [Convert]::ToBase64String([IO.File]::ReadAllBytes($file)) } | ConvertTo-Json -Compress) }
    return Invoke-RestMethod "$url$path" -Method $method -Headers $h
}
$old = Core; "Oakbloom $((Ask GET '/api/update').version) runs as process $($old.Id)"

# Every window that shows while the update runs, looked for about 30 times a second by a program of its own.
Set-Content "$tmp\watch.ps1" @'
param($Out, $Stop)
Add-Type -TypeDefinition 'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices; public static class W { delegate bool P(IntPtr h, IntPtr l); [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n); public static List<string> Now() { var r = new List<string>(); EnumWindows((h, l) => { if (IsWindowVisible(h)) { var c = new StringBuilder(200); var t = new StringBuilder(200); GetClassName(h, c, 200); GetWindowText(h, t, 200); r.Add(h + "|" + c + "|" + t); } return true; }, IntPtr.Zero); return r; } }'
$seen = @{}; foreach ($w in [W]::Now()) { $seen[$w] = 1 }
Set-Content $Out 'watching'
while (-not (Test-Path $Stop)) { foreach ($w in [W]::Now()) { if (-not $seen[$w]) { $seen[$w] = 1; Add-Content $Out ("{0:HH:mm:ss.fff} {1}" -f (Get-Date), $w) } }; Start-Sleep -Milliseconds 30 }
'@
$watch = Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$tmp\watch.ps1`" -Out `"$tmp\windows.txt`" -Stop `"$tmp\stop`""
for ($i = 0; $i -lt 60 -and -not (Test-Path "$tmp\windows.txt"); $i++) { Start-Sleep -Milliseconds 500 }

$s = Ask POST '/api/update/stage' "$tmp\new.zip"; "ready: $($s.version)"
[void](Ask POST '/api/update/apply'); $t0 = Get-Date
$cores = @{}
while (((Get-Date) - $t0).TotalSeconds -lt 150) {
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$root*" -and $_.Id -ne $old.Id } | ForEach-Object {
        if (-not $cores[$_.Id]) { $c = Get-CimInstance Win32_Process -Filter "ProcessId = $($_.Id)"; $cores[$_.Id] = "{0:HH:mm:ss.fff} node {1}, started {2:HH:mm:ss.fff} by {3}: {4}" -f (Get-Date), $_.Id, $_.StartTime, $c.ParentProcessId, $c.CommandLine }
    }
    if ((Test-Path (Join-Path $root 'update\result.json')) -or ((Get-Content (Join-Path $root 'update\progress.txt') -ErrorAction SilentlyContinue) -match ' Done$')) { break }
    Start-Sleep -Milliseconds 200
}
Start-Sleep 5; Set-Content "$tmp\stop" ''; Start-Sleep 1
Get-Content (Join-Path $root 'update\progress.txt'); "in $([int]((Get-Date) - $t0).TotalSeconds) s"
'windows that showed:'; $wins = @(Get-Content "$tmp\windows.txt" | Select-Object -Skip 1); $wins
$new = Core; if (-not $new -or $new.Id -eq $old.Id) { throw 'No new Core.' }
$v = (Ask GET '/api/update').version; if ($v -ne $to) { throw "Oakbloom $v answers, not $to." }
# Not the check that the built-in Python runs: a Node process of a second or so, right after a start. One without a command line had ended: it is shown.
$ran = @($cores.Values | Where-Object { $_ -notmatch 'light-runner\.mjs' }); if ($cores.Count -gt $ran.Count) { 'also seen:'; $cores.Values | Where-Object { $_ -match 'light-runner\.mjs' } }
$chain = @(); $id = $new.Id
for ($i = 0; $i -lt 10 -and $id; $i++) { $p = Get-CimInstance Win32_Process -Filter "ProcessId = $id"; if (-not $p) { $chain += "(ended: $id)"; break }; $chain += $p.Name; $id = $p.ParentProcessId }
"the Core: $($chain -join ' < ')"
"Oakbloom's window processes: $(@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ($_.CommandLine -like '*window.ps1*' -or $_.CommandLine -like "*--app=$url*") -and $_.CommandLine -notlike '*--type=*' }).Count); Cores started: $($ran.Count)"
if ($ran.Count -gt 1) {     # what they were, and what Oakbloom itself says about it
    $cores.Values
    foreach ($f in 'update\update.log', 'logs\core.log', 'logs\core.err.log', 'logs\core.prev.log', 'logs\window.log') { "--- $f"; Get-Content (Join-Path $root $f) -Tail 40 -ErrorAction SilentlyContinue }
}
if ($ran.Count -gt 1) { throw 'The Core was started more than once.' }
if (@($wins | Where-Object { $_ -match '\|(ConsoleWindowClass|CASCADIA_HOSTING_WINDOW_CLASS|PseudoConsoleWindow)\|' }).Count) { throw 'A console window showed.' }
[void](Ask GET '/api/chats')
& node (Join-Path $PSScriptRoot 'fullspeed_windows_test.js') show $new.Id
& (Join-Path $root 'app\stop.ps1') | Out-Null
'REAL UPDATE ON WINDOWS PASSED'
