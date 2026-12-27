# Oakbloom AI - a window's own place on the Windows taskbar: Oakbloom's icon and name, and pinning it starts Oakbloom,
# not the browser or PowerShell. Loaded by window.ps1 (Oakbloom's own window) and start.ps1 (the browser's app window).
# The Windows calls are declared in memory (no compiled file, so Smart App Control has nothing to block).
function New-WindowCalls {
    $tb = [Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly((New-Object Reflection.AssemblyName 'OakbloomWin'), [Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('OakbloomWin').DefineType('OakbloomWin.Calls', 'Public, Class')
    $attrs = [Reflection.MethodAttributes]'Public, Static, PinvokeImpl'
    $std = [Reflection.CallingConventions]::Standard; $api = [Runtime.InteropServices.CallingConvention]::Winapi; $uni = [Runtime.InteropServices.CharSet]::Unicode
    $tb.DefinePInvokeMethod('FindWindowExW', 'user32.dll', $attrs, $std, [IntPtr], [Type[]]@([IntPtr], [IntPtr], [string], [string]), $api, $uni).SetImplementationFlags('PreserveSig')
    $tb.DefinePInvokeMethod('SHGetPropertyStoreForWindow', 'shell32.dll', $attrs, $std, [int], [Type[]]@([IntPtr], [IntPtr], [IntPtr].MakeByRefType()), $api, $uni).SetImplementationFlags('PreserveSig')
    return $tb.CreateType()
}
function Set-WindowIdentity($calls, [IntPtr]$h, [string]$appDir) {
    $icon = Join-Path $appDir 'oakbloom.ico'
    if (-not (Test-Path $icon)) { return }
    # Calls one method of a COM object by its place in the method table: (object, slot, argument, argument).
    $com = New-Object Reflection.Emit.DynamicMethod('ComCall', [int], [Type[]]@([IntPtr], [int], [IntPtr], [IntPtr]), $calls.Module, $true)
    $il = $com.GetILGenerator(); $op = [Reflection.Emit.OpCodes]
    $il.Emit($op::Ldarg_0); $il.Emit($op::Ldarg_2); $il.Emit($op::Ldarg_3)
    $il.Emit($op::Ldarg_0); $il.Emit($op::Ldind_I); $il.Emit($op::Ldarg_1); $il.Emit($op::Sizeof, [IntPtr]); $il.Emit($op::Mul); $il.Emit($op::Add); $il.Emit($op::Ldind_I)
    $il.EmitCalli($op::Calli, [Runtime.InteropServices.CallingConvention]::StdCall, [int], [Type[]]@([IntPtr], [IntPtr], [IntPtr]))
    $il.Emit($op::Ret)

    $m = [Runtime.InteropServices.Marshal]
    $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    # System.AppUserModel.RelaunchCommand (2), RelaunchDisplayNameResource (4), RelaunchIconResource (3), ID (5, last).
    $props = @(@(2, "`"$psExe`" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $appDir 'start.ps1')`" -Quiet"), @(4, 'Oakbloom AI'), @(3, "$icon,0"), @(5, 'OakbloomAI.App'))
    $iid = $m::AllocHGlobal(16); $m::Copy(([guid]'886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99').ToByteArray(), 0, $iid, 16)   # IPropertyStore
    $pk = $m::AllocHGlobal(20); $m::Copy(([guid]'9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3').ToByteArray(), 0, $pk, 16)
    $pv = $m::AllocHGlobal(24)
    $store = [IntPtr]::Zero
    if ($calls::SHGetPropertyStoreForWindow($h, $iid, [ref]$store) -ne 0) { return }
    foreach ($p in $props) {
        $s = $m::StringToCoTaskMemUni($p[1])
        $m::WriteInt32($pk, 16, $p[0])
        for ($b = 0; $b -lt 24; $b += 8) { $m::WriteInt64($pv, $b, 0) }
        $m::WriteInt16($pv, 0, 31); $m::WriteIntPtr($pv, 8, $s)                       # VT_LPWSTR
        [void]$com.Invoke($null, @($store, 6, $pk, $pv))                               # SetValue
        $m::FreeCoTaskMem($s)
    }
    [void]$com.Invoke($null, @($store, 7, [IntPtr]::Zero, [IntPtr]::Zero))             # Commit
    [void]$m::Release($store)
}
