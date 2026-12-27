# Oakbloom AI - a picture of Oakbloom's own window (2.180), asked for with "oakbloom picture" (terminal.js).
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File picture.ps1 -Root <Oakbloom2 folder> -File <png to write>
# PrintWindow asks Windows for that one window's content, so other windows over it or beside it are never in the picture.
# The window is found by its program: the PowerShell that runs this Oakbloom's window.ps1. Ends with 3 when there is none.
param([Parameter(Mandatory)][string]$Root, [Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
try {
    # Windows calls declared in memory, as in window.ps1 (nothing is compiled, so Smart App Control has nothing to block).
    $tb = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'OakPicture'), [Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('OakPicture').DefineType('OakPicture.Calls', 'Public, Class')
    function DefCall($n, $ret, $a) {
        $tb.DefinePInvokeMethod($n, 'user32.dll', [Reflection.MethodAttributes]'Public, Static, PinvokeImpl', [Reflection.CallingConventions]::Standard, $ret, [Type[]]$a,
            [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode).SetImplementationFlags('PreserveSig')
    }
    $ip = [IntPtr]
    DefCall 'SetProcessDpiAwarenessContext' ([bool]) @(,$ip)
    DefCall 'FindWindowExW' $ip @($ip, $ip, $ip, [string])
    DefCall 'GetWindowThreadProcessId' ([int]) @($ip, [int[]])
    DefCall 'IsWindowVisible' ([bool]) @(,$ip)
    DefCall 'IsIconic' ([bool]) @(,$ip)
    DefCall 'GetWindowRect' ([bool]) @($ip, [int[]])
    DefCall 'PrintWindow' ([bool]) @($ip, $ip, [int])
    $w32 = $tb.CreateType()
    [void]$w32::SetProcessDpiAwarenessContext([IntPtr](-4))          # real pixels on every screen

    $ours = @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('window.ps1') -and $_.CommandLine.IndexOf($Root, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.ProcessId -ne $PID } | ForEach-Object { [int]$_.ProcessId })
    $h = [IntPtr]::Zero; $found = [IntPtr]::Zero
    while ($ours.Count -and ($h = $w32::FindWindowExW([IntPtr]::Zero, $h, [IntPtr]::Zero, 'Oakbloom AI')) -ne [IntPtr]::Zero) {
        $owner = New-Object 'int[]' 1; [void]$w32::GetWindowThreadProcessId($h, $owner)
        if ($owner[0] -in $ours -and $w32::IsWindowVisible($h)) { $found = $h; break }
    }
    if ($found -eq [IntPtr]::Zero) { exit 3 }
    if ($w32::IsIconic($found)) { [Console]::Error.WriteLine('The Oakbloom window is minimized, and Windows does not draw it then. Open it from the taskbar first.'); exit 1 }

    Add-Type -AssemblyName System.Drawing
    $r = New-Object 'int[]' 4; [void]$w32::GetWindowRect($found, $r)
    $bmp = New-Object Drawing.Bitmap(($r[2] - $r[0]), ($r[3] - $r[1]), [Drawing.Imaging.PixelFormat]::Format32bppRgb)
    $g = [Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
    $ok = $w32::PrintWindow($found, $dc, 2)                          # PW_RENDERFULLCONTENT: also what the graphics card draws
    $g.ReleaseHdc($dc); $g.Dispose()
    if (-not $ok) { throw 'Windows did not give a picture of the window.' }
    $bmp.Save("$File.tmp", [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    Move-Item -LiteralPath "$File.tmp" -Destination $File -Force
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
