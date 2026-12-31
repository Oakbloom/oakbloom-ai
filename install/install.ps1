# Oakbloom AI - one-line installer for Windows (2.29).
#
#   irm https://raw.githubusercontent.com/oakbloom/oakbloom-ai/main/install/install.ps1 | iex
#
# Why a pasted line instead of a downloaded zip: files unpacked from a downloaded zip carry Windows' "downloaded
# from the internet" mark, and Smart App Control blocks marked .cmd and .ps1 files with no way to run them anyway.
# Nothing this script fetches gets that mark. Oakbloom ships no programs of its own: it runs the official, signed
# Node.js and the llama engine signed by Hugging Face, both checked by start.ps1.
#
# What it does: finds the newest Oakbloom release on GitHub, downloads oakbloom-<version>.zip, checks it against
# the SHA-256 checksum GitHub reports for it, unpacks it into a temporary folder and runs its start.ps1, which
# installs Oakbloom into %LOCALAPPDATA%\Oakbloom2 (no admin rights) and opens the window. The temporary folder is
# removed afterwards, and the window stays in the folder it was in. Read it before running it: https://github.com/oakbloom/oakbloom-ai/blob/main/install/install.ps1

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    $repo = if ($env:OAKBLOOM_REPO) { $env:OAKBLOOM_REPO } else { 'oakbloom/oakbloom-ai' }
    $api  = if ($env:OAKBLOOM_API)  { $env:OAKBLOOM_API.TrimEnd('/') } else { 'https://api.github.com' }
    $headers = @{ 'User-Agent' = 'Oakbloom-installer'; 'Accept' = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' }

    function Say([string]$t) { Write-Host "==> $t" -ForegroundColor Green }
    function Stop-Install([string]$t) {
        Write-Host ''; Write-Host "    x $t" -ForegroundColor Red
        Write-Host '    Nothing was installed. Another way: download the zip from' ; Write-Host "    https://github.com/$repo/releases"
        throw 'Oakbloom was not installed.'
    }

    if ([Environment]::OSVersion.Platform -ne 'Win32NT') { Stop-Install 'This installer is for Windows.' }
    if (-not [Environment]::Is64BitOperatingSystem) { Stop-Install 'Oakbloom needs 64-bit Windows.' }

    Say 'Looking for the newest Oakbloom on GitHub'
    try { $releases = Invoke-RestMethod -UseBasicParsing -Headers $headers -Uri "$api/repos/$repo/releases?per_page=10" }
    catch { Stop-Install "Could not reach GitHub ($($_.Exception.Message))." }
    $best = $null
    foreach ($rel in @($releases)) {
        if ($rel.draft -or $rel.prerelease) { continue }
        foreach ($a in @($rel.assets)) {
            $m = [regex]::Match([string]$a.name, '^oakbloom-(\d+\.\d+\.\d+)\.zip$')
            if (-not $m.Success) { continue }
            $v = [version]$m.Groups[1].Value
            if (-not $best -or $v -gt $best.Version) { $best = [pscustomobject]@{ Version = $v; Asset = $a } }
        }
    }
    if (-not $best) { Stop-Install 'GitHub has no Oakbloom release to install yet.' }
    $digest = [string]$best.Asset.digest
    if ($digest -notmatch '^sha256:[0-9a-fA-F]{64}$') { Stop-Install 'GitHub reported no checksum for the release file, so it cannot be checked.' }
    $want = $digest.Substring(7).ToLowerInvariant()
    $sizeMb = [math]::Round($best.Asset.size / 1MB, 1)

    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('oakbloom-install-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
        $zip = Join-Path $tmp $best.Asset.name
        Say "Downloading Oakbloom $($best.Version) ($sizeMb MB)"
        try { Invoke-WebRequest -UseBasicParsing -Headers @{ 'User-Agent' = 'Oakbloom-installer' } -Uri $best.Asset.browser_download_url -OutFile $zip }
        catch { Stop-Install "The download failed ($($_.Exception.Message))." }
        $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
        if ($got -ne $want) { Stop-Install 'The downloaded file does not match its checksum on GitHub.' }
        Write-Host '    Checksum matches.'

        $dir = Join-Path $tmp 'x'
        Expand-Archive -LiteralPath $zip -DestinationPath $dir
        $start = Get-ChildItem -LiteralPath $dir -Recurse -Filter 'start.ps1' | Where-Object { Test-Path (Join-Path $_.DirectoryName 'core\core.js') } | Select-Object -First 1
        if (-not $start) { Stop-Install 'The release file does not look like Oakbloom (no start.ps1).' }
        Get-ChildItem -LiteralPath $dir -Recurse -File | Unblock-File

        Say 'Starting the Oakbloom setup'
        $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        & $ps -NoProfile -ExecutionPolicy Bypass -File $start.FullName
        if ($LASTEXITCODE -ne 0) { throw "Oakbloom's setup stopped (exit code $LASTEXITCODE). Its messages are above." }
    } finally {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Host ''
    Say 'Oakbloom is installed. You can close this window.'
}
