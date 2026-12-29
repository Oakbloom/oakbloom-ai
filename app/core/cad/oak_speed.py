"""Full processor speed for Oakbloom's own CAD work on Windows.

Windows may run a background process only on a processor's slow (efficiency) cores. Seen on a laptop with fast and
slow cores: after an update from inside the app, Oakbloom's programs were started in a way Windows treats so, and a
scan build took three to five times as long. A process can tell Windows that it wants full speed for itself
(SetProcessInformation, ProcessPowerThrottling, EXECUTION_SPEED off); measured there, the same work then ran on the
fast cores again. Nothing is done on other systems, and a failure is silent: the work is then only slower.
"""
import sys

_POWER_THROTTLING = 4          # PROCESS_INFORMATION_CLASS.ProcessPowerThrottling
_EXECUTION_SPEED = 0x1         # PROCESS_POWER_THROTTLING_EXECUTION_SPEED


def _state():
    import ctypes

    class State(ctypes.Structure):
        _fields_ = [('Version', ctypes.c_ulong), ('ControlMask', ctypes.c_ulong), ('StateMask', ctypes.c_ulong)]
    k = ctypes.WinDLL('kernel32', use_last_error=True)
    k.GetCurrentProcess.restype = ctypes.c_void_p
    for f in (k.SetProcessInformation, k.GetProcessInformation):
        f.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong]
        f.restype = ctypes.c_int
    return ctypes, k, State


def full_speed():
    """Asks Windows not to slow this process down. True when Windows took it, False when not, None off Windows."""
    if sys.platform != 'win32':
        return None
    try:
        ctypes, k, State = _state()
        st = State(1, _EXECUTION_SPEED, 0)                  # we decide about speed (ControlMask), and it is not held back (StateMask 0)
        return bool(k.SetProcessInformation(k.GetCurrentProcess(), _POWER_THROTTLING, ctypes.byref(st), ctypes.sizeof(st)))
    except Exception:
        return False


def speed_state():
    """(ControlMask, StateMask) as Windows has them for this process, or None (off Windows, or it cannot be read)."""
    if sys.platform != 'win32':
        return None
    try:
        ctypes, k, State = _state()
        st = State(1, 0, 0)
        if not k.GetProcessInformation(k.GetCurrentProcess(), _POWER_THROTTLING, ctypes.byref(st), ctypes.sizeof(st)):
            return None
        return int(st.ControlMask), int(st.StateMask)
    except Exception:
        return None
