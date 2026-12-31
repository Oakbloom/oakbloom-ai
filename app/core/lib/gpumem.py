# Oakbloom - how much memory of its own an Intel graphics card has, asked from its Linux driver (2.158).
# python3 gpumem.py xe|i915 /dev/dri/renderD128   prints the bytes; 0 for a chip built into the processor (it shares the
# computer's memory). Prints nothing when the driver does not answer. Needs no rights beyond those every program has: this
# is the question the graphics libraries ask (drm/xe_drm.h and drm/i915_drm.h: the "memory regions" query). Changes nothing.
# python3 gpumem.py nvidia   (2.218) one line for each Nvidia card, as nvidia-smi writes it: name, MiB, place. Asked from the library behind
# nvidia-smi, because the driver can be installed without that program.
import ctypes, fcntl, os, struct, sys

XE_QUERY, I915_QUERY = 0xC0286440, 0xC0106479
REGION = 88          # bytes per region in both answers: u16 class (1 = the card's own memory) at 0, u64 size at 8


def xe(fd):
    def ask(size, addr):
        q = bytearray(struct.pack('=QIIQQQ', 0, 1, size, addr, 0, 0))      # 1 = memory regions
        fcntl.ioctl(fd, XE_QUERY, q, True)
        return struct.unpack_from('=I', q, 12)[0]
    size = ask(0, 0)
    data = ctypes.create_string_buffer(size)
    ask(size, ctypes.addressof(data))
    return data.raw, 8


def i915(fd):
    item = ctypes.create_string_buffer(24)

    def ask(size, addr):
        struct.pack_into('=QiIQ', item, 0, 4, size, 0, addr)               # 4 = memory regions
        fcntl.ioctl(fd, I915_QUERY, bytearray(struct.pack('=IIQ', 1, 0, ctypes.addressof(item))), True)
        size = struct.unpack_from('=i', item.raw, 8)[0]
        if size <= 0:
            raise OSError('no answer')
        return size
    size = ask(0, 0)
    data = ctypes.create_string_buffer(size)
    ask(size, ctypes.addressof(data))
    return data.raw, 16


def own_memory(raw, first):
    n = struct.unpack_from('=I', raw, 0)[0]
    if not n or first + n * REGION > len(raw):
        raise ValueError('unexpected answer')
    at = [first + i * REGION for i in range(n)]
    return sum(struct.unpack_from('=Q', raw, p + 8)[0] for p in at if struct.unpack_from('=H', raw, p)[0] == 1)


def nvidia():
    lib = ctypes.CDLL('libnvidia-ml.so.1')

    def ask(name, *args):
        if getattr(lib, name)(*args):
            raise OSError(name)
    ask('nvmlInit_v2')
    n = ctypes.c_uint()
    ask('nvmlDeviceGetCount_v2', ctypes.byref(n))
    for i in range(n.value):
        card, name = ctypes.c_void_p(), ctypes.create_string_buffer(96)
        memory, place = (ctypes.c_ulonglong * 3)(), ctypes.create_string_buffer(256)       # total, free, used; the place starts with its text
        ask('nvmlDeviceGetHandleByIndex_v2', i, ctypes.byref(card))
        ask('nvmlDeviceGetName', card, name, 96)
        ask('nvmlDeviceGetMemoryInfo', card, memory)
        ask('nvmlDeviceGetPciInfo_v3', card, place)
        print(f'{name.value.decode()}, {memory[0] >> 20}, {place.raw[:16].split(bytes(1))[0].decode()}')


if __name__ == '__main__':
    try:
        if sys.argv[1] == 'nvidia':
            nvidia()
            sys.exit(0)
        fd = os.open(sys.argv[2], os.O_RDWR | os.O_CLOEXEC)
        print(own_memory(*{'xe': xe, 'i915': i915}[sys.argv[1]](fd)))
    except (OSError, AttributeError, ValueError, KeyError, IndexError, struct.error):
        sys.exit(1)
