"""A memory limit for Oakbloom's own CAD work.

The geometry kernel can run away on an odd shape and take memory without end. Seen on a laptop: one scan build took
all of the computer's memory in a few minutes, other programs crashed and the computer had to be restarted. The CAD
program therefore gives itself a share of the memory that it cannot pass: on Linux an address-space limit, on Windows
a job object with a limit for each process in it (the program puts itself into the job; the scripts it starts are in
it too). When the share is used up the build fails with a memory error and the computer stays usable.

The share: half of the computer's memory, not more than what the system can still hand out now (free memory and
room in its swap or page file; with a model loaded little memory is free, and builds ran in the page file before)
less 2 GB, and never under 4 GB (the biggest test scans need 1.3 to 2.7 GB).
OAK_CAD_MEM_GB sets it by hand (0: no limit); OAK_OFF=cadmem switches it off. A failure to set it is silent: the work
then runs as before.
"""
import os
import sys

GB = 1 << 30
_job = None                    # (Windows: the job's handle is kept open for as long as the process lives)


def memory():
    """(total, free): bytes of the computer's memory, and what the system can still hand out; or (None, None)."""
    try:
        if sys.platform == 'win32':
            import ctypes

            class Status(ctypes.Structure):
                _fields_ = [('dwLength', ctypes.c_ulong), ('dwMemoryLoad', ctypes.c_ulong)] + \
                           [(n, ctypes.c_ulonglong) for n in ('ullTotalPhys', 'ullAvailPhys', 'ullTotalPageFile', 'ullAvailPageFile',
                                                              'ullTotalVirtual', 'ullAvailVirtual', 'ullAvailExtendedVirtual')]
            st = Status()
            st.dwLength = ctypes.sizeof(st)
            if not ctypes.WinDLL('kernel32', use_last_error=True).GlobalMemoryStatusEx(ctypes.byref(st)):
                return None, None
            return int(st.ullTotalPhys), int(st.ullAvailPageFile)     # (what can still be committed: memory and page file)
        total = os.sysconf('SC_PHYS_PAGES') * os.sysconf('SC_PAGE_SIZE')
        free = None
        try:
            with open('/proc/meminfo') as f:
                for line in f:
                    if line.startswith(('MemAvailable:', 'SwapFree:')):
                        free = (free or 0) + int(line.split()[1]) * 1024
        except Exception:
            pass
        return int(total), free
    except Exception:
        return None, None


def share(total=None, free=None):
    """The bytes the CAD work may take, or None for no limit."""
    if 'cadmem' in os.environ.get('OAK_OFF', ''):
        return None
    by_hand = os.environ.get('OAK_CAD_MEM_GB')
    if by_hand:
        try:
            return int(float(by_hand) * GB) if float(by_hand) > 0 else None
        except ValueError:
            pass
    if total is None:
        total, free = memory()
    if not total:
        return None
    cap = 0.5 * total
    if free:
        cap = min(cap, free - 2 * GB)
    return int(max(cap, 4 * GB))


def limit(cap=None):
    """Sets the limit for this process (and, on Windows, the processes it starts). Returns the bytes set, None when
    there is no limit to set (switched off, unknown memory, a system without the means), False when the system refused."""
    global _job
    cap = share() if cap is None else cap
    if not cap:
        return None
    try:
        if sys.platform == 'win32':
            import ctypes
            from ctypes import wintypes

            class Basic(ctypes.Structure):
                _fields_ = [('PerProcessUserTimeLimit', ctypes.c_longlong), ('PerJobUserTimeLimit', ctypes.c_longlong), ('LimitFlags', wintypes.DWORD),
                            ('MinimumWorkingSetSize', ctypes.c_size_t), ('MaximumWorkingSetSize', ctypes.c_size_t), ('ActiveProcessLimit', wintypes.DWORD),
                            ('Affinity', ctypes.c_size_t), ('PriorityClass', wintypes.DWORD), ('SchedulingClass', wintypes.DWORD)]

            class Io(ctypes.Structure):
                _fields_ = [(n, ctypes.c_ulonglong) for n in ('ReadOperationCount', 'WriteOperationCount', 'OtherOperationCount',
                                                              'ReadTransferCount', 'WriteTransferCount', 'OtherTransferCount')]

            class Extended(ctypes.Structure):
                _fields_ = [('BasicLimitInformation', Basic), ('IoInfo', Io), ('ProcessMemoryLimit', ctypes.c_size_t), ('JobMemoryLimit', ctypes.c_size_t),
                            ('PeakProcessMemoryUsed', ctypes.c_size_t), ('PeakJobMemoryUsed', ctypes.c_size_t)]
            k = ctypes.WinDLL('kernel32', use_last_error=True)
            k.CreateJobObjectW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p]
            k.CreateJobObjectW.restype = ctypes.c_void_p
            k.SetInformationJobObject.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
            k.SetInformationJobObject.restype = wintypes.BOOL
            k.AssignProcessToJobObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
            k.AssignProcessToJobObject.restype = wintypes.BOOL
            k.GetCurrentProcess.restype = ctypes.c_void_p
            job = k.CreateJobObjectW(None, None)
            if not job:
                return False
            info = Extended()
            info.BasicLimitInformation.LimitFlags = 0x100    # JOB_OBJECT_LIMIT_PROCESS_MEMORY: each process in the job
            info.ProcessMemoryLimit = int(cap)
            if not k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):   # 9: JobObjectExtendedLimitInformation
                return False
            if not k.AssignProcessToJobObject(job, k.GetCurrentProcess()):
                return False
            _job = job
            return int(cap)
        if sys.platform.startswith('linux'):
            import resource
            soft, hard = resource.getrlimit(resource.RLIMIT_AS)
            # (address space, which is more than the memory in use: the kernel and numpy reserve room they never touch)
            want = int(cap) + 2 * GB
            if hard != resource.RLIM_INFINITY:
                want = min(want, hard)
            if soft != resource.RLIM_INFINITY and soft <= want:
                return int(soft)                             # (a tighter limit is already set)
            resource.setrlimit(resource.RLIMIT_AS, (want, hard))
            return int(cap)
        return None
    except Exception:
        return False
