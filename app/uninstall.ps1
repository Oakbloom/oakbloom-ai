# Oakbloom AI - uninstaller (2.20; a window since 2.32).
# Always removes the app, its own Node.js, the logs and Oakbloom's shortcuts. Then it goes through everything
# else Oakbloom can install - your chats and memory, the workspace folder, the models, the engine (llama.exe),
# Nvidia CUDA, the Linux workspace and WSL itself - and offers each one that is on this computer.
# installed.json (written by Oakbloom 2.20 and later) says which of them Oakbloom installed itself and which
# were already there; things that were there before Oakbloom, or that other programs use, come with a warning.
# Since 2.32.2 everything defaults to "keep" (nothing ticked): models (tens of GB) or the engine only go when
# you tick them. Never touched: the Llama app.
# No admin rights needed, except for removing CUDA or WSL (Windows asks).
#
# 2.32: opens a window (WPF, part of Windows) with a tick box for each choice and a progress bar instead of
# questions in a console. It says "Checking what is on this computer..." at once: the checks (folder sizes,
# CUDA, WSL) run in the background. Until 2.31 they ran before anything was shown, and "wsl.exe --list" and
# Get-AppxPackage alone could take many seconds. -Console asks in a console as before; -Yes takes every
# default without asking (Settings > Apps' quiet uninstall). Every choice and what was done goes to uninstall.log.

param([switch]$Yes, [switch]$Console)

$ErrorActionPreference = 'Continue'
$Root = Join-Path $env:LOCALAPPDATA 'Oakbloom2'
$quietArgs = '-NoProfile -ExecutionPolicy Bypass'

# PowerShell without any console window (2.32.2). "-WindowStyle Hidden" alone still flashes a console (and on
# Windows 11 with Windows Terminal as the default terminal, a Terminal window). conhost --headless gives the
# script a console that is never shown. Windows' own conhost.exe; plain hidden PowerShell where it is missing.
function Start-Hidden([string]$psArgs) {
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
    if (Test-Path $conhost) { Start-Process $conhost -ArgumentList "--headless `"$ps`" $psArgs" }
    else { Start-Process $ps -WindowStyle Hidden -ArgumentList $psArgs }
}

# Running from inside the folder it is about to delete: continue from a copy in Temp (with the icons).
if ($PSCommandPath -and $PSCommandPath.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) {
    $here = Split-Path $PSCommandPath
    $copy = Join-Path $env:TEMP 'oakbloom-uninstall.ps1'
    Copy-Item $PSCommandPath $copy -Force
    $src = Join-Path $here 'ui\icon.png'
    if (Test-Path $src) { Copy-Item $src (Join-Path $env:TEMP 'oakbloom-uninstall.png') -Force }
    $extra = ''; if ($Yes) { $extra += ' -Yes' }; if ($Console) { $extra += ' -Console' }
    if ($Console) { Start-Process powershell.exe -ArgumentList "$quietArgs -File `"$copy`"$extra" }
    else { Start-Hidden "$quietArgs -WindowStyle Hidden -File `"$copy`"$extra" }
    exit 0
}
Set-Location $env:TEMP
# At the end: the copy in Temp that this runs from (PowerShell reads a script whole, so it can go while it runs).
function Remove-TempCopy {
    if ($PSCommandPath -ieq (Join-Path $env:TEMP 'oakbloom-uninstall.ps1')) { Remove-Item $PSCommandPath, (Join-Path $env:TEMP 'oakbloom-uninstall.png') -Force -ErrorAction SilentlyContinue }
}

# The window needs full PowerShell and WPF; without them the questions are asked in a console window.
$gui = -not $Yes -and -not $Console -and $ExecutionContext.SessionState.LanguageMode -eq 'FullLanguage'
if ($gui) { try { Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase -ErrorAction Stop } catch { $gui = $false } }
if (-not $gui -and -not $Yes -and -not $Console) {
    Start-Process powershell.exe -ArgumentList "$quietArgs -File `"$PSCommandPath`" -Console"
    exit 0
}

if (-not (Test-Path $Root)) {
    Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\OakbloomAI' -Recurse -Force -ErrorAction SilentlyContinue
    if ($gui) { [void][System.Windows.MessageBox]::Show('Oakbloom AI is not installed for this user.', 'Uninstall Oakbloom AI') }
    elseif (-not $Yes) { Write-Host '  Oakbloom AI is not installed for this user.'; Read-Host '  Press Enter to close' | Out-Null }
    exit 0
}

# ================================================================================================
# 1. What is on this computer. In the window this runs in the background while the window says so;
#    $sync.Status says what it is looking at.
# ================================================================================================
$Scan = {
    param($Root, $sync)
    function Size([string]$dir) {
        if (-not (Test-Path $dir)) { return [double]0 }
        $s = (Get-ChildItem $dir -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
        if ($s) { return [double]$s } else { return [double]0 }
    }
    $f = @{ Root = $Root }
    $sync.Status = 'Reading what Oakbloom installed...'
    $record = $null; try { $record = Get-Content (Join-Path $Root 'installed.json') -Raw | ConvertFrom-Json } catch {}
    $f.HasRecord = [bool]$record
    $f.Origin = @{}
    foreach ($k in 'engine', 'cuda', 'distro', 'wsl') {
        $o = 'unknown'; if ($record -and $record.items -and $record.items.$k) { $o = [string]$record.items.$k.by }   # 'oakbloom' or 'already there'
        $f.Origin[$k] = $o
    }
    $f.DataDir = Join-Path $Root 'data'
    $settings = $null; try { $settings = Get-Content (Join-Path $f.DataDir 'settings.json') -Raw | ConvertFrom-Json } catch {}
    $f.WsFolder = if ($settings -and $settings.lightFolder) { [string]$settings.lightFolder } else { Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Oakbloom\Workspace' }
    $f.HasWs = Test-Path $f.WsFolder
    $f.Hub = Join-Path $env:USERPROFILE '.cache\huggingface\hub'
    $f.PicDir = Join-Path $Root 'pictures\models'     # 2.34: the picture models live in Oakbloom's own folder
    $f.SpeechDir = Join-Path $Root 'speech\models'    # 2.120: Chatterbox
    $f.MusicDir = Join-Path $Root 'music\models'      # ACE-Step
    # 2.163: the folder "Oakbloom Models" on another disk, when the user chose one in Setup: everything in it is Oakbloom's.
    $f.ModelDir = if ($settings -and $settings.modelsFolder -and (Split-Path ([string]$settings.modelsFolder) -Leaf) -ieq 'Oakbloom Models') { [string]$settings.modelsFolder } else { '' }
    if ($f.ModelDir) { $f.Hub = Join-Path $f.ModelDir 'chat'; $f.PicDir = Join-Path $f.ModelDir 'pictures'; $f.SpeechDir = Join-Path $f.ModelDir 'speech'; $f.MusicDir = Join-Path $f.ModelDir 'music' }
    $f.EngineExe = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\llama.exe'
    $f.HasEngine = Test-Path $f.EngineExe
    $f.LlamaApp = @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
                    Where-Object { $_.DisplayName -like 'Llama*' }).Count -gt 0

    $sync.Status = 'Looking for Nvidia CUDA...'
    $f.CudaDir = Join-Path $env:ProgramFiles 'NVIDIA GPU Computing Toolkit\CUDA'
    # CUDA counts only when its runtime library is there (an empty v13.x folder can be left after removing it by hand).
    $f.HasCuda = [bool](Get-ChildItem $f.CudaDir -Recurse -Depth 3 -Filter 'cudart64_*.dll' -ErrorAction SilentlyContinue | Select-Object -First 1)

    $sync.Status = 'Looking for WSL...'
    # The registry lists the Linux computers at once; "wsl.exe --list" can take many seconds while WSL starts up.
    $f.Distros = @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss' -ErrorAction SilentlyContinue |
                   ForEach-Object { (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).DistributionName } | Where-Object { $_ })
    # WSL from the Store/winget lives in Program Files\WSL; Get-AppxPackage (slow) only when that is not there.
    $f.HasWslApp = Test-Path (Join-Path $env:ProgramFiles 'WSL\wsl.exe')
    if (-not $f.HasWslApp -and (Test-Path (Join-Path $env:SystemRoot 'System32\wsl.exe'))) {
        $f.HasWslApp = [bool](Get-AppxPackage -Name 'MicrosoftCorporationII.WindowsSubsystemForLinux' -ErrorAction SilentlyContinue)
    }
    $f.OtherDistros = @($f.Distros | Where-Object { $_ -ne 'Oakbloom' })

    $sync.Status = 'Looking at the models...'
    # Models: the ones Oakbloom downloaded (recorded), and the ones it offers that were there already or unknown.
    # Every model in lib/setup.js and lib/engine.js (checked by test-setup/uninstall_unit.js), then the older picks, so their files can still be removed.
    $offered = @('unsloth/Qwen4-35B-A3B-GGUF', 'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF', 'ggml-org/gemma-4-12B-it-GGUF', 'OS-Software/gemma-4-12B-it-qat-q4_0-uncensored-heretic-v3-GGUF',
                 'ggml-org/gemma-4-E4B-it-GGUF', 'SC117/gemma-4-E4B-it-heretic-QAT-GGUF', 'meta-models/Muse-Glimmer-1.5-30B-GGUF', 'nokeepai/Muse-Glimmer-1.5-30B-Unbound-GGUF', 'LiquidAI/LFM3-Audio-2B-GGUF',
                 'unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF', 'synthetic0x/NemoChonk-Nano-95B-A7B-Heretic-GGUF', 'unsloth/gemma-4-E2B-it-GGUF')
    $recorded = @(); if ($record -and $record.models) { $recorded = @($record.models | ForEach-Object { ($_ -split ':')[0] }) }
    if ($f.ModelDir) { $recorded = @(Get-ChildItem $f.Hub -Directory -Filter 'models--*' -ErrorAction SilentlyContinue | ForEach-Object { ($_.Name -replace '^models--', '') -replace '^(.+?)--', '$1/' }) }
    $modelDir = { param($repo) Join-Path $f.Hub ('models--' + ($repo -replace '/', '--')) }
    $f.OwnModels = @($recorded | Select-Object -Unique | Where-Object { Test-Path (& $modelDir $_) })
    $f.OtherModels = @($offered | Where-Object { $f.OwnModels -notcontains $_ -and (Test-Path (& $modelDir $_)) })
    $f.OwnBytes = [double]0; foreach ($m in $f.OwnModels) { $f.OwnBytes += Size (& $modelDir $m) }
    $f.OtherBytes = [double]0; foreach ($m in $f.OtherModels) { $f.OtherBytes += Size (& $modelDir $m) }

    $sync.Status = 'Measuring your files...'
    $f.PicBytes = Size $f.PicDir
    $f.SpeechBytes = Size $f.SpeechDir
    $f.MusicBytes = Size $f.MusicDir
    $f.DataBytes = Size $f.DataDir
    # What always goes: everything in Oakbloom's folder but the chats and the models that are asked about.
    $f.AlwaysBytes = [Math]::Max([double]0, (Size $Root) - $f.DataBytes - $(if ($f.PicBytes -and -not $f.ModelDir) { Size (Join-Path $Root 'pictures') } else { 0 }) - $(if ($f.SpeechBytes -and -not $f.ModelDir) { Size (Join-Path $Root 'speech') } else { 0 }) - $(if ($f.MusicBytes -and -not $f.ModelDir) { Size (Join-Path $Root 'music') } else { 0 }))
    $f.WsBytes = if ($f.HasWs) { Size $f.WsFolder } else { [double]0 }
    return $f
}

# Sizes as people read them (2.32.4): "0,0 GB" looked empty for a few MB of chats.
function GB($b) {
    if ($b -ge 1GB) { return '{0:N1} GB' -f ($b / 1GB) }
    if ($b -ge 1MB) { return '{0:N0} MB' -f ($b / 1MB) }
    if ($b -ge 1KB) { return '{0:N0} KB' -f ($b / 1KB) }
    if ($b -gt 0) { return "$([int]$b) bytes" }
    return 'empty'
}
function Count([int]$n, [string]$one, [string]$many) { if ($n -eq 1) { "1 $one" } else { "$n $many" } }
$arrow = if ($gui) { [string][char]0x2192 } else { "->" }   # the console may lack the arrow
$originText = @{ 'oakbloom' = 'installed by Oakbloom'; 'already there' = 'was on this computer before Oakbloom'; 'unknown' = 'unknown who installed it' }

# The choices and what each one says. Default (2.32.2): keep everything; you tick what should go.
function Get-Choices($f) {
    $list = @()
    $list += @{ Key = 'Data'; Group = 'Your things'; Label = "Delete your chats, memory and settings ($(GB $f.DataBytes))"; Default = $false
                Note = "If you keep them, installing Oakbloom again picks them up. To save the memory elsewhere first, use Setup $arrow Memory $arrow Export."; Warn = '' }
    if ($f.HasWs) {
        $list += @{ Key = 'Ws'; Group = 'Your things'; Label = "Delete the workspace folder with the files the model made ($(GB $f.WsBytes))"; Default = $false
                    Note = $f.WsFolder; Warn = '' }
    }
    if ($f.OwnModels.Count) {
        $list += @{ Key = 'OwnModels'; Group = 'Models'; Label = "Delete the $(Count $f.OwnModels.Count 'model' 'models') Oakbloom downloaded ($(GB $f.OwnBytes))"; Default = $false
                    Note = ($f.OwnModels -join ', '); Warn = $(if ($f.LlamaApp) { 'The Llama app is installed and can use these models too.' } else { '' }) }
    }
    if ($f.PicBytes -gt 0) {
        $list += @{ Key = 'Pictures'; Group = 'Models'; Label = "Delete the picture models ($(GB $f.PicBytes))"; Default = $false
                    Note = 'Z-Image Turbo, FLUX.2 klein, LTX-2.5 and Wan 2.2 (video), downloaded by Oakbloom. If you keep them, installing Oakbloom again uses them.'; Warn = '' }
    }
    if ($f.SpeechBytes -gt 0) {
        $list += @{ Key = 'Speech'; Group = 'Models'; Label = "Delete the voice for sound files ($(GB $f.SpeechBytes))"; Default = $false
                    Note = 'Chatterbox, downloaded by Oakbloom. If you keep it, installing Oakbloom again uses it. Voices you recorded belong to your chats, memory and settings.'; Warn = '' }
    }
    if ($f.MusicBytes -gt 0) {
        $list += @{ Key = 'Music'; Group = 'Models'; Label = "Delete the music models ($(GB $f.MusicBytes))"; Default = $false
                    Note = 'ACE-Step and MiniMax Music 3, downloaded by Oakbloom. If you keep it, installing Oakbloom again uses it.'; Warn = '' }
    }
    if ($f.OtherModels.Count) {
        $list += @{ Key = 'OtherModels'; Group = 'Models'; Label = "Delete $(Count $f.OtherModels.Count 'other model' 'other models') ($(GB $f.OtherBytes))"; Default = $false
                    Note = ($f.OtherModels -join ', '); Warn = 'Oakbloom did not download these (or cannot tell): they were there before or came from another program, such as the Llama app.' }
    }
    if ($f.HasEngine) {
        $o = $f.Origin['engine']
        $w = if ($f.LlamaApp) { 'The Llama app is installed and needs this file: removing it stops the Llama app from working.' } elseif ($o -ne 'oakbloom') { 'Another program may use it.' } else { '' }
        $list += @{ Key = 'Engine'; Group = 'Programs Oakbloom uses'; Label = 'Remove the engine (llama.exe)'; Default = $false
                    Note = "llama.cpp, signed by Hugging Face: $($originText[$o])."; Warn = $w }
    }
    if ($f.HasCuda) {
        $o = $f.Origin['cuda']
        $list += @{ Key = 'Cuda'; Group = 'Programs Oakbloom uses'; Label = 'Remove Nvidia CUDA (about 3 GB)'; Default = $false
                    Note = "Makes the engine fast on Nvidia cards: $($originText[$o])."
                    Warn = 'Other programs (AI tools, video and 3D software, some games) may use CUDA. Windows asks for administrator permission.' }
    }
    if ($f.Distros -contains 'Oakbloom') {
        $o = $f.Origin['distro']
        $list += @{ Key = 'Distro'; Group = 'Programs Oakbloom uses'; Label = 'Delete the full workspace (the Linux computer "Oakbloom" in WSL)'; Default = $false
                    Note = "$(@{ 'oakbloom' = 'Made by Oakbloom'; 'already there' = 'Was on this computer before Oakbloom'; 'unknown' = 'Unknown who made it' }[$o])."; Warn = 'Everything inside it is deleted.' }
    }
    if ($f.HasWslApp) {
        $o = $f.Origin['wsl']
        $left = @($f.OtherDistros)
        $w = 'Windows asks for administrator permission, and may want a restart.'
        if ($left.Count) { $w = "These Linux computers stop working if WSL is removed: $($left -join ', '). $w" }
        $list += @{ Key = 'Wsl'; Group = 'Programs Oakbloom uses'; Label = 'Remove WSL (Windows Subsystem for Linux)'; Default = $false
                    Note = "Shown as ""Linux"" in File Explorer: $($originText[$o])."; Warn = $w }
    }
    return $list
}

# ================================================================================================
# 2. Doing it. In the window this runs in the background, so the window keeps moving while big folders go.
#    $c holds the choices; $sync.Status/.Step/.Steps drive the progress bar; $sync.Lines is what was done.
# ================================================================================================
$Work = {
    param($f, $c, $sync)
    $Root = $f.Root; $DataDir = $f.DataDir
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $problems = New-Object System.Collections.ArrayList
    $goneRepos = New-Object System.Collections.ArrayList
    $sync.Steps = 3 + [int][bool]$c.Distro + [int][bool]$c.Wsl + [int][bool]$c.Cuda + [int][bool]$c.Engine + [int][bool]$c.Ws +
                  $(if ($c.OwnModels) { $f.OwnModels.Count } else { 0 }) + $(if ($c.OtherModels) { $f.OtherModels.Count } else { 0 })
    $sync.Step = 0
    function Say([string]$t) { [void]$sync.Lines.Add($t); if ($sync.Console) { Write-Host "  $t" } }
    function Doing([string]$t) { $sync.Status = $t; $sync.Step = $sync.Step + 1; if ($sync.Console) { Write-Host "  $t" -ForegroundColor DarkGray } }
    function Problem([string]$t) { [void]$problems.Add($t) }

    # --- stop Oakbloom (Core, engine, listener, voice) --------------------------------------------
    Doing 'Stopping Oakbloom...'
    # Oakbloom's own window (2.109) is a PowerShell process running app\window.ps1: while it runs, the app folder cannot be removed.
    try {
        $winScript = Join-Path $Root 'app\window.ps1'
        Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction Stop | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($winScript, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    } catch { }
    $core = Join-Path $Root 'core.pid'
    if (Test-Path $core) {
        $id = Get-Content $core -ErrorAction SilentlyContinue
        if ($id) { $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force } }
    }
    foreach ($name in 'engine.pid', 'listener.pid', 'voice.pid') {
        $pf = Join-Path $Root $name
        if (Test-Path $pf) {
            $id = Get-Content $pf -ErrorAction SilentlyContinue
            if ($id) { $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'llama') { & taskkill.exe /PID $p.Id /T /F 2>$null | Out-Null } }
        }
    }
    # Whatever else still runs from Oakbloom's folder (a picture or sound being made, listening, CadQuery, uv) would lock its files.
    $own = $Root.TrimEnd('\') + '\'
    foreach ($p in @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($own, [StringComparison]::OrdinalIgnoreCase) })) {
        if ($p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } else { & taskkill.exe /PID $p.Id /T /F 2>$null | Out-Null }
    }
    Start-Sleep -Seconds 2

    # --- the Settings -> Apps entry (2.30) and Oakbloom's own shortcuts (they point into ...\Oakbloom2\app) ---
    Doing 'Removing the shortcuts...'
    Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\OakbloomAI' -Recurse -Force -ErrorAction SilentlyContinue
    $ws = New-Object -ComObject WScript.Shell
    $removedLinks = @()
    foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
        foreach ($lnk in Get-ChildItem $dir -Filter '*.lnk' -ErrorAction SilentlyContinue) {
            $s = $ws.CreateShortcut($lnk.FullName)
            if ("$($s.Arguments) $($s.TargetPath) $($s.WorkingDirectory)" -like "*\Oakbloom2\app*") { Remove-Item $lnk.FullName -Force; $removedLinks += $lnk.BaseName }
        }
    }
    $cmdFile = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\oakbloom.cmd'   # the command for the terminal (2.176)
    if ((Test-Path $cmdFile) -and (Select-String -Path $cmdFile -Pattern 'Oakbloom AI in the terminal' -SimpleMatch -Quiet)) { Remove-Item $cmdFile -Force -ErrorAction SilentlyContinue }
    if ($removedLinks.Count) { Say "Removed the shortcuts: $(($removedLinks | Select-Object -Unique) -join ', ')" }

    # --- the rest, in a safe order (the Linux computer before WSL) ---------------------------------
    if ($c.Distro) {
        Doing 'Removing the full workspace (WSL "Oakbloom")...'
        & wsl.exe --unregister Oakbloom 2>$null | Out-Null
        Remove-Item (Join-Path $env:LOCALAPPDATA 'Oakbloom\distro') -Recurse -Force -ErrorAction SilentlyContinue
        Say 'Removed the full workspace (WSL "Oakbloom")'
    }
    if ($c.Wsl) {
        Doing 'Removing WSL (Windows asks for permission)...'
        try { $p = Start-Process wsl.exe -ArgumentList '--uninstall' -Verb RunAs -Wait -PassThru; if ($p.ExitCode -ne 0) { Problem "WSL was not removed (code $($p.ExitCode))." } else { Say 'Removed WSL' } }
        catch { Problem 'WSL was not removed (permission was not given).' }
    }
    if ($c.Cuda) {
        Doing 'Removing Nvidia CUDA (Windows asks for administrator permission)...'
        # As administrator: without it Nvidia's uninstaller opens but fails ("Not removed" on every part, 2026-12-12).
        try { Start-Process winget.exe -ArgumentList 'uninstall --id Nvidia.CUDA -e --silent --disable-interactivity --accept-source-agreements' -Verb RunAs -Wait | Out-Null } catch {}
        if ([bool](Get-ChildItem $f.CudaDir -Recurse -Depth 3 -Filter 'cudart64_*.dll' -ErrorAction SilentlyContinue | Select-Object -First 1)) {
            Problem 'Nvidia CUDA is still installed (permission not given, or Nvidia''s uninstaller failed). Remove it under Settings > Apps: search for "CUDA" and uninstall each NVIDIA CUDA entry.'
        } else { Say 'Removed Nvidia CUDA' }
    }
    if ($c.Engine) {
        Doing 'Removing the engine...'
        Remove-Item $f.EngineExe -Force -ErrorAction SilentlyContinue
        if (Test-Path $f.EngineExe) { Problem 'The engine (llama.exe) could not be removed: is a program still using it?' } else { Say 'Removed the engine (llama.exe)' }
    }
    foreach ($set in @(@($c.OwnModels, $f.OwnModels), @($c.OtherModels, $f.OtherModels))) {
        if (-not $set[0]) { continue }
        foreach ($repo in $set[1]) {
            Doing "Deleting the model $repo..."
            $d = Join-Path $f.Hub ('models--' + ($repo -replace '/', '--'))
            Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path $d) { Problem "Model $repo could not be removed (in use? close the Llama app and run this again)." } else { Say "Deleted the model $repo"; [void]$goneRepos.Add($repo) }
        }
    }
    # 2.105: the small guess-ahead files go when no model is left that could use them.
    if ($goneRepos.Count -and -not @($f.OwnModels + $f.OtherModels | Where-Object { $_ -and $goneRepos -notcontains $_ }).Count) {
        Remove-Item (Join-Path $DataDir 'drafters') -Recurse -Force -ErrorAction SilentlyContinue
        if ($f.ModelDir) { Remove-Item (Join-Path $f.ModelDir 'guess-ahead') -Recurse -Force -ErrorAction SilentlyContinue }
    }
    # Kept settings must not point at deleted models (2.30.1): their models.ini sections go (backup: models.ini.bak),
    # and the chosen chat model is cleared if it was one of them, so Oakbloom does not try to load files that are gone.
    if ($goneRepos.Count -and -not $c.Data) {
        $isGone = { param($id) $r = ($id -split ':')[0].Trim(); foreach ($g in $goneRepos) { if ($r -ieq $g) { return $true } }; return $false }
        $ini = Join-Path $DataDir 'models.ini'
        if (Test-Path $ini) {
            $out = New-Object System.Collections.Generic.List[string]; $skip = $false; $dropped = @()
            foreach ($l in [IO.File]::ReadAllLines($ini)) {
                if ($l -match '^\s*\[(.+)\]\s*$') {
                    $name = $Matches[1].Trim()
                    $skip = & $isGone $name
                    if ($skip) {   # also Oakbloom's comment and the blank lines directly above the section
                        $dropped += $name
                        while ($out.Count -and $out[$out.Count - 1].Trim() -eq '') { $out.RemoveAt($out.Count - 1) }
                        if ($out.Count -and $out[$out.Count - 1] -match '^\s*;\s*added by Oakbloom setup\s*$') { $out.RemoveAt($out.Count - 1) }
                        while ($out.Count -and $out[$out.Count - 1].Trim() -eq '') { $out.RemoveAt($out.Count - 1) }
                        if ($out.Count) { $out.Add('') }
                    }
                }
                if (-not $skip) { $out.Add($l) }
            }
            if ($dropped.Count) {
                Copy-Item $ini "$ini.bak" -Force
                [IO.File]::WriteAllText($ini, (($out -join "`r`n").TrimEnd() + "`r`n"), $utf8)
                Say "Removed the settings of the deleted models from models.ini (backup: models.ini.bak)"
            }
        }
        $sf = Join-Path $DataDir 'settings.json'
        if (Test-Path $sf) {
            $text = [IO.File]::ReadAllText($sf)
            $m = [regex]::Match($text, '"model"\s*:\s*"([^"]*)"')
            if ($m.Success -and $m.Groups[1].Value -and (& $isGone $m.Groups[1].Value)) {
                [IO.File]::WriteAllText($sf, $text.Remove($m.Index, $m.Length).Insert($m.Index, '"model": ""'), $utf8)
                Say "Cleared the chosen chat model (was $($m.Groups[1].Value))"
            }
        }
    }
    if ($c.Ws) {
        Doing 'Deleting the workspace folder...'
        Remove-Item $f.WsFolder -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path $f.WsFolder) { Problem "The workspace folder could not be removed completely: $($f.WsFolder)" } else { Say "Deleted the workspace folder $($f.WsFolder)" }
        $up = Split-Path $f.WsFolder   # the Oakbloom folder itself, when nothing else is in it
        if ((Split-Path $up -Leaf) -eq 'Oakbloom' -and (Test-Path $up) -and -not (Get-ChildItem $up -Force -ErrorAction SilentlyContinue)) { Remove-Item $up -Force -ErrorAction SilentlyContinue }
    }
    if ($f.ModelDir -and (Test-Path -LiteralPath $f.ModelDir)) {
        if ($c.Pictures) { Remove-Item -LiteralPath $f.PicDir -Recurse -Force -ErrorAction SilentlyContinue }
        if ($c.Speech) { Remove-Item -LiteralPath $f.SpeechDir -Recurse -Force -ErrorAction SilentlyContinue }
        if ($c.Music) { Remove-Item -LiteralPath $f.MusicDir -Recurse -Force -ErrorAction SilentlyContinue }
        if ($c.Data) { Remove-Item -LiteralPath (Join-Path $f.ModelDir 'listening') -Recurse -Force -ErrorAction SilentlyContinue }   # it goes with the settings, as in the standard folder
        Remove-Item -LiteralPath (Join-Path $f.Hub '.locks') -Recurse -Force -ErrorAction SilentlyContinue
        foreach ($d in $f.Hub, $f.ModelDir) { if ((Test-Path -LiteralPath $d) -and -not (Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $d -Force -ErrorAction SilentlyContinue } }
        if (Test-Path -LiteralPath $f.ModelDir) { Say "The models you did not tick are kept in $($f.ModelDir)" }
    }
    Doing 'Removing Oakbloom and its Node.js...'
    $keep = @()
    if (-not $c.Data) { $keep += 'data', 'installed.json' }   # kept chats keep the record too
    if ($f.PicBytes -gt 0 -and -not $c.Pictures -and -not $f.ModelDir) { $keep += 'pictures' }
    if ($f.SpeechBytes -gt 0 -and -not $c.Speech -and -not $f.ModelDir) { $keep += 'speech' }
    if ($f.MusicBytes -gt 0 -and -not $c.Music -and -not $f.ModelDir) { $keep += 'music' }
    foreach ($item in Get-ChildItem $Root -Force -ErrorAction SilentlyContinue) {
        if ($keep -contains $item.Name) { continue }
        Remove-Item $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($c.Pictures -and -not (Test-Path -LiteralPath $f.PicDir)) { Say 'Deleted the picture models' }
    if ($c.Speech -and -not (Test-Path -LiteralPath $f.SpeechDir)) { Say 'Deleted the voice for sound files' }
    if ($c.Music -and -not (Test-Path -LiteralPath $f.MusicDir)) { Say 'Deleted the music models' }
    if ($c.Data) {
        if (-not (Get-ChildItem $Root -Force -ErrorAction SilentlyContinue)) { Remove-Item $Root -Force -ErrorAction SilentlyContinue }
        if (-not (Test-Path $DataDir)) { Say 'Deleted your chats, memory and settings' }
    }
    $left = @(Get-ChildItem $Root -Force -ErrorAction SilentlyContinue | Where-Object { $keep -notcontains $_.Name })
    if ($left.Count) { Problem "Some of Oakbloom's own files could not be removed (still in use?): $Root. Restart Windows and run the uninstaller again." }
    else { Say 'Removed Oakbloom, its Node.js and the logs' }

    # --- uninstall.log (2.30.1): what was chosen and what was done --------------------------------
    $log = @("Oakbloom AI uninstaller, $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $($sync.Mode)")
    $log += @($sync.Choices) + @($sync.Lines | ForEach-Object { "Done: $_" }) + @($problems | ForEach-Object { "Problem: $_" }) + ''
    $logFile = if ($c.Data) { Join-Path $env:TEMP 'oakbloom-uninstall.log' } else { Join-Path $DataDir 'uninstall.log' }
    try { [IO.File]::AppendAllText($logFile, ($log -join "`r`n") + "`r`n", $utf8); $sync.LogFile = $logFile } catch {}
    $sync.Problems = @($problems)
    $sync.Step = $sync.Steps
    $sync.Status = 'Done'
}

$sync = [hashtable]::Synchronized(@{ Status = ''; Step = 0; Steps = 1; Lines = (New-Object System.Collections.ArrayList); Problems = @(); LogFile = $null
                                     Choices = @(); Mode = ''; Console = $false; Error = $null })

# ================================================================================================
# 3a. Console (-Console) and quiet (-Yes) runs.
# ================================================================================================
if (-not $gui) {
    function Wrap([string]$t, [string]$first, [string]$rest) {
        $w = 100; try { $w = [Math]::Max(50, $Host.UI.RawUI.WindowSize.Width - 2) } catch {}
        $lines = @(); $line = $first
        foreach ($word in ($t -split ' ')) {
            if (($line.Length + $word.Length + 1) -gt $w -and $line.Trim().Length) { $lines += $line.TrimEnd(); $line = $rest }
            $line += $word + ' '
        }
        $lines += $line.TrimEnd(); return $lines
    }
    if (-not $Yes) {
        Write-Host ''
        Write-Host '  Uninstall Oakbloom AI' -ForegroundColor Green
        Write-Host '  ---------------------'
        Write-Host '  Checking what is on this computer...' -ForegroundColor DarkGray
    }
    $f = & $Scan $Root $sync
    $c = @{}
    $sync.Mode = if ($Yes) { 'run with -Yes (every default taken)' } else { 'answers typed in the console' }
    if (-not $Yes) {
        Write-Host "  Always removed: the app, its Node.js, its tools, the logs and the shortcuts ($(GB $f.AlwaysBytes)). Never removed: the Llama app."
        if (-not $f.HasRecord) { foreach ($l in (Wrap 'This Oakbloom was installed before version 2.20, so it cannot tell what it installed itself: anything marked "unknown" may have been on this computer before Oakbloom.' '      ' '      ')) { Write-Host $l -ForegroundColor DarkGray } }
    }
    $group = ''
    foreach ($ch in (Get-Choices $f)) {
        $ans = $ch.Default
        if ($ch.Key -eq 'Wsl' -and ($f.Distros -contains 'Oakbloom') -and -not $c.Distro) { $ans = $false }   # WSL only goes with the Oakbloom Linux computer
        if (-not $Yes) {
            if ($ch.Group -ne $group) { Write-Host ''; Write-Host "  $($ch.Group)"; $group = $ch.Group }
            if ($ch.Note) { foreach ($l in (Wrap $ch.Note '      ' '      ')) { Write-Host $l -ForegroundColor DarkGray } }
            if ($ch.Warn) { foreach ($l in (Wrap $ch.Warn '      ! ' '        ')) { Write-Host $l -ForegroundColor Yellow } }
            $a = Read-Host "  $($ch.Label)? $(if ($ans) { '[Y/n]' } else { '[y/N]' })"
            if (-not [string]::IsNullOrWhiteSpace($a)) { $a = $a.Trim().ToLower(); $ans = $a.StartsWith('y') -or $a.StartsWith('j') }
        }
        $c[$ch.Key] = [bool]$ans
        $sync.Choices += "$($ch.Label) -> $(if ($ans) { 'yes' } else { 'no' })$(if ([bool]$ans -eq [bool]$ch.Default) { ' (default)' } else { ' (changed)' })"
    }
    if (-not $Yes) {
        Write-Host ''
        $a = Read-Host '  Uninstall now? [Y/n]'
        if ($a -and -not ($a.Trim().ToLower().StartsWith('y') -or $a.Trim().ToLower().StartsWith('j'))) { Write-Host '  Nothing was changed.'; Start-Sleep 2; exit 0 }
        $sync.Console = $true
    }
    & $Work $f $c $sync
    if (-not $Yes) {
        Write-Host ''
        foreach ($p in $sync.Problems) { Write-Host "  ! $p" -ForegroundColor Yellow }
        if (-not @($sync.Problems).Count) { Write-Host '  Oakbloom AI is uninstalled.' -ForegroundColor Green } else { Write-Host '  Oakbloom AI is uninstalled, except for the points above.' -ForegroundColor Green }
        if (-not $c.Data) { Write-Host "  Your chats are kept in $($f.DataDir); installing Oakbloom again uses them." }
        if ($c.Wsl) { Write-Host '  Restart Windows to finish removing WSL.' }
        if ($sync.LogFile) { Write-Host "  What was chosen and done is written to $($sync.LogFile)" -ForegroundColor DarkGray }
        Read-Host '  Press Enter to close' | Out-Null
    }
    Remove-TempCopy
    exit 0
}

# ================================================================================================
# 3b. The window. Colours follow Windows' light or dark app mode (the Oakbloom window's colours).
# ================================================================================================
$dark = $false
try { $dark = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction Stop).AppsUseLightTheme -eq 0 } catch {}
$T = if ($dark) { @{ Bg = '#1b1a18'; Card = '#26251f'; Ink = '#ecebe6'; Quiet = '#a5a197'; Line = '#36342e'; Accent = '#7cc4a0'; OnAccent = '#10241a'; Warn = '#e3b341'; Bad = '#f2867f' } }
      else { @{ Bg = '#faf9f5'; Card = '#ffffff'; Ink = '#1f1e1b'; Quiet = '#6b675f'; Line = '#e3dfd4'; Accent = '#2f6b4f'; OnAccent = '#ffffff'; Warn = '#9a6700'; Bad = '#b3261e' } }

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Uninstall Oakbloom AI" Width="620" SizeToContent="Height" ResizeMode="CanMinimize" WindowStartupLocation="CenterScreen"
        Background="$($T.Bg)" Foreground="$($T.Ink)" FontFamily="Segoe UI" FontSize="13" UseLayoutRounding="True">
  <Window.Resources>
    <Style x:Key="Btn" TargetType="Button">
      <Setter Property="Foreground" Value="$($T.Ink)"/><Setter Property="Background" Value="Transparent"/><Setter Property="BorderBrush" Value="$($T.Line)"/>
      <Setter Property="FontWeight" Value="SemiBold"/><Setter Property="Padding" Value="18,7"/><Setter Property="Margin" Value="8,0,0,0"/><Setter Property="Cursor" Value="Hand"/>
      <Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template"><Setter.Value>
        <ControlTemplate TargetType="Button">
          <Border x:Name="b" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="1" CornerRadius="9" Padding="{TemplateBinding Padding}">
            <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.88"/></Trigger>
            <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="b" Property="BorderBrush" Value="$($T.Ink)"/></Trigger>
            <Trigger Property="IsEnabled" Value="False"><Setter TargetName="b" Property="Opacity" Value="0.45"/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value></Setter>
    </Style>
    <Style x:Key="Main" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="$($T.Accent)"/><Setter Property="Foreground" Value="$($T.OnAccent)"/><Setter Property="BorderBrush" Value="$($T.Accent)"/>
    </Style>
    <Style TargetType="CheckBox">
      <Setter Property="Foreground" Value="$($T.Ink)"/><Setter Property="Cursor" Value="Hand"/><Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template"><Setter.Value>
        <ControlTemplate TargetType="CheckBox">
          <Grid Background="Transparent">
            <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
            <Border x:Name="box" Width="18" Height="18" CornerRadius="4" BorderThickness="1.5" BorderBrush="$($T.Quiet)" Background="$($T.Card)" VerticalAlignment="Top" Margin="0,1,12,0">
              <Path x:Name="tick" Data="M 3.5 8.5 L 6.8 11.8 L 12.5 5" Stroke="$($T.OnAccent)" StrokeThickness="2" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round" Visibility="Collapsed"/>
            </Border>
            <ContentPresenter Grid.Column="1" VerticalAlignment="Top"/>
          </Grid>
          <ControlTemplate.Triggers>
            <Trigger Property="IsChecked" Value="True"><Setter TargetName="box" Property="Background" Value="$($T.Accent)"/><Setter TargetName="box" Property="BorderBrush" Value="$($T.Accent)"/><Setter TargetName="tick" Property="Visibility" Value="Visible"/></Trigger>
            <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="box" Property="BorderBrush" Value="$($T.Accent)"/></Trigger>
            <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="box" Property="BorderBrush" Value="$($T.Ink)"/></Trigger>
            <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.55"/></Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value></Setter>
    </Style>
  </Window.Resources>
  <Grid Margin="28,24,28,22">
    <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/></Grid.RowDefinitions>
    <StackPanel Grid.Row="0">
      <StackPanel Orientation="Horizontal">
        <Image x:Name="Logo" Width="30" Height="30" Margin="0,0,12,0" VerticalAlignment="Center"/>
        <TextBlock x:Name="Head" Text="Uninstall Oakbloom AI" FontSize="20" FontWeight="SemiBold" VerticalAlignment="Center"/>
      </StackPanel>
      <TextBlock x:Name="Intro" Margin="0,12,0,0" TextWrapping="Wrap" Foreground="$($T.Quiet)"
                 Text="Oakbloom, its own Node.js, the logs and the shortcuts are always removed. The Llama app is never touched."/>
    </StackPanel>
    <Border Grid.Row="1" Margin="0,18,0,0" Background="$($T.Card)" BorderBrush="$($T.Line)" BorderThickness="1" CornerRadius="12">
      <ScrollViewer MaxHeight="470" VerticalScrollBarVisibility="Auto" Padding="20,16,20,16">
        <StackPanel>
          <StackPanel x:Name="Checking">
            <TextBlock x:Name="CheckText" Text="Checking what is on this computer..." Foreground="$($T.Quiet)"/>
            <ProgressBar IsIndeterminate="True" Height="4" Margin="0,10,0,0" Foreground="$($T.Accent)" Background="$($T.Line)" BorderThickness="0"/>
          </StackPanel>
          <StackPanel x:Name="Options" Visibility="Collapsed"/>
          <StackPanel x:Name="Result" Visibility="Collapsed"/>
        </StackPanel>
      </ScrollViewer>
    </Border>
    <Grid Grid.Row="2" Margin="0,18,0,0" MinHeight="36">
      <StackPanel x:Name="Buttons" Orientation="Horizontal" HorizontalAlignment="Right">
        <Button x:Name="Cancel" Content="Cancel" Style="{StaticResource Btn}" IsCancel="True"/>
        <Button x:Name="Go" Content="Uninstall" Style="{StaticResource Main}" IsEnabled="False"/>
      </StackPanel>
      <StackPanel x:Name="Progress" Visibility="Collapsed" VerticalAlignment="Center">
        <TextBlock x:Name="ProgText" Text="Starting..." Foreground="$($T.Quiet)" TextTrimming="CharacterEllipsis"/>
        <ProgressBar x:Name="Bar" Height="6" Margin="0,8,0,0" Minimum="0" Maximum="1" Foreground="$($T.Accent)" Background="$($T.Line)" BorderThickness="0"/>
      </StackPanel>
    </Grid>
  </Grid>
</Window>
"@
$win = [Windows.Markup.XamlReader]::Parse($xaml)
$ui = @{}
foreach ($n in 'Logo', 'Head', 'Intro', 'Checking', 'CheckText', 'Options', 'Result', 'Buttons', 'Cancel', 'Go', 'Progress', 'ProgText', 'Bar') { $ui[$n] = $win.FindName($n) }
$conv = New-Object System.Windows.Media.BrushConverter
function Brush([string]$hex) { $conv.ConvertFromString($hex) }
function Th([double]$l, [double]$t, [double]$r, [double]$b) { New-Object System.Windows.Thickness($l, $t, $r, $b) }

# Icons: the copy made in Temp, the file next to this script (installed app or downloaded folder), or the installed
# app. Read from memory (2.32.2): loaded from a path, both the title bar icon and the logo stayed empty on a test PC.
$here = Split-Path $PSCommandPath
function Load-Image([string[]]$paths) {
    foreach ($p in $paths) {
        if (-not (Test-Path $p)) { continue }
        try {
            $img = New-Object System.Windows.Media.Imaging.BitmapImage
            $img.BeginInit(); $img.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
            $img.StreamSource = New-Object System.IO.MemoryStream (, [IO.File]::ReadAllBytes($p)); $img.EndInit(); $img.Freeze()
            return $img
        } catch {}
    }
    return $null
}
$png = Load-Image @((Join-Path $env:TEMP 'oakbloom-uninstall.png'), (Join-Path $here 'ui\icon.png'), (Join-Path $here 'core\ui\icon.png'), (Join-Path $Root 'app\ui\icon.png'))
if ($png) { $ui.Logo.Source = $png; $win.Icon = $png }
if (-not $ui.Logo.Source) { $ui.Logo.Visibility = 'Collapsed' }

# Two Windows calls, declared in memory (no compiled file is written):
# - its own taskbar identity (2.32.2): without it Windows groups the window under powershell.exe and shows
#   PowerShell's icon on the taskbar; with it the taskbar shows the window's own (Oakbloom) icon. Must be set
#   before the window gets its handle.
# - a dark title bar in dark mode (DwmSetWindowAttribute 20).
try {
    $asm = [Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly((New-Object Reflection.AssemblyName 'OakbloomNative'), [Reflection.Emit.AssemblyBuilderAccess]::Run)
    $tb = $asm.DefineDynamicModule('OakbloomNative').DefineType('OakbloomNative.Calls', 'Public, Class')
    $attrs = [Reflection.MethodAttributes]'Public, Static, PinvokeImpl'
    [void]$tb.DefinePInvokeMethod('SetCurrentProcessExplicitAppUserModelID', 'shell32.dll', $attrs, [Reflection.CallingConventions]::Standard,
        [int], [Type[]]@([string]), [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)
    [void]$tb.DefinePInvokeMethod('DwmSetWindowAttribute', 'dwmapi.dll', $attrs, [Reflection.CallingConventions]::Standard,
        [int], [Type[]]@([IntPtr], [int], [int].MakeByRefType(), [int]), [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Auto)
    $native = $tb.CreateType()
    try { [void]$native::SetCurrentProcessExplicitAppUserModelID('OakbloomAI.Uninstall') } catch {}
    if ($dark) {
        $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper $win).EnsureHandle()
        $one = 1; [void]$native::DwmSetWindowAttribute($hwnd, 20, [ref]$one, 4)
    }
} catch {}

function Text([string]$t, [string]$color, [double]$size, [bool]$bold, $margin) {
    $x = New-Object System.Windows.Controls.TextBlock
    $x.Text = $t; $x.TextWrapping = [System.Windows.TextWrapping]::Wrap; $x.FontSize = $size
    $x.FontWeight = if ($bold) { [System.Windows.FontWeights]::SemiBold } else { [System.Windows.FontWeights]::Normal }
    if ($margin) { $x.Margin = $margin }
    if ($color) { $x.Foreground = Brush $color }
    return $x
}

$state = @{ Phase = 'scan'; F = $null; C = @{}; Boxes = @{}; Choices = @(); Job = $null; Ps = $null }
$runspace = [runspacefactory]::CreateRunspace(); $runspace.Open()
function Start-Background($script, [object[]]$argv) {
    $ps = [powershell]::Create(); $ps.Runspace = $runspace
    [void]$ps.AddScript($script.ToString())
    foreach ($a in $argv) { [void]$ps.AddArgument($a) }
    $state.Ps = $ps; $state.Job = $ps.BeginInvoke()
}

function Show-Options($f) {
    $ui.Checking.Visibility = 'Collapsed'; $ui.Options.Visibility = 'Visible'
    $intro = "Oakbloom, its own Node.js, its tools, the logs and the shortcuts are always removed ($(GB $f.AlwaysBytes)). The Llama app is never touched. Choose what else to remove."
    if (-not $f.HasRecord) { $intro += ' This Oakbloom was installed before version 2.20, so it cannot tell what it installed itself.' }
    $ui.Intro.Text = $intro
    $state.Choices = @(Get-Choices $f)
    $group = ''; $first = $true
    foreach ($ch in $state.Choices) {
        if ($ch.Group -ne $group) {
            [void]$ui.Options.Children.Add((Text $ch.Group.ToUpper() $T.Quiet 11.5 $true (Th 0 $(if ($first) { 0 } else { 16 }) 0 8)))
            $group = $ch.Group; $first = $false
        }
        $cb = New-Object System.Windows.Controls.CheckBox
        $cb.IsChecked = [bool]$ch.Default; $cb.Margin = Th 0 4 0 8
        $body = New-Object System.Windows.Controls.StackPanel
        [void]$body.Children.Add((Text $ch.Label $T.Ink 13 $true $null))
        if ($ch.Note) { [void]$body.Children.Add((Text $ch.Note $T.Quiet 12 $false (Th 0 2 0 0))) }
        if ($ch.Warn) { [void]$body.Children.Add((Text $ch.Warn $T.Warn 12 $false (Th 0 2 0 0))) }
        $cb.Content = $body
        [System.Windows.Automation.AutomationProperties]::SetName($cb, $ch.Label)   # 2.34.2: screen readers said only "check box"
        [void]$ui.Options.Children.Add($cb)
        $state.Boxes[$ch.Key] = $cb
    }
    if (-not $state.Choices.Count) { [void]$ui.Options.Children.Add((Text 'Nothing else from Oakbloom is on this computer.' $T.Quiet 13 $false $null)) }
    # WSL can only go together with the Oakbloom Linux computer (removing WSL alone would break it).
    if ($state.Boxes.Wsl -and $state.Boxes.Distro) {
        $link = { if (-not $state.Boxes.Distro.IsChecked) { $state.Boxes.Wsl.IsChecked = $false; $state.Boxes.Wsl.IsEnabled = $false } else { $state.Boxes.Wsl.IsEnabled = $true } }
        $state.Boxes.Distro.Add_Checked($link); $state.Boxes.Distro.Add_Unchecked($link); & $link
    }
    # Focus on Cancel (2.32.4): a stray Enter must never uninstall.
    $ui.Go.IsEnabled = $true; [void]$ui.Cancel.Focus()
}

function Show-Result {
    $f = $state.F; $p = @($sync.Problems)
    $ui.Options.Visibility = 'Collapsed'; $ui.Result.Visibility = 'Visible'
    $ui.Head.Text = if ($p.Count) { 'Uninstalled, except for the points below' } else { 'Oakbloom AI is uninstalled' }
    $ui.Intro.Text = if ($state.C.Data) { 'Everything you chose is removed.' } else { "Your chats are kept in $($f.DataDir). Installing Oakbloom again uses them." }
    foreach ($t in $p) { [void]$ui.Result.Children.Add((Text $t $T.Warn 13 $true (Th 0 0 0 8))) }
    foreach ($t in $sync.Lines) { [void]$ui.Result.Children.Add((Text $t $T.Ink 13 $false (Th 0 0 0 4))) }
    if ($state.C.Wsl) { [void]$ui.Result.Children.Add((Text 'Restart Windows to finish removing WSL.' $T.Warn 13 $true (Th 0 6 0 0))) }
    if ($sync.LogFile) {
        $x = Text '' $T.Quiet 12 $false (Th 0 10 0 0)
        $x.Inlines.Add('What was chosen and done is written to ')
        $a = New-Object System.Windows.Documents.Hyperlink (New-Object System.Windows.Documents.Run $sync.LogFile)
        $a.Foreground = Brush $T.Accent
        $logPath = $sync.LogFile
        $a.Add_Click({ Start-Process notepad.exe -ArgumentList "`"$logPath`"" }.GetNewClosure())
        $x.Inlines.Add($a)
        [void]$ui.Result.Children.Add($x)
    }
    # Close takes the place of the progress bar.
    $ui.Progress.Visibility = 'Collapsed'; $ui.Buttons.Visibility = 'Visible'
    $ui.Go.Visibility = 'Collapsed'; $ui.Cancel.Content = 'Close'; $ui.Cancel.Style = $win.Resources['Main']; [void]$ui.Cancel.Focus()
}

$ui.Cancel.Add_Click({ $win.Close() })
$ui.Go.Add_Click({
    $c = @{}; $sync.Choices = @()
    foreach ($ch in $state.Choices) {
        $v = [bool]$state.Boxes[$ch.Key].IsChecked
        $c[$ch.Key] = $v
        $sync.Choices += "$($ch.Label) -> $(if ($v) { 'yes' } else { 'no' })$(if ($v -eq [bool]$ch.Default) { ' (default)' } else { ' (changed)' })"
        $state.Boxes[$ch.Key].IsEnabled = $false
    }
    $state.C = $c
    $sync.Mode = 'choices made in the uninstall window'
    # The progress bar takes the place of the buttons.
    $ui.Buttons.Visibility = 'Collapsed'; $ui.Progress.Visibility = 'Visible'
    $ui.Head.Text = 'Uninstalling Oakbloom AI'
    $state.Phase = 'work'
    Start-Background $Work @($state.F, $c, $sync)
})
# No closing halfway through removing things.
$win.Add_Closing({ param($s, $e) if ($state.Phase -eq 'work') { $e.Cancel = $true } })

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(150)
$timer.Add_Tick({
    if ($state.Phase -eq 'scan') {
        if ($sync.Status) { $ui.CheckText.Text = $sync.Status }
        if ($state.Job -and $state.Job.IsCompleted) {
            try { $out = $state.Ps.EndInvoke($state.Job); if ($out.Count) { $state.F = $out[$out.Count - 1].psobject.BaseObject } } catch { $sync.Error = $_.Exception.Message }
            $state.Ps.Dispose(); $state.Job = $null
            if ($state.F -is [hashtable]) { $state.Phase = 'choose'; Show-Options $state.F }
            else { $state.Phase = 'failed'; $ui.CheckText.Text = "Could not check what is on this computer: $($sync.Error)"; $ui.CheckText.Foreground = Brush $T.Bad }
        }
    } elseif ($state.Phase -eq 'work') {
        if ($sync.Status) { $ui.ProgText.Text = $sync.Status }
        $ui.Bar.Value = [Math]::Min(1, $sync.Step / [Math]::Max(1, $sync.Steps))
        if ($state.Job -and $state.Job.IsCompleted) {
            try { [void]$state.Ps.EndInvoke($state.Job) } catch { $sync.Problems = @($sync.Problems) + "Something went wrong: $($_.Exception.Message)" }
            $state.Ps.Dispose(); $state.Job = $null
            $state.Phase = 'done'; Show-Result
        }
    }
})
# 2.65: open in front of the Oakbloom window that started it (it could open behind it), then behave as a normal window.
$win.Add_SourceInitialized({ $win.Topmost = $true })
$win.Add_ContentRendered({ $win.Activate() | Out-Null; $win.Topmost = $false })
$win.Add_ContentRendered({ if ($state.Phase -eq 'scan' -and -not $state.Job) { Start-Background $Scan @($Root, $sync); $timer.Start() } })
[void]$win.ShowDialog()
$timer.Stop(); $runspace.Close()
Remove-TempCopy
