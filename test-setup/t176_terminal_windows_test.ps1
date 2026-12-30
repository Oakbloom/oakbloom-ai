# 2.176 the "oakbloom" command in a real Windows console: installs this checkout with start.ps1, types into the console like
# a person and reads what stands on its screen. Only on a throwaway Windows (GitHub's): it makes shortcuts and removes them.
#   powershell -NoProfile -ExecutionPolicy Bypass -File test-setup\t176_terminal_windows_test.ps1
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { 'Only on a throwaway Windows: skipped'; exit 0 }
$repo = Split-Path $PSScriptRoot
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Con {
  [StructLayout(LayoutKind.Explicit, CharSet=CharSet.Unicode)] struct REC { [FieldOffset(0)] public short Type; [FieldOffset(4)] public int Down; [FieldOffset(8)] public short Rep; [FieldOffset(10)] public short Vk; [FieldOffset(12)] public short Sc; [FieldOffset(14)] public char Ch; [FieldOffset(16)] public int Ctl; }
  [StructLayout(LayoutKind.Sequential)] struct INFO { public short W, H, X, Y; public short At; public short L, T, R, B; public short MW, MH; }
  [DllImport("kernel32")] static extern bool FreeConsole();
  [DllImport("kernel32", SetLastError=true)] static extern bool AttachConsole(int pid);
  [DllImport("kernel32", CharSet=CharSet.Unicode)] static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr x, uint c, uint f, IntPtr t);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32", CharSet=CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr h, REC[] r, int n, out int w);
  [DllImport("kernel32", CharSet=CharSet.Unicode)] static extern bool ReadConsoleOutputCharacterW(IntPtr h, StringBuilder s, int n, int at, out int r);
  [DllImport("kernel32")] static extern bool GetConsoleScreenBufferInfo(IntPtr h, out INFO i);
  static IntPtr Open(string n) { return CreateFileW(n, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }
  static T With<T>(int pid, Func<T> f) { FreeConsole(); if (!AttachConsole(pid)) return default(T); try { return f(); } finally { FreeConsole(); } }
  public static string Screen(int pid) { return With(pid, () => { IntPtr h = Open("CONOUT$"); try { INFO i; GetConsoleScreenBufferInfo(h, out i); var all = new StringBuilder(); for (int y = 0; y <= i.Y; y++) { var s = new StringBuilder(i.W + 1); int r; ReadConsoleOutputCharacterW(h, s, i.W, y << 16, out r); all.Append(s.ToString(0, Math.Min(s.Length, r)).TrimEnd()).Append('\n'); } return all.ToString(); } finally { CloseHandle(h); } }) ?? ""; }
  public static void Type(int pid, string t) { With(pid, () => { IntPtr h = Open("CONIN$"); try { var r = new REC[t.Length * 2]; for (int k = 0; k < r.Length; k++) { char c = t[k / 2]; r[k].Type = 1; r[k].Down = k % 2 == 0 ? 1 : 0; r[k].Rep = 1; r[k].Ch = c; r[k].Vk = c == '\r' ? (short)13 : c == 3 ? (short)67 : (short)0; r[k].Ctl = c == 3 ? 8 : 0; } int w; return WriteConsoleInputW(h, r, r.Length, out w); } finally { CloseHandle(h); } }); }
}
'@
$T = Join-Path $env:USERPROFILE 'oak code 176'; $env:LOCALAPPDATA = "$T\Local"; [void][IO.Directory]::CreateDirectory("$T\Local\Microsoft\WindowsApps"); [void][IO.Directory]::CreateDirectory("$T\work")
$model = & node -p "require('$($repo -replace '\\','/')/app/core/lib/setup').MODEL.id"
$env:OAK_ENGINE_URL = 'http://127.0.0.1:9976'; $env:OAK_FAKE_MODELS = $model; $env:FRESH = '1'; $env:OAK_REQS = "$T\reqs.jsonl"; $env:OAK_IDLE_MS = '99999999'
$fake = Start-Process python -ArgumentList "-B `"$repo\test-setup\fake_llama.py`" 9976" -PassThru -WindowStyle Hidden
$inst = "$T\oakbloom"; Copy-Item "$repo\app" $inst -Recurse
$cmd = "$T\Local\Microsoft\WindowsApps\oakbloom.cmd"; $script:c = $null
function Open-Term([string]$a) { $script:c = Start-Process cmd.exe -ArgumentList "/d /c `"`"$cmd`" $a & echo LEFT %errorlevel% & ping -n 600 127.0.0.1 >nul`"" -WorkingDirectory "$T\work" -PassThru; Start-Sleep 1 }
function Wait-For([string]$pat, [int]$secs = 40) {
    $end = (Get-Date).AddSeconds($secs); do { $s = [Con]::Screen($script:c.Id); if ($s -match $pat) { return $s }; Start-Sleep -Milliseconds 300 } while ((Get-Date) -lt $end)
    throw "did not see '$pat', but:`n$s"
}
function Close-Term { $ErrorActionPreference = 'Continue'; & taskkill.exe /PID $script:c.Id /T /F 2>$null | Out-Null }
function Say([string]$m) { [IO.File]::AppendAllText("$T\out.txt", "$m`r`n") }   # this console is let go to look into the other one
$ok = $false
try {
    # Not "| Out-Null" or -Wait: both would wait for the Core it starts.
    $p = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$inst\start.ps1`" -NoWindow -NoFailBox" -PassThru -WindowStyle Hidden; [void]$p.Handle
    if (-not $p.WaitForExit(120000)) { throw 'start.ps1 does not end' }
    if ($p.ExitCode -or -not (Test-Path $cmd)) { throw "start.ps1 did not install ($($p.ExitCode))" }
    $set = "$T\Local\Oakbloom2\data\settings.json"
    Say 'ok: start.ps1 adds the command'
    Open-Term '--version'; [void](Wait-For 'Oakbloom \d+\.\d+\.\d+\s+LEFT 0'); Close-Term
    Open-Term ''; $s = Wait-For '(Which one\?|/exit leaves)'
    if ($s -match 'Which one') { [Con]::Type($script:c.Id, "`r"); [void](Wait-For '/exit leaves' 60) }
    Start-Sleep 1
    [Con]::Type($script:c.Id, "pc test`r[`"run_command`",{`"command`":`"Get-Location`"}]`r[`"run_command`",{`"command`":`"Set-Content made.txt hello; 'wrote it'`"}]`r[`"run_command`",{`"command`":`"Set-Content never.txt x`"}]`r")
    $s = Wait-For '\[y/n\]'; if ($s -notmatch 'Set-Content made\.txt' ) { throw "the whole command is not shown:`n$s" }
    Start-Sleep 1; [Con]::Type($script:c.Id, 'y'); [void](Wait-For 'wrote it'); [void](Wait-For '(?s)\[y/n\] y.*\[y/n\]'); Start-Sleep 1; [Con]::Type($script:c.Id, 'n')
    $s = Wait-For 'PC-OK'; if (-not (Test-Path "$T\work\made.txt") -or (Test-Path "$T\work\never.txt")) { throw "yes and no did not do what they say:`n$s" }
    Say 'ok: a question, yes and no by one key, in the folder of the terminal'
    Start-Sleep 1; [Con]::Type($script:c.Id, "pc test`r[`"run_command`",{`"command`":`"1..60 | % { \`"tick `$_\`"; Start-Sleep 1 }`"}]`r")
    [void](Wait-For '(?s)PC-OK.*\[y/n\]'); Start-Sleep 1; [Con]::Type($script:c.Id, 'y'); [void](Wait-For 'tick 2')
    [Con]::Type($script:c.Id, [string][char]3); [void](Wait-For 'stopped by the user with Ctrl\+C'); Start-Sleep 2
    [Con]::Type($script:c.Id, "/exit`r"); $s = Wait-For 'LEFT 0'; if ($s -match 'Terminate batch') { throw "Windows asks about the batch file:`n$s" }
    Say 'ok: Ctrl+C stops the command, /exit leaves'; Say $s; Close-Term
    Open-Term 'log'; [void](Wait-For 'made\.txt'); Close-Term
    # 2.180: a picture of Oakbloom's own window: none yet, open with another window over it, and minimized.
    Open-Term 'picture'; [void](Wait-For 'window is not open'); Close-Term
    Open-Term 'window'; [void](Wait-For 'LEFT' 60); Close-Term
    # The window's own log says when its page is there: 5 s on a quick machine, 41 s seen on GitHub's.
    $wlog = "$T\Local\Oakbloom2\logs\window.log"; $end = (Get-Date).AddSeconds(150)
    while (-not ((Test-Path $wlog) -and (Select-String -Path $wlog -Pattern 'page loaded ok=True' -Quiet))) { if ((Get-Date) -gt $end) { throw 'the window did not load its page in 150 s' }; Start-Sleep 1 }
    Start-Sleep 3
    $pic = "$T\Local\Oakbloom2\window-picture.png"
    $over = Start-Process powershell.exe -PassThru -ArgumentList '-NoProfile -Command "Add-Type -A System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.BackColor = [Drawing.Color]::Red; $f.TopMost = $true; $f.WindowState = [Windows.Forms.FormWindowState]::Maximized; [void]$f.ShowDialog()"'; Start-Sleep 5
    # The page is drawn a moment after it is loaded: an empty picture is taken again, for a minute at most.
    Add-Type -AssemblyName System.Drawing; $until = (Get-Date).AddSeconds(60)
    do {
        Open-Term 'picture'; [void](Wait-For 'window-picture\.png\s+LEFT 0'); Close-Term
        $b = New-Object Drawing.Bitmap $pic; $seen = @{}; $red = 0
        for ($y = 5; $y -lt $b.Height; $y += 10) { for ($x = 5; $x -lt $b.Width; $x += 10) { $c = $b.GetPixel($x, $y); $seen[$c.ToArgb()] = 1; if ($c.R -gt 240 -and $c.G -lt 20 -and $c.B -lt 20) { $red++ } } }
        $size = "$($b.Width)x$($b.Height), $($seen.Count) colours"; $b.Dispose()
        if ($seen.Count -lt 8 -and $red -le 20) { Say "not drawn yet: $size"; Start-Sleep 3 }
    } while ($seen.Count -lt 8 -and $red -le 20 -and (Get-Date) -lt $until)
    Stop-Process -Id $over.Id -Force; Copy-Item $pic "$env:USERPROFILE\window-picture.png"
    if ($seen.Count -lt 8 -or $red -gt 20) { throw "the picture is empty or shows another window: $size, red $red" }
    Say "ok: a picture of the window, without the one over it ($size)"
    Open-Term 'stop'; [void](Wait-For 'Oakbloom stopped'); [void](Wait-For 'LEFT' 15); Close-Term
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$T\Local\Oakbloom2\app\uninstall.ps1" -Yes | Out-Null
    for ($i = 0; $i -lt 60 -and (Test-Path $cmd); $i++) { Start-Sleep 1 }          # it goes on in a copy of itself
    if (Test-Path $cmd) { throw 'the uninstaller left the command' }
    Say 'ok: the log, stop and uninstall'; $ok = $true
} catch { Say "FAILED: $($_.Exception.Message)"; if (Test-Path "$T\Local\Oakbloom2\logs") { Get-ChildItem "$T\Local\Oakbloom2\logs" | ForEach-Object { Say $_.Name; Say ((Get-Content $_.FullName -Tail 20) -join "`n") } } }
finally { if ($script:c -and -not $script:c.HasExited) { Close-Term }; Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue }
if ($ok) { Say 'T176 TERMINAL WINDOWS TEST PASSED'; exit 0 }; exit 1
