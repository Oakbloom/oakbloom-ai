# Oakbloom AI - launcher.
# First run (from the downloaded folder): downloads the official, signed Node.js once, installs Oakbloom
# into %LOCALAPPDATA%\Oakbloom2 and adds "Oakbloom AI" shortcuts to the desktop and Start menu.
# Every run: starts Oakbloom Core (127.0.0.1 only, per-launch key) if needed and opens the chat window.
# No admin rights; nothing outside %LOCALAPPDATA%\Oakbloom2, the shortcuts and the entry in Settings > Apps is changed.

param([int]$Port = 3090, [switch]$Quiet, [switch]$NoFailBox, [switch]$NoWindow)   # NoFailBox: the updater (2.24) reads the exit code instead; NoWindow (2.30.1): the setup program opens the window from its last page

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root    = Join-Path $env:LOCALAPPDATA 'Oakbloom2'
$NodeDir = Join-Path $Root 'node'
$AppDir  = Join-Path $Root 'app'
$DataDir = Join-Path $Root 'data'
$LogDir  = Join-Path $Root 'logs'
$PidFile = Join-Path $Root 'core.pid'
$KeyFile = Join-Path $Root 'core.key'
$Url     = "http://127.0.0.1:$Port/"

function Step([string]$t) { if (-not $Quiet) { Write-Host ''; Write-Host "==> $t" -ForegroundColor Green } }
function Info([string]$t) { if (-not $Quiet) { Write-Host "    $t" } }
function Fail([string]$t) {
    if ($NoFailBox) { Write-Error $t -ErrorAction Continue; exit 2 }
    if ($Quiet) {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show("$t`n`nLogs: $LogDir", 'Oakbloom AI', 'OK', 'Error') | Out-Null
    } else {
        Write-Host ''; Write-Host "    x $t" -ForegroundColor Red
        Read-Host '    Press Enter to close' | Out-Null
    }
    exit 1
}
function CoreAnswers {
    try { return (Invoke-WebRequest -UseBasicParsing $Url -TimeoutSec 2).StatusCode -eq 200 } catch { return $false }
}
# 2.109: on Windows 11 Oakbloom has its own window (window.ps1): Windows' Mica or Acrylic behind the page and a title
# bar of its own. It is built from WPF and Microsoft's signed WebView2 files (three small files, fetched once from
# NuGet and checked), so nothing unsigned runs. Whenever any part of that is missing or fails, the browser's app
# window opens as before. An empty file named "edge-window" in Oakbloom's data folder also keeps the browser window.
$WebViewVersion = '1.0.4402.50'
$WebViewSha     = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
$WebViewDir     = Join-Path $Root "webview2\$WebViewVersion"
$WebViewFiles   = @{ 'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'; 'lib/net462/Microsoft.Web.WebView2.Wpf.dll' = 'Microsoft.Web.WebView2.Wpf.dll'; 'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll' }
function Test-WebViewFiles {
    foreach ($f in $WebViewFiles.Values) {
        $file = Join-Path $WebViewDir $f
        if (-not (Test-Path $file)) { return $false }
        $sig = Get-AuthenticodeSignature $file
        if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { return $false }
    }
    return $true
}
function Get-WebViewFiles {
    if (Test-WebViewFiles) { return $true }
    try {
        $tmp = Join-Path $env:TEMP "oakbloom-webview2-$PID.zip"
        Invoke-WebRequest -UseBasicParsing "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WebViewVersion/microsoft.web.webview2.$WebViewVersion.nupkg" -OutFile $tmp -TimeoutSec 60
        if ((Get-FileHash $tmp -Algorithm SHA256).Hash.ToLower() -ne $WebViewSha) { Remove-Item $tmp -Force; return $false }
        New-Item -ItemType Directory -Force -Path $WebViewDir | Out-Null
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead($tmp)
        try { foreach ($e in $zip.Entries) { if ($WebViewFiles.ContainsKey($e.FullName)) { [IO.Compression.ZipFileExtensions]::ExtractToFile($e, (Join-Path $WebViewDir $WebViewFiles[$e.FullName]), $true) } } }
        finally { $zip.Dispose() }
        Remove-Item $tmp -Force -ErrorAction SilentlyContinue
        return (Test-WebViewFiles)
    } catch { return $false }
}
# The WebView2 runtime is part of Windows 11; this only makes sure it has not been removed.
function Test-WebViewRuntime {
    foreach ($k in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}')) {
        $v = (Get-ItemProperty $k -ErrorAction SilentlyContinue).pv
        if ($v -and $v -ne '0.0.0.0') { return $true }
    }
    return $false
}
function OpenOwnWindow([string]$key) {
    try {
        $winScript = Join-Path $AppDir 'window.ps1'
        if ([Environment]::OSVersion.Version.Build -lt 22621) { return $false }          # Windows' backdrops need Windows 11 22H2
        if ((Test-Path (Join-Path $DataDir 'edge-window')) -or -not (Test-Path $winScript)) { return $false }
        if (-not (Test-WebViewRuntime) -or -not (Get-WebViewFiles)) { return $false }
        $backdrop = 'mica'
        try { $b = (Get-Content (Join-Path $DataDir 'settings.json') -Raw | ConvertFrom-Json).windowBackdrop; if ($b -in 'mica', 'acrylic', 'solid') { $backdrop = $b } } catch { }
        $ready = Join-Path $Root 'window.ready'; Remove-Item $ready -Force -ErrorAction SilentlyContinue
        $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $p = Start-Process $psExe -WindowStyle Hidden -PassThru -WorkingDirectory $Root -ArgumentList "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$winScript`" -Url `"$Url#k=$key`" -Lib `"$WebViewDir`" -Root `"$Root`" -Backdrop $backdrop -Ready `"$ready`""
        for ($i = 0; $i -lt 60 -and -not (Test-Path $ready) -and -not $p.HasExited; $i++) { Start-Sleep -Milliseconds 250 }   # until the page has loaded, at most 15 seconds
        return ((Test-Path $ready) -or -not $p.HasExited)                                # its taskbar icon and name it sets itself
    } catch { return $false }
}
function OpenWindow([string]$key) {
    if (OpenOwnWindow $key) { return }
    # An app window (no tabs, no address bar) needs a Chromium browser: Edge first, then Chrome or Brave
    # (Edge can be uninstalled in the EU). Only if none is found, the default browser opens a normal tab.
    $edge = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe", "${env:ProgramFiles(x86)}\BraveSoftware\Brave-Browser\Application\brave.exe", "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\Application\brave.exe"
    ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
    if ($edge) {
        $native = try { . (Join-Path $AppDir 'taskbar.ps1'); New-WindowCalls } catch { $null }   # only for the taskbar icon; never a reason to fail
        $open = if ($native) { @(Get-OakbloomWindow $native) } else { @() }
        Start-Process $edge -ArgumentList "--app=$Url#k=$key" -WindowStyle Normal
        if ($native) { try { Set-BrowserWindowIdentity $native $open } catch { } }
    }
    else { Start-Process "$Url#k=$key" }
}
# The open Oakbloom windows of the browser (without tabs, titled exactly "Oakbloom AI").
function Get-OakbloomWindow($calls) {
    $h = [IntPtr]::Zero
    for ($n = 0; $n -lt 20; $n++) {
        $h = $calls::FindWindowExW([IntPtr]::Zero, $h, 'Chrome_WidgetWin_1', 'Oakbloom AI')
        if ($h -eq [IntPtr]::Zero) { break }
        $h
    }
}
# The browser gives its app window only a 16-pixel icon, which the taskbar enlarges (blurry), so it gets Oakbloom's
# taskbar identity (taskbar.ps1). It has its title when the page has loaded: wait for that, at most 10 seconds.
function Set-BrowserWindowIdentity($calls, $open) {
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 250
        $new = @(Get-OakbloomWindow $calls | Where-Object { $open -notcontains $_ })
        foreach ($h in $new) { Set-WindowIdentity $calls $h $AppDir }
        if ($new.Count) { break }
    }
}

try {
    foreach ($d in @($Root, $NodeDir, $AppDir, $DataDir, $LogDir)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }

    # --- Already running? Then just open another window. ---------------------------------
    $here = (Resolve-Path $PSScriptRoot).Path.TrimEnd('\')
    $installed = $here -ieq (Resolve-Path $AppDir).Path.TrimEnd('\')
    if ($installed -and (Test-Path $PidFile) -and (Test-Path $KeyFile)) {
        $old = Get-Content $PidFile -ErrorAction SilentlyContinue
        if ($old -and (Get-Process -Id ([int]$old) -ErrorAction SilentlyContinue) -and (CoreAnswers)) {
            if (-not $NoWindow) { OpenWindow (Get-Content $KeyFile -Raw).Trim() }
            exit 0
        }
    }

    # --- Node.js (official build, signed by the OpenJS Foundation) -------------------------
    $node = Get-ChildItem $NodeDir -Recurse -Filter 'node.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) {
        Step 'Downloading Node.js (official build, one time only)'
        $index = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
        $rel = $index | Where-Object { $_.lts -and ($_.files -contains 'win-x64-zip') } | Select-Object -First 1
        if (-not $rel) { throw 'Could not find a Node.js LTS release for Windows.' }
        $name = "node-$($rel.version)-win-x64.zip"
        $zip = Join-Path $env:TEMP $name
        & curl.exe -L --fail --retry 3 -o $zip "https://nodejs.org/dist/$($rel.version)/$name"
        if ($LASTEXITCODE -ne 0) { throw 'Node.js download failed.' }
        $sums = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$($rel.version)/SHASUMS256.txt").Content
        $expected = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($name) } | Select-Object -First 1) -replace '\s.*$', ''
        $actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
        if (-not $expected -or $actual -ne $expected.ToLower()) { throw "Node.js checksum does not match ($name)." }
        Info "Checksum OK for $name"
        Expand-Archive $zip $NodeDir -Force
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        $node = Get-ChildItem $NodeDir -Recurse -Filter 'node.exe' | Select-Object -First 1
    }
    $sig = Get-AuthenticodeSignature $node.FullName
    if ($sig.Status -ne 'Valid') { throw "Node.js at $($node.FullName) is not validly signed ($($sig.Status))." }
    Step 'Node.js'
    Info "$($node.FullName) (signature valid)"

    # --- Install or update Oakbloom's files (when run from the downloaded folder) ------------
    if (-not $installed) {
        Step 'Installing Oakbloom'
        # Drop the files of the older version (nothing of yours is kept there): only 'ui' until 2.121, so files that
        # a newer version no longer has stayed behind. The in-app updater replaces the whole folder.
        Get-ChildItem $AppDir -Force | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        Copy-Item (Join-Path $here 'core\*') $AppDir -Recurse -Force
        Copy-Item (Join-Path $here 'start.ps1'), (Join-Path $here 'stop.ps1'), (Join-Path $here 'uninstall.ps1') $AppDir -Force
        Get-ChildItem $AppDir -Recurse -File | Unblock-File
        $ver = ([regex]::Match((Get-Content (Join-Path $AppDir 'core.js') -Raw), "VERSION = '([^']+)'")).Groups[1].Value
        Info "Installed Oakbloom $ver in $AppDir"

        $ws = New-Object -ComObject WScript.Shell
        $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $lnkArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $AppDir 'start.ps1')`" -Quiet"
        $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Oakbloom AI.lnk'
        $desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Oakbloom AI.lnk'
        foreach ($lnk in @($desktop, $startMenu)) {
            $s = $ws.CreateShortcut($lnk)
            $s.TargetPath = $ps; $s.Arguments = $lnkArgs; $s.WorkingDirectory = $AppDir
            $s.IconLocation = "$(Join-Path $AppDir 'oakbloom.ico'),0"
            $s.Description = 'Oakbloom AI - local AI chat'
            $s.WindowStyle = 7
            $s.Save()
        }
        Info 'Added "Oakbloom AI" to the desktop and the Start menu'
        # Stop for this app in the Start menu too.
        $programs = [Environment]::GetFolderPath('Programs')
        $stopLnk = $ws.CreateShortcut((Join-Path $programs 'Stop Oakbloom AI.lnk'))
        $stopLnk.TargetPath = $ps; $stopLnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $AppDir 'stop.ps1')`""
        $stopLnk.WorkingDirectory = $AppDir; $stopLnk.IconLocation = "$env:SystemRoot\System32\imageres.dll,-1027"; $stopLnk.Description = 'Stop Oakbloom AI'; $stopLnk.Save()
        # And an uninstaller (asks before removing chats, the workspace, models or the engine; never the Llama app).
        $unLnk = $ws.CreateShortcut((Join-Path $programs 'Uninstall Oakbloom AI.lnk'))
        # 2.32.2: through conhost --headless, so no console (or Windows Terminal) window flashes before the uninstall window.
        $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
        $unArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $AppDir 'uninstall.ps1')`""
        if (Test-Path $conhost) { $unLnk.TargetPath = $conhost; $unLnk.Arguments = "--headless `"$ps`" $unArgs" } else { $unLnk.TargetPath = $ps; $unLnk.Arguments = $unArgs }
        $unLnk.WorkingDirectory = $AppDir; $unLnk.IconLocation = "$env:SystemRoot\System32\imageres.dll,-5307"; $unLnk.Description = 'Uninstall Oakbloom AI'; $unLnk.Save()
    }

    # --- The "oakbloom" command for the terminal (2.176), in the folder of the user's own that Windows already looks in
    # (llama.exe is there too). A program of that name that is not Oakbloom's stays as it is. uninstall.ps1 removes it.
    $cmdFile = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\oakbloom.cmd'
    if ((Test-Path (Split-Path $cmdFile)) -and (-not (Test-Path $cmdFile) -or (Select-String -Path $cmdFile -Pattern 'Oakbloom AI in the terminal' -SimpleMatch -Quiet))) {
        # The last line leaves the batch file before Node.js runs, so Ctrl+C does not make Windows ask "Terminate batch job?".
        $lines = '@echo off', 'rem Oakbloom AI in the terminal (written by Oakbloom at each start)', 'setlocal',
            'set "OAK_ROOT=%LOCALAPPDATA%\Oakbloom2"', 'set "PSRUN=powershell.exe -NoProfile -ExecutionPolicy Bypass -File"',
            'if not "%~2"=="" goto run',
            'if /i "%~1"=="stop" (%PSRUN% "%OAK_ROOT%\app\stop.ps1" & exit /b)',
            'if /i "%~1"=="window" (%PSRUN% "%OAK_ROOT%\app\start.ps1" -Quiet & exit /b)',
            'if /i "%~1"=="uninstall" (%PSRUN% "%OAK_ROOT%\app\uninstall.ps1" & exit /b)', ':run',
            ('set "NODE=%OAK_ROOT%\node' + $node.FullName.Substring($NodeDir.Length) + '"'),
            'endlocal & goto #oakbloom# 2>nul || "%NODE%" "%OAK_ROOT%\app\terminal.js" %*'
        try { [IO.File]::WriteAllText($cmdFile, (($lines -join "`r`n") + "`r`n"), [Text.Encoding]::ASCII) } catch { Info "Could not add the oakbloom command: $($_.Exception.Message)" }
    }

    # --- Settings -> Apps entry (2.30), for every install route: the zip, the one-line install and the setup program.
    # Per user (HKCU), so no admin rights; refreshed when the installed version changes. uninstall.ps1 removes it.
    $uKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\OakbloomAI'
    $appVer = ([regex]::Match((Get-Content (Join-Path $AppDir 'core.js') -Raw), "VERSION = '([^']+)'")).Groups[1].Value
    $have = Get-ItemProperty $uKey -ErrorAction SilentlyContinue
    if ($appVer -and (-not $have -or $have.DisplayVersion -ne $appVer)) {
        try {
            $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
            # 2.32.2: conhost --headless runs it without a console window flashing up first.
            $conhostExe = Join-Path $env:SystemRoot 'System32\conhost.exe'
            $hidden = if (Test-Path $conhostExe) { "`"$conhostExe`" --headless " } else { '' }
            $kb = [int](((Get-ChildItem $AppDir, $NodeDir -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum) / 1KB)
            New-Item -Path $uKey -Force | Out-Null
            $vals = @{ DisplayName = 'Oakbloom AI'; DisplayVersion = $appVer; Publisher = 'Oakbloom AI'; DisplayIcon = (Join-Path $AppDir 'oakbloom.ico')
                       InstallLocation = $Root; URLInfoAbout = 'https://github.com/oakbloom/oakbloom-ai'; HelpLink = 'https://github.com/oakbloom/oakbloom-ai'
                       UninstallString = "$hidden`"$psExe`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $AppDir 'uninstall.ps1')`""
                       QuietUninstallString = "$hidden`"$psExe`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $AppDir 'uninstall.ps1')`" -Yes" }
            foreach ($k in $vals.Keys) { Set-ItemProperty -Path $uKey -Name $k -Value $vals[$k] }
            foreach ($k in 'NoModify', 'NoRepair', 'EstimatedSize') { New-ItemProperty -Path $uKey -Name $k -PropertyType DWord -Value $(if ($k -eq 'EstimatedSize') { $kb } else { 1 }) -Force | Out-Null }
            Info 'Oakbloom AI is listed in Settings > Apps (uninstall it from there or from the Start menu)'
        } catch { Info "Could not add Oakbloom to Settings > Apps: $($_.Exception.Message)" }
    }

    # --- Stop an earlier run, then start the Core -----------------------
    if (Test-Path $PidFile) {
        $old = Get-Content $PidFile -ErrorAction SilentlyContinue
        if ($old) {
            $p = Get-Process -Id ([int]$old) -ErrorAction SilentlyContinue
            if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force; Start-Sleep -Milliseconds 500 }
        }
        Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
        # Also stop the engine of that run, so the new version starts it with its own settings.
        foreach ($name in 'engine.pid', 'listener.pid', 'voice.pid') {
            $enginePid = Join-Path $Root $name
            $eid = Get-Content $enginePid -ErrorAction SilentlyContinue
            if ($eid) {
                $e = Get-Process -Id ([int]$eid) -ErrorAction SilentlyContinue
                if ($e -and $e.ProcessName -eq 'llama') { & taskkill.exe /PID $e.Id /T /F | Out-Null; Start-Sleep -Milliseconds 500 }
                Remove-Item $enginePid -Force -ErrorAction SilentlyContinue
            }
        }
        # 2.180.1: and what else that run left in Oakbloom's own folder (listening is a Python there, not llama).
        $own = $Root.TrimEnd('\') + '\'
        foreach ($p in @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.ProcessName -ne 'node' -and $_.Path.StartsWith($own, [StringComparison]::OrdinalIgnoreCase) })) { & taskkill.exe /PID $p.Id /T /F 2>$null | Out-Null }
    }
    if (CoreAnswers) { throw "Port $Port is already used by another program. Close it, or run: start.ps1 -Port 3091" }

    Step 'Starting Oakbloom Core'
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $key = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    Set-Content $KeyFile $key -NoNewline
    $env:OAK_TOKEN = $key
    $env:OAK_PORT = "$Port"
    $env:OAK_DATA = $DataDir
    $env:OAK_ROOT = $Root
    $core = Join-Path $AppDir 'core.js'
    # 2.65: keep the previous start's log (it holds the [update] lines of an update that restarted the Core).
    foreach ($l in 'core.log', 'core.err.log') {
        $f = Join-Path $LogDir $l
        if (Test-Path $f) { Move-Item $f (Join-Path $LogDir ($l -replace '\.log$', '.prev.log')) -Force -ErrorAction SilentlyContinue }
    }
    $proc = Start-Process -FilePath $node.FullName -ArgumentList "`"$core`"" -WorkingDirectory $AppDir -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $LogDir 'core.log') -RedirectStandardError (Join-Path $LogDir 'core.err.log') -PassThru
    Remove-Item Env:OAK_TOKEN
    Set-Content $PidFile $proc.Id

    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        if ($proc.HasExited) { break }
        if (CoreAnswers) { $ready = $true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) {
        $tail = (Get-Content (Join-Path $LogDir 'core.err.log') -Tail 8 -ErrorAction SilentlyContinue) -join "`n"
        throw "Oakbloom Core did not start.`n$tail"
    }
    Info "Running on $Url (process $($proc.Id))"

    if (-not $NoWindow) {
        Step 'Opening the Oakbloom window'
        OpenWindow $key
    }
    Info 'From now on, start Oakbloom from the "Oakbloom AI" shortcut on the desktop or in the Start menu.'
    Info 'Oakbloom stops by itself a few minutes after you close the window. To stop it at once: "Stop Oakbloom AI" in the Start menu.'
    if (-not $Quiet) { Start-Sleep -Seconds 5 }
}
catch { Fail $_.Exception.Message }
