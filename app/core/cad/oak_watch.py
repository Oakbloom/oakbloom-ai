"""Ends Oakbloom's CAD program when a step stands still.

When the geometry kernel is refused memory (oak_limit.py) while it works on several threads, it does not always fail:
often its threads wait for each other for good. Nothing inside the program can help then (the step holds Python too),
the chat keeps saying that the part is being built, and other chats wait. Seen on a computer: 4 of 4 times, up to the
step's time limit of 20 minutes.

So this small program looks on from outside, one for each CAD program. It is told when a step begins and ends. When a
step runs and neither the CAD program nor anything it started uses the processor (under 1 % of one core) for half a minute, it ends them;
Oakbloom says so in the chat and starts the CAD program again with the next step. A step that works, however slowly,
uses the processor all the time. Looks are counted, not the clock: a computer that slept is not taken for a step that
stands still. OAK_CAD_STILL_S sets the seconds (0: off).

Run by oak_cq.py: python oak_watch.py <process id> <seconds>; one byte on its input for each begin (b) and end (e).
"""
import os
import signal
import subprocess
import sys
import threading
import time


def _linux(pid):
    """{process id: processor time used} of the process and all it started, in seconds."""
    tick = os.sysconf('SC_CLK_TCK')
    of, used = {}, {}
    for d in os.listdir('/proc'):
        if not d.isdigit():
            continue
        try:
            with open(f'/proc/{d}/stat', 'rb') as f:
                x = f.read().rsplit(b')', 1)[1].split()
            of.setdefault(int(x[1]), []).append(int(d))
            used[int(d)] = (int(x[11]) + int(x[12])) / tick
        except (OSError, IndexError, ValueError):
            pass                                             # (it ended meanwhile)
    return _tree(pid, of, used.get)


def _windows(pid):
    import ctypes
    from ctypes import wintypes as w

    class Entry(ctypes.Structure):
        _fields_ = [('dwSize', w.DWORD), ('cntUsage', w.DWORD), ('pid', w.DWORD), ('heap', ctypes.c_size_t), ('module', w.DWORD),
                    ('threads', w.DWORD), ('parent', w.DWORD), ('prio', w.LONG), ('flags', w.DWORD), ('exe', ctypes.c_wchar * 260)]
    k = ctypes.WinDLL('kernel32', use_last_error=True)
    k.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    k.OpenProcess.restype = ctypes.c_void_p
    k.CloseHandle.argtypes = [ctypes.c_void_p]
    k.Process32FirstW.argtypes = k.Process32NextW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    k.GetProcessTimes.argtypes = [ctypes.c_void_p] + [ctypes.c_void_p] * 4

    def used(p):
        h = k.OpenProcess(0x1000, False, p)                  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return None
        try:
            t = [ctypes.c_ulonglong() for _ in range(4)]
            return (t[2].value + t[3].value) / 1e7 if k.GetProcessTimes(h, *[ctypes.byref(q) for q in t]) else None
        finally:
            k.CloseHandle(h)
    of = {}
    snap = k.CreateToolhelp32Snapshot(2, 0)                  # TH32CS_SNAPPROCESS
    try:
        e = Entry()
        e.dwSize = ctypes.sizeof(e)
        more = k.Process32FirstW(snap, ctypes.byref(e))
        while more:
            of.setdefault(e.parent, []).append(e.pid)
            more = k.Process32NextW(snap, ctypes.byref(e))
    finally:
        k.CloseHandle(snap)
    return _tree(pid, of, used)


def _tree(pid, of, used):
    out, todo = {}, [pid]
    while todo:
        p = todo.pop()
        if p in out or p == os.getpid():
            continue
        u = used(p)
        if u is None:
            continue
        out[p] = u
        todo += of.get(p, [])
    return out


usage = _windows if sys.platform == 'win32' else _linux


def watch(pid, seconds):
    state = {'busy': False, 'step': 0}

    def listen():
        while True:
            c = os.read(0, 1)
            if not c:
                os._exit(0)                                  # the CAD program is gone
            state['busy'] = c == b'b'
            state['step'] += 1
    threading.Thread(target=listen, daemon=True).start()
    looks, every = 10, max(0.1, seconds / 10)
    still, before, step = 0, None, None
    while True:
        time.sleep(every)
        if not state['busy'] or state['step'] != step:
            still, before, step = 0, None, state['step']
            continue
        now = usage(pid)
        if not now:
            continue
        still = still + 1 if before is not None and set(now) == set(before) and sum(now.values()) - sum(before.values()) < 0.01 * every else 0
        before = now
        if still >= looks and state['busy'] and state['step'] == step:
            sys.stderr.write(f'[oak_cq] the step has stood still for {seconds:.0f} s: ended\n')
            sys.stderr.flush()
            for p in sorted(now, key=lambda q: q == pid):    # (what it started first, the program itself last)
                try:
                    os.kill(p, signal.SIGTERM if sys.platform == 'win32' else signal.SIGKILL)
                except OSError:
                    pass
            return


def start():
    """For the CAD program: starts the watcher and returns a function to call with True when a step begins and False
    when it ends. Without a watcher (switched off, another system, it could not start) the function does nothing."""
    try:
        seconds = float(os.environ.get('OAK_CAD_STILL_S') or 30)
        if seconds <= 0 or not (sys.platform == 'win32' or sys.platform.startswith('linux')):
            return lambda busy: None
        p = subprocess.Popen([sys.executable, '-I', '-S', os.path.abspath(__file__), str(os.getpid()), str(seconds)], stdin=subprocess.PIPE,
                             stdout=subprocess.DEVNULL, bufsize=0, creationflags=0x08000000 if sys.platform == 'win32' else 0)   # CREATE_NO_WINDOW
    except Exception as e:
        sys.stderr.write(f'[oak_cq] no watcher: {str(e)[:120]}\n')
        return lambda busy: None

    def tell(busy):
        try:
            p.stdin.write(b'b' if busy else b'e')
        except OSError:
            pass
    return tell


if __name__ == '__main__':
    watch(int(sys.argv[1]), float(sys.argv[2]))
