# 2.161.2: sets Python up as a normal (not administrator) Windows user with Windows' RedirectionGuard on, the way an
# Oakbloom started by the older setup program runs ("os error 448"). guarded_python_test.js does the checks.
# It makes a Windows user: only for a throwaway Windows (GitHub Actions).
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'This makes a Windows user; it only runs in GitHub Actions.' }

$work = 'C:\oak-guard-test'
New-Item -ItemType Directory -Force $work | Out-Null
Copy-Item (Join-Path $PSScriptRoot '..\app\core') "$work\core" -Recurse
Copy-Item (Join-Path $PSScriptRoot 'guarded_python_test.js') $work
Copy-Item (Get-Command node.exe).Source "$work\node.exe"
icacls $work /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q | Out-Null

@'
Add-Type -Namespace Oak -Name Guard -MemberDefinition '[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetProcessMitigationPolicy(int policy, ref uint flags, UIntPtr size);'
$env:UV_PYTHON_INSTALL_DIR = $null
Set-Location C:\oak-guard-test
$on = [uint32]1
if (-not [Oak.Guard]::SetProcessMitigationPolicy(16, [ref]$on, [UIntPtr][uint32]4)) { 'FAILED: the guard could not be turned on' | Set-Content result.txt; exit 1 }
cmd.exe /c "node.exe guarded_python_test.js > result.txt 2>&1"
exit $LASTEXITCODE
'@ | Set-Content "$work\run.ps1"

$plain = 'Oak-' + [guid]::NewGuid().ToString('N').Substring(0, 16) + '!9'
$pw = ConvertTo-SecureString $plain -AsPlainText -Force
New-LocalUser 'oaktest' -Password $pw | Out-Null
Add-LocalGroupMember -SID 'S-1-5-32-545' -Member 'oaktest' -ErrorAction SilentlyContinue
$cred = New-Object pscredential "$env:COMPUTERNAME\oaktest", $pw
$p = Start-Process powershell.exe -Credential $cred -LoadUserProfile -WorkingDirectory $work -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $work\run.ps1"
$null = $p.Handle
if (-not $p.WaitForExit(480000)) { $p.Kill(); Get-Content "$work\result.txt" -ErrorAction SilentlyContinue; throw 'Not done within 8 minutes.' }
$out = @(Get-Content "$work\result.txt" -ErrorAction SilentlyContinue)
$out
foreach ($l in $out | Select-Object -Last 8) { Write-Host "::notice::$l" }
if ($p.ExitCode -ne 0 -or -not ($out -match '^PASSED')) { Write-Host "::error::Failed (code $($p.ExitCode))"; exit 1 }
