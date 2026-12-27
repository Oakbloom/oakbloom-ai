# Oakbloom AI - stops Oakbloom Core. Your chats are kept.
$Root = Join-Path $env:LOCALAPPDATA 'Oakbloom2'
$PidFile = Join-Path $Root 'core.pid'
$stopped = $false
if (Test-Path $PidFile) {
    $id = Get-Content $PidFile -ErrorAction SilentlyContinue
    if ($id) {
        $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
        if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force; $stopped = $true }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}
# The engine (llama.exe and the model processes it started) and the voice stop with Oakbloom.
foreach ($name in 'engine.pid', 'listener.pid', 'voice.pid') {
    $EnginePid = Join-Path $Root $name
    if (Test-Path $EnginePid) {
        $id = Get-Content $EnginePid -ErrorAction SilentlyContinue
        if ($id) {
            $p = Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
            if ($p -and $p.ProcessName -eq 'llama') { & taskkill.exe /PID $p.Id /T /F | Out-Null; $stopped = $true }
        }
        Remove-Item $EnginePid -Force -ErrorAction SilentlyContinue
    }
}
# Whatever else runs from Oakbloom's own folder: a picture, video or sound being made, listening, CadQuery.
$own = $Root + '\'
foreach ($p in @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.ProcessName -ne 'node' -and $_.Path.StartsWith($own, [StringComparison]::OrdinalIgnoreCase) })) { & taskkill.exe /PID $p.Id /T /F 2>$null | Out-Null }
Remove-Item (Join-Path $Root 'core.key') -Force -ErrorAction SilentlyContinue
if ($stopped) { Write-Host 'Oakbloom stopped. Your chats are saved.' -ForegroundColor Green } else { Write-Host 'Oakbloom was not running.' }
Start-Sleep -Seconds 3
