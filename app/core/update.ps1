# Oakbloom AI - updater (2.24). Started by the Core from Setup ("Update and restart"), from a copy in
# %LOCALAPPDATA%\Oakbloom2\update. It stops the running Core, keeps the current app folder as app.previous,
# puts the checked files from update\staged in its place and starts Oakbloom again. If the new version does
# not start, it puts the previous version back and starts that. The outcome goes to update\result.json,
# which the next Core shows once. Nothing outside %LOCALAPPDATA%\Oakbloom2 is changed.

param([string]$Version, [string]$From, [int]$CorePid = 0, [string]$Root = (Join-Path $env:LOCALAPPDATA 'Oakbloom2'), [string]$StartOnly = '')

$ErrorActionPreference = 'Stop'
$UpdDir  = Join-Path $Root 'update'
$AppDir  = Join-Path $Root 'app'
$Prev    = Join-Path $Root 'app.previous'
$Staged  = Join-Path $UpdDir 'staged'
$LogFile = Join-Path $UpdDir 'progress.txt'
$Result  = Join-Path $UpdDir 'result.json'
$PS      = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

function Say([string]$t) { Add-Content -Path $LogFile -Value ("{0} {1}" -f (Get-Date -Format 'HH:mm:ss'), $t) }
function Write-Result([bool]$ok, [string]$msg) {
    $o = [ordered]@{ ok = $ok; version = $Version; from = $From; message = $msg; at = (Get-Date).ToString('o') }
    # Without a byte order mark, so the Core reads it as plain JSON.
    [IO.File]::WriteAllText($Result, ($o | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
}
# 2.203: this updater is started by Windows' management service (WMI), and what descends from it can be kept on the
# processor's slow cores: Oakbloom ran 4 to 6 times slower until its next start. So the desktop (Explorer) is asked to
# start Oakbloom, as a click on its icon does. $StartOnly is that start: it takes the ticket, runs start.ps1 and leaves
# its exit code. A ticket nobody took is taken back, and Oakbloom is started from here as before.
$Ticket   = Join-Path $UpdDir 'start.ticket'
$CodeFile = Join-Path $UpdDir 'start.code'
if ($StartOnly) {
    try { Remove-Item $Ticket -ErrorAction Stop } catch { exit 4 }
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', "`"$(Join-Path $AppDir 'start.ps1')`"", '-Quiet')
    if ($StartOnly -eq 'new') { $a += '-NoFailBox' }
    $p = Start-Process -FilePath $PS -ArgumentList $a -WorkingDirectory $AppDir -WindowStyle Hidden -PassThru
    $null = $p.Handle                      # without it Windows PowerShell forgets the exit code
    $p.WaitForExit()
    [IO.File]::WriteAllText($CodeFile, "$($p.ExitCode)")
    exit 0
}
function Start-ByDesktop([string]$How) {
    # Only the user's real Oakbloom: the desktop does not have this process's environment.
    if ($Root -ne (Join-Path $env:LOCALAPPDATA 'Oakbloom2')) { return $null }
    try {
        Remove-Item $CodeFile -Force -ErrorAction SilentlyContinue
        [IO.File]::WriteAllText($Ticket, $How)
        $desktop = (New-Object -ComObject Shell.Application).Windows().Item([uint32]8)      # 8: the desktop itself
        if (-not $desktop) { throw 'no desktop' }
        $line = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Root `"$Root`" -StartOnly $How"
        $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
        if (Test-Path $conhost) { $desktop.Document.Application.ShellExecute($conhost, "--headless `"$PS`" $line", $UpdDir, 'open', 0) }
        else { $desktop.Document.Application.ShellExecute($PS, $line, $UpdDir, 'open', 0) }
        for ($i = 0; $i -lt 60 -and (Test-Path $Ticket); $i++) { Start-Sleep -Milliseconds 250 }
    } catch { Say "The desktop did not start Oakbloom ($($_.Exception.Message))" }
    if (Test-Path $Ticket) { try { Remove-Item $Ticket -ErrorAction Stop; return $null } catch { } }   # taken at the last moment: it is starting
    for ($i = 0; $i -lt 720; $i++) {
        $c = if (Test-Path $CodeFile) { Get-Content $CodeFile -Raw -ErrorAction SilentlyContinue } else { '' }
        if ("$c".Trim() -match '^-?\d+$') { return [int]"$c".Trim() }
        Start-Sleep -Milliseconds 250
    }
    return 3
}
# Runs start.ps1 from the app folder and waits for it (not for the Core it starts). 0 = Oakbloom is running.
function Start-Oakbloom([switch]$New) {
    $code = Start-ByDesktop $(if ($New) { 'new' } else { 'old' })
    if ($null -ne $code) { return $code }
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', "`"$(Join-Path $AppDir 'start.ps1')`"", '-Quiet')
    if ($New) { $a += '-NoFailBox' }      # the new start.ps1 reports a failure by its exit code instead of a message box
    $p = Start-Process -FilePath $PS -ArgumentList $a -WorkingDirectory $AppDir -WindowStyle Hidden -PassThru
    if (-not $p.WaitForExit(180000)) { return 3 }
    return $p.ExitCode
}
# Stops the Core and what it started (engine, listener, voice). NOT with "taskkill /T" on the Core: this updater
# is itself started by the Core, so a tree kill ends the updater (and the taskkill) before the Core (2.27.2 fix:
# on a test PC the update stopped right after "Stopping Oakbloom" and the old version kept running).
function Stop-Core {
    foreach ($id in @($CorePid, (Get-Content (Join-Path $Root 'core.pid') -ErrorAction SilentlyContinue)) | Select-Object -Unique) {
        if (-not $id) { continue }
        $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
        if ($p -and $p.ProcessName -eq 'node') {
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
            try { $p.WaitForExit(15000) | Out-Null } catch {}
        }
    }
    foreach ($name in 'engine.pid', 'listener.pid', 'voice.pid') {
        $eid = Get-Content (Join-Path $Root $name) -ErrorAction SilentlyContinue
        if (-not $eid) { continue }
        $e = Get-Process -Id ([int]$eid) -ErrorAction SilentlyContinue
        if ($e -and $e.ProcessName -eq 'llama') { & taskkill.exe /PID $e.Id /T /F | Out-Null }
    }
    Start-Sleep -Seconds 1
    $left = Get-Process -Id $CorePid -ErrorAction SilentlyContinue
    if ($left -and $left.ProcessName -eq 'node') { throw 'Oakbloom did not stop, so nothing was changed.' }
}
# Oakbloom's own window (2.109) is a PowerShell process running app\window.ps1. It is asked to close (so it saves its
# place), and ended if it does not: while it runs, the app folder cannot be renamed or removed.
function Close-OwnWindows {
    try {
        $mine = @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction Stop | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf((Join-Path $AppDir 'window.ps1'), [StringComparison]::OrdinalIgnoreCase) -ge 0 })
        foreach ($m in $mine) { $p = Get-Process -Id $m.ProcessId -ErrorAction SilentlyContinue; if ($p) { try { [void]$p.CloseMainWindow() } catch { } } }
        foreach ($m in $mine) {
            $p = Get-Process -Id $m.ProcessId -ErrorAction SilentlyContinue
            if ($p -and -not $p.WaitForExit(4000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; try { [void]$p.WaitForExit(3000) } catch { } }
        }
        return $mine.Count
    } catch { return 0 }
}
function Move-Folder([string]$from, [string]$toName) {
    for ($i = 0; $i -lt 8; $i++) {
        try { Rename-Item -Path $from -NewName $toName -ErrorAction Stop; return $true } catch { Start-Sleep -Milliseconds 750 }
    }
    return $false
}

# A full log of this run, for when something goes wrong (update\update.log).
try { Start-Transcript -Path (Join-Path $UpdDir 'update.log') -Force | Out-Null } catch {}

try {
    Say "Updating Oakbloom $From to $Version"
    if (-not (Test-Path (Join-Path $Staged 'core.js'))) { throw 'The checked update files are missing. Pick the zip file again.' }

    Say 'Stopping Oakbloom'
    Stop-Core
    $closed = Close-OwnWindows
    if ($closed) { Say "Closed Oakbloom's window ($closed); it opens again after the update" }

    Say 'Keeping the current version as app.previous'
    if (Test-Path $Prev) { Remove-Item $Prev -Recurse -Force }
    if (-not (Move-Folder $AppDir 'app.previous')) {
        Say 'The app folder is in use; starting the current version again'
        Write-Result $false "The app folder was in use (is a file from it open?), so nothing was changed. Close other programs and try again."
        Start-Oakbloom | Out-Null
        exit 1
    }

    Say 'Putting the new files in place'
    New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
    Copy-Item (Join-Path $Staged '*') $AppDir -Recurse -Force
    Get-ChildItem $AppDir -Recurse -File | Unblock-File

    Say "Starting Oakbloom $Version"
    $code = Start-Oakbloom -New
    if ($code -eq 0) {
        Remove-Item $Staged -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item (Join-Path $UpdDir 'staged.json') -Force -ErrorAction SilentlyContinue
        Write-Result $true "Updated to Oakbloom $Version."
        Say 'Done'
        exit 0
    }

    # The new version did not start: back to the previous one.
    # The line with the error itself ("Error: ..."), not the last lines of its stack trace.
    $errLog = @(Get-Content (Join-Path $Root 'logs\core.err.log') -ErrorAction SilentlyContinue | Where-Object { $_.Trim() })
    $why = @($errLog | Where-Object { $_ -match '^\s*\w*(Error|Exception)\b.*:' } | Select-Object -First 1) + @($errLog | Select-Object -First 1) | Select-Object -First 1
    Say "Oakbloom $Version did not start (code $code); going back to $From"
    Stop-Core
    Remove-Item $AppDir -Recurse -Force -ErrorAction SilentlyContinue
    if (-not (Move-Folder $Prev 'app')) { throw "Could not put Oakbloom $From back. Its files are in $Prev." }
    # The version that does not start is not offered again, and the result is there before the old version reads it.
    Remove-Item $Staged -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $UpdDir 'staged.json') -Force -ErrorAction SilentlyContinue
    Write-Result $false ("Oakbloom $Version did not start, so Oakbloom went back to $From." + $(if ($why) { " Reason: $($why.Substring(0, [Math]::Min(300, $why.Length)))" } else { '' }))
    Start-Oakbloom | Out-Null
    Say "Went back to Oakbloom $From"
    exit 1
}
catch {
    $msg = $_.Exception.Message
    Say "Failed: $msg"
    # If the app folder is gone but the previous one is there, put it back so Oakbloom still starts.
    if (-not (Test-Path (Join-Path $AppDir 'core.js')) -and (Test-Path (Join-Path $Prev 'core.js'))) {
        Remove-Item $AppDir -Recurse -Force -ErrorAction SilentlyContinue
        Move-Folder $Prev 'app' | Out-Null
    }
    Write-Result $false "The update failed: $msg"
    if (Test-Path (Join-Path $AppDir 'start.ps1')) { Start-Oakbloom | Out-Null }
    exit 1
}
