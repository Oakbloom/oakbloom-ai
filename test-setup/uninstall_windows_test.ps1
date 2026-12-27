# The Windows uninstaller and stop.ps1 for real, on a made-up Oakbloom in a temporary folder. Your own Oakbloom, its
# shortcuts, its entry in Settings > Apps, your models, CUDA and WSL are not touched: the copy that runs here has those
# places replaced, and the test stops before anything runs if one of them could not be replaced.
#   powershell -NoProfile -ExecutionPolicy Bypass -File test-setup\uninstall_windows_test.ps1
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$script:bad = 0
function Check($ok, [string]$what) { if ($ok) { "ok    $what" } else { "FAIL  $what"; $script:bad++ } }

# 1. Every script can be read by this PowerShell.
foreach ($f in Get-ChildItem (Join-Path $repo 'app'), (Join-Path $repo 'install') -Recurse -Filter *.ps1) {
    $err = $null; [void][Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$null, [ref]$err)
    Check (-not $err.Count) "$($f.Name) has no syntax errors $(($err | ForEach-Object { $_.Message }) -join '; ')"
}

# 2. A home of its own, with a space in its name.
$T = Join-Path $env:LOCALAPPDATA "Temp\oak uninstall $PID"   # not %TEMP%: that may be a short name (ANNASM~1), which no program path matches
$keep = @{ LOCALAPPDATA = $env:LOCALAPPDATA; USERPROFILE = $env:USERPROFILE; TEMP = $env:TEMP }
$text = [IO.File]::ReadAllText((Join-Path $repo 'app\uninstall.ps1'))
function Swap([string]$from, [string]$to) {
    if (-not $script:text.Contains($from)) { throw "uninstall.ps1 has changed: '$from' is not there, so this test cannot run safely" }
    $script:text = $script:text.Replace($from, $to)
}
Swap "'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\OakbloomAI'" "'HKCU:\Software\OakbloomUninstallTest'"
Swap "[Environment]::GetFolderPath('Desktop')" "'$T\Desktop'"
Swap "[Environment]::GetFolderPath('Programs')" "'$T\Programs'"
Swap "[Environment]::GetFolderPath('MyDocuments')" "'$T\Documents'"
Swap 'wsl.exe --unregister' 'cmd.exe /c rem'
Swap 'Start-Process wsl.exe' 'cmd.exe /c rem'
Swap 'Start-Process winget.exe' 'cmd.exe /c rem'

function Make-Home {
    if (Test-Path -LiteralPath $T) { Remove-Item -LiteralPath $T -Recurse -Force }
    $r = "$T\Oakbloom2"
    foreach ($d in "$r\app\core", "$r\node", "$r\logs", "$r\data\images", "$r\data\drafters", "$r\pictures\models", "$r\pictures\engine", "$r\speech\models", "$r\tools\uv", "$r\listen", "$r\app.previous", "$T\Desktop", "$T\Programs", "$T\Documents\Oakbloom\Workspace", "$T\Temp", "$T\Microsoft\WindowsApps") { [void][IO.Directory]::CreateDirectory($d) }
    foreach ($m in 'unsloth--Qwen4-35B-A3B-GGUF', 'ggml-org--gemma-4-E4B-it-GGUF', 'someone--Else-GGUF') { [void][IO.Directory]::CreateDirectory("$T\.cache\huggingface\hub\models--$m"); [IO.File]::WriteAllText("$T\.cache\huggingface\hub\models--$m\file.gguf", 'x' * 2000) }
    foreach ($p in "$r\app\core\core.js", "$r\logs\core.log", "$r\data\oakbloom.db", "$r\pictures\models\a.gguf", "$r\pictures\engine\sd.txt", "$r\speech\models\b.gguf", "$r\tools\uv\uv.txt", "$r\listen\l.txt", "$T\Documents\Oakbloom\Workspace\mine.txt", "$T\Microsoft\WindowsApps\llama.exe") { [IO.File]::WriteAllText($p, 'x' * 100) }
    [IO.File]::WriteAllText("$r\installed.json", '{"items":{"engine":{"by":"oakbloom"}},"models":["unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M"]}')
    [IO.File]::WriteAllText("$r\data\settings.json", '{"model": "unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M","x":1}')
    [IO.File]::WriteAllText("$r\data\models.ini", "[*]`r`nfit-ctx = 1`r`n`r`n; added by Oakbloom setup`r`n[unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M]`r`nctx-size = 1`r`n`r`n[other/M:Q4]`r`ntemp = 1`r`n")
    $sh = New-Object -ComObject WScript.Shell
    $l = $sh.CreateShortcut("$T\Desktop\Oakbloom AI.lnk"); $l.TargetPath = "$r\app\start.cmd"; $l.WorkingDirectory = "$r\app"; $l.Save()
    $l = $sh.CreateShortcut("$T\Desktop\Other.lnk"); $l.TargetPath = "$env:SystemRoot\notepad.exe"; $l.Save()
    [void](New-Item 'HKCU:\Software\OakbloomUninstallTest' -Force)
    return $r
}
# A program that runs from Oakbloom's folder, and one that does not (both are ours: copies of ping.exe).
function Start-Pings([string]$r) {
    Copy-Item "$env:SystemRoot\System32\ping.exe" "$r\pictures\engine\sd-cli.exe"; Copy-Item "$env:SystemRoot\System32\ping.exe" "$T\outside.exe"
    foreach ($e in "$r\pictures\engine\sd-cli.exe", "$T\outside.exe") { Start-Process $e -ArgumentList '-n 120 127.0.0.1' -WindowStyle Hidden -PassThru }
}
# The parts of the real script, without its window: what is there, the choices, the work.
function Run-Uninstall([hashtable]$choose) {
    $err = $null; $ast = [Management.Automation.Language.Parser]::ParseInput($script:text, [ref]$null, [ref]$err)
    $part = { param($name) ($ast.FindAll({ param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq $name }, $false) | Select-Object -First 1).Extent.Text }
    $funcs = $ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and @('GB', 'Count', 'Get-Choices') -contains $n.Name }, $false) | ForEach-Object { $_.Extent.Text }
    $ErrorActionPreference = 'Continue'; $gui = $false; $Root = "$T\Oakbloom2"
    . ([scriptblock]::Create((@((& $part '$Scan'), (& $part '$Work'), (& $part '$originText'), (& $part '$arrow'), (& $part '$sync')) + $funcs) -join "`r`n"))
    $f = & $Scan $Root $sync
    $offers = @(Get-Choices $f | ForEach-Object { $_.Key }); $any = @(Get-Choices $f | Where-Object { $_.Default }).Count
    & $Work $f $choose $sync
    return @{ Offers = $offers; Ticked = $any; Problems = @($sync.Problems); Lines = @($sync.Lines) }
}

$pings = @()
try {
    $env:LOCALAPPDATA = $T; $env:USERPROFILE = $T; [void][IO.Directory]::CreateDirectory("$T\Temp"); $env:TEMP = "$T\Temp"

    # Nothing ticked: the app goes, everything asked about stays.
    $r = Make-Home; $pings = @(Start-Pings $r); $u = Run-Uninstall @{}
    foreach ($k in 'Data', 'Ws', 'OwnModels', 'Pictures', 'Speech', 'OtherModels', 'Engine') { Check ($u.Offers -contains $k) "offers $k" }
    Check ($u.Ticked -eq 0) 'nothing is ticked at first'
    Check (-not $u.Problems.Count) "no problems $($u.Problems -join '; ')"
    $left = (Get-ChildItem $r | ForEach-Object { $_.Name } | Sort-Object) -join ','
    Check ($left -eq 'data,installed.json,pictures,speech') "only what was kept is left ($left)"
    Check (Test-Path "$r\pictures\models\a.gguf") 'the picture models are kept'
    Check ((Test-Path "$T\Documents\Oakbloom\Workspace\mine.txt") -and (Test-Path "$T\Microsoft\WindowsApps\llama.exe")) 'the workspace and the engine are kept'
    Check (-not (Test-Path "$T\Desktop\Oakbloom AI.lnk") -and (Test-Path "$T\Desktop\Other.lnk")) 'only the Oakbloom shortcut is gone'
    Check (-not (Test-Path 'HKCU:\Software\OakbloomUninstallTest')) 'the entry in Settings > Apps is gone'
    Check ($pings[0].HasExited -and -not $pings[1].HasExited) 'a program in Oakbloom''s folder is stopped, one outside is not'
    $pings | Where-Object { -not $_.HasExited } | ForEach-Object { $_.Kill(); $_.WaitForExit() }

    # The downloaded model only: its settings go with it.
    $r = Make-Home; $u = Run-Uninstall @{ OwnModels = $true }
    $hub = "$T\.cache\huggingface\hub"
    Check (-not (Test-Path "$hub\models--unsloth--Qwen4-35B-A3B-GGUF") -and (Test-Path "$hub\models--ggml-org--gemma-4-E4B-it-GGUF")) 'only the ticked model is gone'
    $ini = [IO.File]::ReadAllText("$r\data\models.ini"); Check (-not $ini.Contains('Qwen4') -and $ini.Contains('[other/M:Q4]') -and $ini.Contains('[*]')) 'its settings are gone, the others stay'
    Check ([IO.File]::ReadAllText("$r\data\settings.json").Contains('"model": ""')) 'it is no longer the chosen model'

    # Everything.
    $r = Make-Home; $u = Run-Uninstall @{ Data = $true; Ws = $true; OwnModels = $true; OtherModels = $true; Pictures = $true; Speech = $true; Engine = $true }
    Check (-not (Test-Path $r) -and -not (Test-Path "$T\Documents\Oakbloom\Workspace") -and -not (Test-Path "$T\Microsoft\WindowsApps\llama.exe")) "nothing of Oakbloom is left $($u.Problems -join '; ')"
    Check (Test-Path "$hub\models--someone--Else-GGUF") 'a model Oakbloom does not know is left alone'

    # 2.163: the models are in a folder of their own on another disk.
    $mf = "$T\Disk\Oakbloom Models"
    function Make-Chosen {   # Make-Home clears the disk too, so its folders are made again each time
        $r = Make-Home
        foreach ($d in 'chat\models--unsloth--Qwen4-35B-A3B-GGUF', 'chat\.locks', 'pictures', 'speech', 'listening', 'guess-ahead') { [void][IO.Directory]::CreateDirectory("$mf\$d"); [IO.File]::WriteAllText("$mf\$d\f.gguf", 'x' * 100) }
        [IO.File]::WriteAllText("$r\data\settings.json", (@{ model = ''; modelsFolder = $mf } | ConvertTo-Json))
        return $r
    }
    $r = Make-Chosen
    $u = Run-Uninstall @{ OwnModels = $true }
    Check (-not (Test-Path "$mf\chat") -and -not (Test-Path "$mf\guess-ahead") -and (Test-Path "$mf\pictures\f.gguf") -and (Test-Path "$mf\listening\f.gguf")) 'chosen folder: only the ticked models are gone'
    Check (Test-Path "$hub\models--unsloth--Qwen4-35B-A3B-GGUF") 'chosen folder: the shared folder is left alone'
    $r = Make-Chosen
    $u = Run-Uninstall @{ Data = $true; OwnModels = $true; Pictures = $true; Speech = $true }
    Check (-not (Test-Path $mf) -and (Test-Path "$T\Disk")) "chosen folder: everything ticked, it is gone $($u.Problems -join '; ')"

    # stop.ps1
    $r = Make-Home; $pings = @(Start-Pings $r)
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo 'app\stop.ps1') | Out-Null
    Start-Sleep 1; Check ($pings[0].HasExited -and -not $pings[1].HasExited) 'stop.ps1 stops what runs from Oakbloom''s folder, nothing else'
} finally {
    $pings | Where-Object { -not $_.HasExited } | ForEach-Object { $_.Kill(); $_.WaitForExit() }
    foreach ($k in $keep.Keys) { Set-Item "Env:$k" $keep[$k] }
    Remove-Item 'HKCU:\Software\OakbloomUninstallTest' -Recurse -Force -ErrorAction SilentlyContinue
    Set-Location $repo
    if (Test-Path -LiteralPath $T) { Remove-Item -LiteralPath $T -Recurse -Force }
}
if ($script:bad) { "$($script:bad) failed"; exit 1 }
'all passed'
