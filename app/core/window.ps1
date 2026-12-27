# Oakbloom AI - its own window on Windows 11 (2.109): Windows' backdrop (Mica or Acrylic) behind the page, and a
# title bar the page draws itself, with Windows' own minimize, maximize and close buttons (Snap layouts work).
# Started by start.ps1; when this cannot run, start.ps1 opens the browser's app window as before.
#   powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File window.ps1 -Url <address> -Lib <folder with the WebView2 files> -Root <Oakbloom2 folder>
# Nothing is compiled: WPF (part of Windows), Microsoft's signed WebView2 files, and Windows calls declared in memory
# (so Smart App Control has nothing to block).
#   - WPF's WindowChrome extends the frame over the whole window; Windows itself draws the three buttons.
#   - The page fills the window and is see-through where it has no background. Its top strip is "app-region: drag".
#   - A hole is cut in the page's own window (SetWindowRgn) where Windows' buttons and the top resize edge are, so the
#     mouse reaches them there.
#   - The page tells the window its theme ("theme:dark") and the chosen background ("backdrop:acrylic"); the window
#     tells the page that the backdrop works ({"mica":true}), so the page only turns see-through when it does.
param([Parameter(Mandatory)][string]$Url, [Parameter(Mandatory)][string]$Lib, [Parameter(Mandatory)][string]$Root,
      [ValidateSet('mica', 'acrylic', 'solid')][string]$Backdrop = 'mica', [string]$Ready, [int]$DebugPort = 0)
$ErrorActionPreference = 'Stop'
$t0 = Get-Date
$LogFile = Join-Path $Root 'logs\window.log'
function Log($t) { try { ('{0:HH:mm:ss} {1,6} ms  {2}' -f (Get-Date), [int]((Get-Date) - $t0).TotalMilliseconds, $t) | Out-File $LogFile -Append -Encoding utf8 } catch { } }
try { New-Item -ItemType Directory -Force -Path (Split-Path $LogFile) | Out-Null; '' | Out-File $LogFile -Encoding utf8 } catch { }
trap { Log "ERROR $($_.Exception.Message) @ line $($_.InvocationInfo.ScriptLineNumber)"; exit 1 }
$origin = ([Uri]$Url).GetLeftPart([UriPartial]::Authority)
# Not inside the app folder: a program whose working folder is there keeps an update from renaming it (2.109.2).
try { Set-Location $Root; [IO.Directory]::SetCurrentDirectory($Root) } catch { }

# --- Windows calls, declared in memory
$tb = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'OakWindow'), [Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('OakWindow').DefineType('OakWindow.Calls', 'Public, Class')
function DefCall($n, $dll, $ret, $a) {
    $tb.DefinePInvokeMethod($n, $dll, [Reflection.MethodAttributes]'Public, Static, PinvokeImpl', [Reflection.CallingConventions]::Standard, $ret, [Type[]]$a,
        [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode).SetImplementationFlags('PreserveSig')
}
$ip = [IntPtr]
DefCall 'SetProcessDpiAwarenessContext' 'user32.dll' ([bool]) @(,$ip)
DefCall 'DwmSetWindowAttribute' 'dwmapi.dll' ([int]) @($ip, [int], [int[]], [int])
DefCall 'DwmGetWindowAttribute' 'dwmapi.dll' ([int]) @($ip, [int], [int[]], [int])
DefCall 'CreateRectRgn' 'gdi32.dll' $ip @([int], [int], [int], [int])
DefCall 'CombineRgn' 'gdi32.dll' ([int]) @($ip, $ip, $ip, [int])
DefCall 'DeleteObject' 'gdi32.dll' ([bool]) @(,$ip)
DefCall 'SetWindowRgn' 'user32.dll' ([int]) @($ip, $ip, [bool])
DefCall 'GetWindowRect' 'user32.dll' ([bool]) @($ip, [int[]])
DefCall 'SetWindowPos' 'user32.dll' ([bool]) @($ip, $ip, [int], [int], [int], [int], [int])
DefCall 'ClientToScreen' 'user32.dll' ([bool]) @($ip, [int[]])
DefCall 'GetForegroundWindow' 'user32.dll' $ip @()
DefCall 'GetCursorPos' 'user32.dll' ([bool]) @(,[int[]])
DefCall 'SendMessageW' 'user32.dll' $ip @($ip, [int], $ip, $ip)
DefCall 'GetDpiForWindow' 'user32.dll' ([int]) @(,$ip)
DefCall 'GetSystemMetricsForDpi' 'user32.dll' ([int]) @([int], [int])
DefCall 'SetCurrentProcessExplicitAppUserModelID' 'shell32.dll' ([int]) @(,[string])
$w32 = $tb.CreateType()
[void]$w32::SetProcessDpiAwarenessContext([IntPtr](-4))      # sharp on every screen (per monitor v2), before any window exists
# Its own taskbar identity from the start: without it the taskbar shows PowerShell's icon. The name and
# what a pin starts are set on the window itself, before it shows (SourceInitialized).
try { [void]$w32::SetCurrentProcessExplicitAppUserModelID('OakbloomAI.App') } catch { Log "identity: $($_.Exception.Message)" }

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Drawing
Add-Type -Path (Join-Path $Lib 'Microsoft.Web.WebView2.Core.dll')
Add-Type -Path (Join-Path $Lib 'Microsoft.Web.WebView2.Wpf.dll')
[Microsoft.Web.WebView2.Core.CoreWebView2Environment]::SetLoaderDllFolderPath($Lib)
Log 'libraries loaded'

$win = New-Object Windows.Window
$win.Title = 'Oakbloom AI'; $win.Width = 1180; $win.Height = 800; $win.MinWidth = 420; $win.MinHeight = 360
$win.WindowStartupLocation = 'CenterScreen'
$icon = Join-Path $PSScriptRoot 'oakbloom.ico'
# Read into memory, so the file is not held open: an update renames the app folder while this window may be open (2.109.2).
if (Test-Path $icon) { try { $win.Icon = [Windows.Media.Imaging.BitmapFrame]::Create((New-Object IO.MemoryStream(,[IO.File]::ReadAllBytes($icon))), 'None', 'OnLoad') } catch { Log "icon: $($_.Exception.Message)" } }
# Where the window was last time, when that place is still on a screen.
$placeFile = Join-Path $Root 'data\window.json'
try {
    if (Test-Path $placeFile) {
        $p = Get-Content $placeFile -Raw | ConvertFrom-Json; $vs = [Windows.SystemParameters]
        if ($p.w -ge 420 -and $p.h -ge 360 -and $p.x -ge $vs::VirtualScreenLeft -and $p.y -ge $vs::VirtualScreenTop -and
            ($p.x + 200) -le ($vs::VirtualScreenLeft + $vs::VirtualScreenWidth) -and ($p.y + 100) -le ($vs::VirtualScreenTop + $vs::VirtualScreenHeight)) {
            $win.WindowStartupLocation = 'Manual'; $win.Left = $p.x; $win.Top = $p.y; $win.Width = $p.w; $win.Height = $p.h
        }
        $script:startMax = [bool]$p.max                     # maximized once it is on its own screen (below)
    }
} catch { Log "place: $($_.Exception.Message)" }
$win.Background = [Windows.Media.Brushes]::Transparent
$chrome = New-Object Windows.Shell.WindowChrome
$chrome.CaptionHeight = 40; $chrome.GlassFrameThickness = New-Object Windows.Thickness(-1)
$chrome.UseAeroCaptionButtons = $true; $chrome.CornerRadius = New-Object Windows.CornerRadius(0)
$chrome.NonClientFrameEdges = 'Left, Right, Bottom'          # Windows' own (invisible) resize borders on three sides
[Windows.Shell.WindowChrome]::SetWindowChrome($win, $chrome)

$web = New-Object Microsoft.Web.WebView2.Wpf.WebView2
$cp = New-Object Microsoft.Web.WebView2.Wpf.CoreWebView2CreationProperties
$cp.UserDataFolder = Join-Path $Root 'window'
if ($DebugPort) { $cp.AdditionalBrowserArguments = "--remote-debugging-port=$DebugPort" }
$web.CreationProperties = $cp
$web.DefaultBackgroundColor = [Drawing.Color]::Transparent
$grid = New-Object Windows.Controls.Grid; [void]$grid.Children.Add($web); $win.Content = $grid

$script:hwnd = [IntPtr]::Zero; $script:backdropOk = $false; $script:backdrop = $Backdrop; $script:loaded = $false
function Set-Dwm([int]$attr, [int]$value) { $w32::DwmSetWindowAttribute($script:hwnd, $attr, [int[]]@($value), 4) }
# DWMWA_SYSTEMBACKDROP_TYPE: 2 Mica, 3 Acrylic, 1 none. "solid" keeps Mica under a page that is not see-through.
function Set-Backdrop([string]$kind) {
    $script:backdrop = $kind
    $r = Set-Dwm 38 $(if ($kind -eq 'acrylic') { 3 } else { 2 })
    $script:backdropOk = ($r -eq 0)
    Log "backdrop $kind -> $r"
}
function Tell-Page {
    if (-not $web.CoreWebView2) { return }
    $see = ($script:woken -and $script:backdropOk -and $script:backdrop -ne 'solid').ToString().ToLower()
    $web.CoreWebView2.PostWebMessageAsJson(('{{"mica":{0},"backdrop":"{1}","buttons":{2},"max":{3}}}' -f $see, $script:backdrop, [int]$script:buttons, ($win.WindowState -eq 'Maximized').ToString().ToLower()))
}
$script:buttons = 140
# A window that opens behind another one and was never active has no backdrop yet: Windows leaves it white, in dark mode too
# (the test PC, 2.110; no message to its frame helped). Until it is active for the first time the page keeps its own background
# and covers the whole window, Windows' buttons too.
$script:woken = $false
function Get-Scale { [Windows.PresentationSource]::FromVisual($win).CompositionTarget.TransformToDevice.M11 }
# WPF lays the page out over the window's invisible resize borders, and a maximized window reaches past the screen on
# every side: keep the page inside what can be seen (measured in real pixels, so it is right at every display scale).
function Update-Edges {
    $max = $win.WindowState -eq 'Maximized'; $side = 0
    if ($max) { $d = $w32::GetDpiForWindow($script:hwnd); $side = $w32::GetSystemMetricsForDpi(32, $d) + $w32::GetSystemMetricsForDpi(92, $d) }   # SM_CXSIZEFRAME + SM_CXPADDEDBORDER
    else { $o = New-Object 'int[]' 4; $c = New-Object 'int[]' 2; [void]$w32::GetWindowRect($script:hwnd, $o); [void]$w32::ClientToScreen($script:hwnd, $c); $side = $c[0] - $o[0] }
    $side = $side / (Get-Scale)
    $m = New-Object Windows.Thickness($side, $(if ($max) { $side } else { 0 }), $side, $side)
    if ($grid.Margin -ne $m) { $grid.Margin = $m; $win.UpdateLayout() }
}
# Cut the hole for Windows' buttons (top right) and the top resize edge out of the page's own window.
function Update-Hole {
    if ($web.Handle -eq [IntPtr]::Zero -or $win.WindowState -eq 'Minimized') { return }
    Update-Edges
    if (-not $script:woken) { Tell-Page; return }
    $o = New-Object 'int[]' 4; $c = New-Object 'int[]' 4; $b = New-Object 'int[]' 4
    [void]$w32::GetWindowRect($script:hwnd, $o); [void]$w32::GetWindowRect($web.Handle, $c)
    if ($w32::DwmGetWindowAttribute($script:hwnd, 5, $b, 16) -ne 0) { return }      # DWMWA_CAPTION_BUTTON_BOUNDS, from the window's corner
    $cw = $c[2] - $c[0]; $ch = $c[3] - $c[1]
    $edge = if ($win.WindowState -eq 'Maximized') { 0 } else { 5 }
    $all = $w32::CreateRectRgn(0, $edge, $cw, $ch)
    $left = $o[0] + $b[0] - $c[0]; $bottom = $o[1] + $b[3] - $c[1]
    $hole = $w32::CreateRectRgn($left, 0, $cw, $bottom)
    [void]$w32::CombineRgn($all, $all, $hole, 4)                                    # RGN_DIFF
    [void]$w32::DeleteObject($hole)
    [void]$w32::SetWindowRgn($web.Handle, $all, $true)                              # Windows owns $all from here
    $script:buttons = [int](($cw - $left) * 96 / $w32::GetDpiForWindow($script:hwnd))
    Tell-Page
}
# --- The browser pane next to the chat (2.110): a second WebView2 over the page's empty box, with its own profile
# ("Browser" in the same data folder: its own cookies and sign-ins). The page says where it goes and passes on the
# requests of Oakbloom's Core; only the DevTools calls listed here are let through, and no debug port is opened.
$PaneCalls = 'Page.navigate', 'Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.evaluate', 'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText', 'Page.captureScreenshot'
$script:pane = $null; $script:paneFirst = ''; $script:paneWait = New-Object Collections.ArrayList; $script:paneSaves = @{}; $script:paneSave = 0; $script:paneClear = $null; $script:paneLoading = $false
function Tell-Pane($o) { if ($web.CoreWebView2) { $web.CoreWebView2.PostWebMessageAsJson((@{ pane = $o } | ConvertTo-Json -Compress -Depth 6)) } }
# The pane shows the open internet: not this computer, the home network, files or other programs' addresses.
function Test-PaneAddress([string]$u) {
    if ($u -eq 'about:blank' -or $u.StartsWith('blob:https://')) { return $true }
    try { $x = [Uri]$u } catch { return $false }
    if (-not $x.IsAbsoluteUri -or $x.Scheme -notin 'http', 'https') { return $false }
    $h = $x.DnsSafeHost.TrimEnd('.').ToLowerInvariant(); $ipa = $null
    if (-not $h -or $h -eq 'localhost' -or $h -match '\.(localhost|local|internal|lan|home)$') { return $false }
    if ([Net.IPAddress]::TryParse($h, [ref]$ipa)) {
        if ($ipa.IsIPv4MappedToIPv6) { $ipa = $ipa.MapToIPv4() }
        if ([Net.IPAddress]::IsLoopback($ipa)) { return $false }
        $q = $ipa.GetAddressBytes()
        if ($q.Length -eq 4) { return -not ($q[0] -in 0, 10, 127 -or $q[0] -ge 224 -or ($q[0] -eq 169 -and $q[1] -eq 254) -or ($q[0] -eq 172 -and $q[1] -ge 16 -and $q[1] -le 31) -or ($q[0] -eq 192 -and $q[1] -eq 168) -or ($q[0] -eq 100 -and $q[1] -ge 64 -and $q[1] -le 127)) }
        return -not ($ipa.IsIPv6LinkLocal -or $ipa.IsIPv6SiteLocal -or $ipa.IsIPv6Multicast -or ($q[0] -band 0xFE) -eq 0xFC -or $ipa.ToString() -eq '::')
    }
    return $true
}
function Tell-PaneState {
    $c = if ($script:pane) { $script:pane.CoreWebView2 } else { $null }; if (-not $c) { return }
    Tell-Pane @{ state = @{ url = [string]$c.Source; title = [string]$c.DocumentTitle; back = $c.CanGoBack; forward = $c.CanGoForward; loading = $script:paneLoading } }
}
function Go-Pane([string]$u) {
    if (-not (Test-PaneAddress $u)) { Tell-Pane @{ note = 'That address cannot be opened here: only pages on the internet.' }; return }
    if ($script:pane -and $script:pane.CoreWebView2) { try { $script:pane.CoreWebView2.Navigate($u) } catch { Tell-Pane @{ note = 'That is not an address that can be opened.' } } } else { $script:paneFirst = $u }
}
function Open-Pane {
    if ($script:pane) { return }
    $v = New-Object Microsoft.Web.WebView2.Wpf.WebView2
    $q = New-Object Microsoft.Web.WebView2.Wpf.CoreWebView2CreationProperties
    $q.UserDataFolder = $cp.UserDataFolder; $q.ProfileName = 'Browser'
    if ($cp.AdditionalBrowserArguments) { $q.AdditionalBrowserArguments = $cp.AdditionalBrowserArguments }
    $v.CreationProperties = $q
    $v.HorizontalAlignment = 'Left'; $v.VerticalAlignment = 'Top'; $v.Width = 1; $v.Height = 1; $v.Visibility = 'Hidden'
    $v.Add_CoreWebView2InitializationCompleted({ param($s, $e)
        if (-not $e.IsSuccess) { Log "pane failed: $($e.InitializationException.Message)"; Close-Pane; Tell-Pane @{ gone = $true }; return }
        $c = $s.CoreWebView2; $st = $c.Settings
        $st.IsWebMessageEnabled = $false; $st.AreHostObjectsAllowed = $false; $st.AreDevToolsEnabled = $false      # a page in the pane has no line to Oakbloom
        $st.IsPasswordAutosaveEnabled = $false; $st.IsGeneralAutofillEnabled = $false
        Log "pane ready, profile $($c.Profile.ProfileName)"
        $c.Add_NavigationStarting({ param($s2, $a)
            if (-not (Test-PaneAddress $a.Uri)) { $a.Cancel = $true; Log 'pane: address refused'; Tell-Pane @{ note = 'That address cannot be opened here: only pages on the internet.' }; return }
            $script:paneLoading = $true; Tell-PaneState
        })
        $c.Add_NavigationCompleted({ $script:paneLoading = $false; Tell-PaneState })
        $c.Add_SourceChanged({ Tell-PaneState }); $c.Add_HistoryChanged({ Tell-PaneState }); $c.Add_DocumentTitleChanged({ Tell-PaneState })
        $c.Add_NewWindowRequested({ param($s2, $a) $a.Handled = $true; Go-Pane $a.Uri })                           # one page at a time: new tabs open here
        $c.Add_LaunchingExternalUriScheme({ param($s2, $a) $a.Cancel = $true })
        # A page's own questions (your location, camera, microphone, notifications) are answered with no, without a box over the page.
        $c.Add_PermissionRequested({ param($s2, $a) $a.State = [Microsoft.Web.WebView2.Core.CoreWebView2PermissionState]::Deny; $a.Handled = $true; $a.SavesInProfile = $false; Log "pane: $($a.PermissionKind) refused" })
        $c.Add_ProcessFailed({ param($s2, $a) Log "pane process: $($a.ProcessFailedKind)"; if ("$($a.ProcessFailedKind)" -match '^(Browser|Render)Process') { Close-Pane; Tell-Pane @{ gone = $true } } })
        $c.Add_DownloadStarting({ param($s2, $a)
            $script:paneSave++; $k = "d$($script:paneSave)"; $script:paneSaves[$k] = @{ args = $a; wait = $a.GetDeferral() }
            $from = try { ([Uri]$a.DownloadOperation.Uri).Host } catch { '' }
            Tell-Pane @{ download = @{ id = $k; name = [IO.Path]::GetFileName($a.ResultFilePath); host = $from } }
        })
        if ($script:paneFirst) { $u = $script:paneFirst; $script:paneFirst = ''; Go-Pane $u } else { $c.Navigate('about:blank') }
        Run-PaneCalls
    })
    $script:pane = $v; [void]$grid.Children.Add($v)
    [void]$v.EnsureCoreWebView2Async()
}
function Close-Pane {
    $v = $script:pane; $script:pane = $null; $script:paneFirst = ''; $script:paneLoading = $false
    foreach ($d in @($script:paneSaves.Values)) { try { $d.args.Cancel = $true; $d.wait.Complete() } catch { } }
    $script:paneSaves.Clear()
    foreach ($w in @($script:paneWait)) { Tell-Pane @{ id = $w.id; error = 'the browser was closed' } }
    $script:paneWait.Clear()
    if ($v) { $grid.Children.Remove($v); $v.Dispose() }
}
# The requests under way: started when the pane is ready, answered when their task is done (looked at every 15 ms).
$paneTick = New-Object Windows.Threading.DispatcherTimer; $paneTick.Interval = [TimeSpan]::FromMilliseconds(15)
function Run-PaneCalls {
    foreach ($w in @($script:paneWait)) {
        if (-not $w.task) {
            if (-not $script:pane -or -not $script:pane.CoreWebView2) { continue }
            try { $w.task = $script:pane.CoreWebView2.CallDevToolsProtocolMethodAsync($w.method, $w.params) } catch { $script:paneWait.Remove($w); Tell-Pane @{ id = $w.id; error = $_.Exception.Message }; continue }
        }
        if (-not $w.task.IsCompleted) { continue }
        $script:paneWait.Remove($w)
        if ($w.task.Status -eq 'RanToCompletion') { $web.CoreWebView2.PostWebMessageAsJson(('{{"pane":{{"id":{0},"result":{1}}}}}' -f $w.id, $w.task.Result)) }
        else { Tell-Pane @{ id = $w.id; error = [string]$w.task.Exception.InnerException.Message } }
    }
    if ($script:paneWait.Count) { $paneTick.Start() } else { $paneTick.Stop() }
}
$paneTick.Add_Tick({ Run-PaneCalls })
function Do-Pane($m) {
    $c = if ($script:pane) { $script:pane.CoreWebView2 } else { $null }
    switch ($m.do) {
        'hello' { Tell-Pane @{ ready = $true }; if ($script:pane) { Close-Pane } }                                  # the page was loaded anew: it starts without a pane
        'open' { Open-Pane }
        'close' { Close-Pane }
        'go' { Open-Pane; Go-Pane ([string]$m.url) }
        'back' { if ($c -and $c.CanGoBack) { $c.GoBack() } }
        'forward' { if ($c -and $c.CanGoForward) { $c.GoForward() } }
        'reload' { if ($c) { $c.Reload() } }
        'stop' { if ($c) { $c.Stop() } }
        'place' {
            if (-not $script:pane) { return }
            if ($m.show) {
                $W = $web.ActualWidth; $H = $web.ActualHeight
                $script:pane.Margin = New-Object Windows.Thickness(($m.x * $W), ($m.y * $H), 0, 0)
                $script:pane.Width = [Math]::Max(1, $m.w * $W); $script:pane.Height = [Math]::Max(1, $m.h * $H); $script:pane.Visibility = 'Visible'
                # Windows puts a new child window under the ones already there: without this the page lies over the pane and gets its clicks.
                if ($script:pane.Handle -ne [IntPtr]::Zero) { [void]$w32::SetWindowPos($script:pane.Handle, [IntPtr]::Zero, 0, 0, 0, 0, 0x13) }   # HWND_TOP; no size, no move, no activate
            } else { $script:pane.Visibility = 'Hidden' }
        }
        'cdp' {
            if ([string]$m.method -notin $PaneCalls) { Tell-Pane @{ id = $m.id; error = 'not allowed' }; return }
            if ($m.method -eq 'Page.navigate' -and -not (Test-PaneAddress ([string](ConvertFrom-Json $m.params).url))) { Tell-Pane @{ id = $m.id; error = 'that address cannot be opened here' }; return }
            Open-Pane
            [void]$script:paneWait.Add(@{ id = [int]$m.id; method = [string]$m.method; params = [string]$m.params; task = $null }); Run-PaneCalls
        }
        'download' {
            $d = $script:paneSaves[[string]$m.id]; if (-not $d) { return }
            $script:paneSaves.Remove([string]$m.id); if (-not $m.ok) { $d.args.Cancel = $true }; $d.wait.Complete()
        }
        'clear' { $script:paneClear = $true; Open-Pane; $paneSweep.Start() }
    }
}
# Clearing needs the pane's profile, so the pane is opened (unseen) when it is not there yet.
$paneSweep = New-Object Windows.Threading.DispatcherTimer; $paneSweep.Interval = [TimeSpan]::FromMilliseconds(100)
$paneSweep.Add_Tick({
    if (-not $script:pane) { $paneSweep.Stop(); return }
    if (-not $script:pane.CoreWebView2) { return }
    if ($script:paneClear -is [bool]) { $script:paneClear = $script:pane.CoreWebView2.Profile.ClearBrowsingDataAsync(); return }
    if (-not $script:paneClear.IsCompleted) { return }
    $paneSweep.Stop(); Log "pane cleared: $($script:paneClear.Status)"; Close-Pane; Tell-Pane @{ cleared = $true }
})

$later = { [void]$win.Dispatcher.BeginInvoke([Windows.Threading.DispatcherPriority]::Background, [Action]{ Update-Hole }) }
$win.Add_SourceInitialized({
    $script:hwnd = (New-Object Windows.Interop.WindowInteropHelper($win)).Handle
    try { . (Join-Path $PSScriptRoot 'taskbar.ps1'); Set-WindowIdentity (New-WindowCalls) $script:hwnd $PSScriptRoot; Log 'taskbar identity set' } catch { Log "identity: $($_.Exception.Message)" }
    [Windows.Interop.HwndSource]::FromHwnd($script:hwnd).CompositionTarget.BackgroundColor = [Windows.Media.Colors]::Transparent
    $dark = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction SilentlyContinue).AppsUseLightTheme -eq 0
    Log "window $script:hwnd dark=$dark -> $(Set-Dwm 20 ([int]$dark)), corners -> $(Set-Dwm 33 2)"
    Set-Backdrop $Backdrop
    $hover.Start()
    if ($script:startMax) { $win.WindowState = 'Maximized' }
    # First start on a screen with another scale than the main one: Windows does not scale the size there by itself.
    $k = $w32::GetDpiForWindow($script:hwnd) / 96 / (Get-Scale)
    if ($win.WindowStartupLocation -eq 'CenterScreen' -and $k -ne 1) {
        $dw = $win.Width * ($k - 1); $dh = $win.Height * ($k - 1)
        $win.Width += $dw; $win.Height += $dh; $win.Left -= $dw / 2; $win.Top -= $dh / 2
    }
})
# A window that starts maximized is told that it is active even behind another one, so Windows is asked which one is in front.
function Test-Woken { if (-not $script:woken -and $w32::GetForegroundWindow() -eq $script:hwnd) { $script:woken = $true; Log 'active for the first time'; Tell-Page; & $later } }
$win.Add_Activated({ Test-Woken })
$win.Add_StateChanged({ & $later })
# Going from Windows' buttons into the page, the window is not told that the mouse left, and the button stays lit (a red
# close button). So for a moment after the mouse left the buttons, ask the window what is under it now: that clears the light.
$script:lit = 0
$hover = New-Object Windows.Threading.DispatcherTimer; $hover.Interval = [TimeSpan]::FromMilliseconds(120)
$hover.Add_Tick({
    if (-not $script:woken) { Test-Woken }
    $p = New-Object 'int[]' 2; $o = New-Object 'int[]' 4; $b = New-Object 'int[]' 4
    if (-not $w32::GetCursorPos($p) -or -not $w32::GetWindowRect($script:hwnd, $o) -or $w32::DwmGetWindowAttribute($script:hwnd, 5, $b, 16) -ne 0) { return }
    $x = $p[0] - $o[0]; $y = $p[1] - $o[1]
    $on = $x -ge $b[0] -and $x -lt $b[2] -and $y -ge $b[1] -and $y -lt $b[3]
    if ($on) { $script:lit = 5 }
    elseif ($script:lit -gt 0) { $script:lit--; [void]$w32::SendMessageW($script:hwnd, 0x84, [IntPtr]::Zero, [IntPtr](($p[1] -shl 16) -bor ($p[0] -band 0xFFFF))) }   # WM_NCHITTEST
})
$web.Add_SizeChanged({ & $later })
$web.Add_CoreWebView2InitializationCompleted({ param($s, $e)
    if (-not $e.IsSuccess) { Log "WebView2 failed: $($e.InitializationException.Message)"; $script:failed = $true; $win.Close(); return }
    $core = $web.CoreWebView2; $st = $core.Settings
    $st.IsNonClientRegionSupportEnabled = $true; $st.IsStatusBarEnabled = $false
    $st.IsPasswordAutosaveEnabled = $false; $st.IsGeneralAutofillEnabled = $false
    Log "WebView2 $($core.Environment.BrowserVersionString) ready"
    # Only Oakbloom's own address is shown in the window; every other link opens in the default browser.
    $openOutside = { param($u) try { $x = [Uri]$u; if ($x.Scheme -eq 'https' -or $x.Scheme -eq 'http') { Start-Process $x.AbsoluteUri } } catch { } }
    $core.Add_NewWindowRequested({ param($s2, $a) $a.Handled = $true; & $openOutside $a.Uri }.GetNewClosure())
    $core.Add_NavigationStarting({ param($s2, $a)
        if (-not ($a.Uri.StartsWith("$origin/") -or $a.Uri -eq $origin -or $a.Uri.StartsWith('about:'))) { $a.Cancel = $true; & $openOutside $a.Uri }
    }.GetNewClosure())
    # The microphone (talk mode) is allowed for Oakbloom's own page without a question; nothing else is.
    $core.Add_PermissionRequested({ param($s2, $a)
        if ($a.PermissionKind -eq [Microsoft.Web.WebView2.Core.CoreWebView2PermissionKind]::Microphone -and $a.Uri.StartsWith("$origin/")) { $a.State = [Microsoft.Web.WebView2.Core.CoreWebView2PermissionState]::Allow }
    }.GetNewClosure())
})
$web.Add_WebMessageReceived({ param($s, $e)
    $msg = try { $e.TryGetWebMessageAsString() } catch { '' }
    if ($msg -eq 'theme:dark') { [void](Set-Dwm 20 1) } elseif ($msg -eq 'theme:light') { [void](Set-Dwm 20 0) }
    elseif ($msg.StartsWith('pane:')) { try { Do-Pane (ConvertFrom-Json $msg.Substring(5)) } catch { Log "pane: $($_.Exception.Message) @ line $($_.InvocationInfo.ScriptLineNumber)" } }
    elseif ($msg -match '^backdrop:(mica|acrylic|solid)$') { Set-Backdrop $Matches[1]; Tell-Page }
})
$web.Add_NavigationCompleted({ param($s, $e)
    Log "page loaded ok=$($e.IsSuccess)"; Update-Hole
    if ($e.IsSuccess -and -not $script:loaded) { $script:loaded = $true; if ($Ready) { try { Set-Content $Ready 'ok' -NoNewline } catch { } } }
    elseif (-not $e.IsSuccess -and -not $script:loaded) { $script:failed = $true; $win.Close() }     # Oakbloom did not answer: start.ps1 opens the browser window
})
$win.Add_Closing({
    try {
        $r = $win.RestoreBounds
        if (-not $r.IsEmpty) { @{ x = [int]$r.Left; y = [int]$r.Top; w = [int]$r.Width; h = [int]$r.Height; max = ($win.WindowState -eq 'Maximized') } | ConvertTo-Json -Compress | Set-Content $placeFile -Encoding utf8 }
    } catch { Log "place: $($_.Exception.Message)" }
})
$web.Source = [Uri]$Url
[void]$win.ShowDialog()
$hover.Stop(); $paneTick.Stop(); if ($script:pane) { $script:pane.Dispose() }; $web.Dispose()
Log 'closed'
if ($script:failed) { exit 1 }
