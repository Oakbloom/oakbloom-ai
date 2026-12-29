# Oakbloom AI - full processor speed for Oakbloom's own programs on Windows (2.203). Started by the Core (lib/platform.js), hidden.
# Windows can keep programs without a window on a processor's slow cores: seen on a laptop, where the same work took 4 to 6 times
# as long. A program may be told not to be held back (SetProcessInformation, ProcessPowerThrottling, EXECUTION_SPEED off). The
# setting is not handed on to what a program starts, so while Oakbloom works, its Core and everything that descends from it are
# looked for here: the engine, each model, listening, voice, Python. Nothing else is touched, and nothing about them is changed but this.
# A line on the standard input means "work begins": it looks for half a minute, and ends after ten quiet minutes or with the Core.
param([Parameter(Mandatory)][int]$Root)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
public static class OakSpeed {
    [StructLayout(LayoutKind.Sequential)] struct State { public uint Version, ControlMask, StateMask; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Entry { public uint Size, Usage, Id; public IntPtr Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string File; }
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr h, int what, ref State s, uint size);
    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint id);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref Entry e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref Entry e);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long born, out long ended, out long kernel, out long user);
    // When a program started; 0: it cannot be asked.
    static long Born(uint id) {
        IntPtr h = OpenProcess(0x1000, false, id); if (h == IntPtr.Zero) return 0;                   // PROCESS_QUERY_LIMITED_INFORMATION
        long b, x, y, z; bool ok = GetProcessTimes(h, out b, out x, out y, out z); CloseHandle(h); return ok ? b : 0;
    }
    static void Free(uint id) {
        IntPtr h = OpenProcess(0x0200, false, id); if (h == IntPtr.Zero) return;                     // PROCESS_SET_INFORMATION
        State s = new State { Version = 1, ControlMask = 1, StateMask = 0 }; SetProcessInformation(h, 4, ref s, 12); CloseHandle(h);
    }
    // The Core and what descends from it. false: the Core has ended.
    static bool Look(uint root, HashSet<uint> done) {
        var kids = new Dictionary<uint, List<uint>>(); bool there = false; var now = new HashSet<uint>();
        IntPtr snap = CreateToolhelp32Snapshot(2, 0); if (snap == new IntPtr(-1)) return true;
        var e = new Entry(); e.Size = (uint)Marshal.SizeOf(typeof(Entry));
        for (bool ok = Process32FirstW(snap, ref e); ok; ok = Process32NextW(snap, ref e)) {
            if (e.Id == root) there = true;
            List<uint> l; if (!kids.TryGetValue(e.Parent, out l)) kids[e.Parent] = l = new List<uint>(); l.Add(e.Id);
        }
        CloseHandle(snap); if (!there) return false;
        var todo = new Queue<uint>(); todo.Enqueue(root);
        while (todo.Count > 0) {
            uint id = todo.Dequeue(); if (id == 0 || !now.Add(id)) continue;
            if (done.Add(id)) Free(id);
            // Windows uses numbers again and keeps a dead parent's: what is older than its "parent" is a stranger.
            List<uint> l; if (!kids.TryGetValue(id, out l)) continue; long mine = Born(id);
            foreach (uint k in l) { long b = Born(k); if (mine != 0 && b >= mine) todo.Enqueue(k); }
        }
        done.IntersectWith(now); return true;                                                         // a number can be used again
    }
    static int last = Environment.TickCount; static volatile bool closed = false;
    public static void Run(int root) {
        var t = new Thread(() => { try { while (Console.In.ReadLine() != null) Interlocked.Exchange(ref last, Environment.TickCount); } catch { } closed = true; }); t.IsBackground = true; t.Start();
        var done = new HashSet<uint>();
        while (!closed) {
            int quiet = unchecked(Environment.TickCount - Thread.VolatileRead(ref last)); if (quiet > 600000) return;
            if (quiet < 30000 && !Look((uint)root, done)) return;
            Thread.Sleep(quiet < 30000 ? 400 : 1000);
        }
    }
}
'@
[OakSpeed]::Run($Root)
