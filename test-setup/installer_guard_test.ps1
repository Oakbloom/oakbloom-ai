# Runs a built OakbloomSetup-<version>.exe silently, twice, and reads whether the Oakbloom Core it starts has Windows'
# RedirectionGuard on (2.161.1: with it on, uv cannot open its own Python folder: "os error 448").
#   1. with /REDIRECTIONGUARD: the Core must have it (shows that this test can see the fault)
#   2. as built: the Core must not have it
# It really installs Oakbloom for the current user: only for a throwaway Windows (GitHub Actions).
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'This installs Oakbloom for real; it only runs in GitHub Actions.' }

Add-Type -Namespace Oak -Name Guard -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)]
public static extern bool GetProcessMitigationPolicy(IntPtr process, int policy, out uint flags, UIntPtr size);
'@
$Root = Join-Path $env:LOCALAPPDATA 'Oakbloom2'

function Get-CoreGuard([string[]]$more) {
    $p = Start-Process $Setup -ArgumentList (@('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') + $more) -PassThru
    if (-not $p.WaitForExit(300000)) { throw 'The setup program did not end within 5 minutes.' }
    if ($p.ExitCode -ne 0) { throw "The setup program ended with code $($p.ExitCode)." }
    $core = Get-Process -Id ([int](Get-Content (Join-Path $Root 'core.pid')))
    if ($core.ProcessName -ne 'node') { throw "core.pid names $($core.ProcessName), not node." }
    $flags = [uint32]0
    if (-not [Oak.Guard]::GetProcessMitigationPolicy($core.Handle, 16, [ref]$flags, [UIntPtr][uint32]4)) {   # 16 = ProcessRedirectionTrustPolicy
        throw "Windows did not tell (error $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))."
    }
    & (Join-Path $Root 'app\stop.ps1') | Out-Null
    return [bool]($flags -band 1)                                                                     # EnforceRedirectionTrust
}

$forced = Get-CoreGuard @('/REDIRECTIONGUARD')
$built  = Get-CoreGuard @()
Write-Host "::notice::RedirectionGuard in Oakbloom Core: forced on = $forced, as built = $built"
if (-not $forced) { Write-Host '::error::The guard was not seen even when forced on, so this test proves nothing.'; exit 1 }
if ($built) { Write-Host '::error::The setup program hands RedirectionGuard on to Oakbloom (os error 448).'; exit 1 }
