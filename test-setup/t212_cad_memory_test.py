"""oak_limit: Oakbloom's CAD program gives itself a share of the computer's memory that it cannot pass. A process that
keeps taking memory is refused at its share (here set to 1 GB by hand) and fails with a memory error; the computer
stays usable. Run by python itself (no CadQuery needed), on Linux and on Windows."""
import os
import subprocess
import sys

CAD = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'core', 'cad')
sys.path.insert(0, CAD)
import oak_limit  # noqa: E402

n = 0
GB = 1 << 30
# the share: half of the memory, not more than what the system can still hand out less 2 GB, never under 4 GB
assert oak_limit.share(32 * GB, 20 * GB) == 16 * GB, 'half of the memory'
assert oak_limit.share(32 * GB, 9 * GB) == 7 * GB, 'what can still be handed out less 2 GB'
assert oak_limit.share(8 * GB, 2 * GB) == 4 * GB, 'never under 4 GB'
n += 3
total, free = oak_limit.memory()
assert total and total > GB // 4, f'the computer says how much memory it has: {total}'
n += 1

EATER = r'''
import sys
sys.path.insert(0, sys.argv[1])
import oak_limit
got = oak_limit.limit()
print('LIMIT', got, flush=True)
keep, mb = [], 0
try:
    while mb < 6000:
        b = bytearray(50 << 20)
        for i in range(0, len(b), 4096):      # (touched, so that it is really taken)
            b[i] = 1
        keep.append(b)
        mb += 50
        print('MB', mb, flush=True)
    print('NOT STOPPED', flush=True)
except MemoryError:
    keep.clear()
    print('REFUSED', mb, flush=True)
'''


def eat(env):
    e = dict(os.environ, **env)
    r = subprocess.run([sys.executable, '-c', EATER, CAD], capture_output=True, text=True, timeout=300, env=e)
    lines = r.stdout.split('\n')
    mbs = [int(l.split()[1]) for l in lines if l.startswith('MB ')]
    return r, lines, (mbs[-1] if mbs else 0)


if sys.platform == 'win32' or sys.platform.startswith('linux'):
    r, lines, top = eat({'OAK_CAD_MEM_GB': '1', 'OAK_OFF': ''})
    assert lines[0] == f'LIMIT {GB}', f'the limit is set: {lines[:2]} {r.stderr[-300:]}'
    assert 'NOT STOPPED' not in r.stdout and top <= 3200, f'a process that keeps taking memory is stopped near its share (it got {top} MB)'
    assert any(l.startswith('REFUSED') for l in lines) or r.returncode != 0, f'it ends with a memory error: {lines[-3:]} {r.returncode}'
    n += 3
    # a child started by the limited program is held too (the design script's own Python)
    child = (r'''
import sys, subprocess
sys.path.insert(0, sys.argv[1])
import oak_limit
oak_limit.limit()
r = subprocess.run([sys.executable, '-c', "keep=[]\ntry:\n    while len(keep) < 120:\n        b = bytearray(50 << 20)\n        for i in range(0, len(b), 4096): b[i] = 1\n        keep.append(b)\n    print('NOT STOPPED')\nexcept MemoryError:\n    n = len(keep); keep.clear(); print('REFUSED', n * 50)"], capture_output=True, text=True)
print(r.stdout.strip() or 'DIED', flush=True)
''')
    r = subprocess.run([sys.executable, '-c', child, CAD], capture_output=True, text=True, timeout=300, env=dict(os.environ, OAK_CAD_MEM_GB='1', OAK_OFF=''))
    assert 'NOT STOPPED' not in r.stdout and r.stdout.strip(), f'a process it starts is held to the share too: {r.stdout[-200:]} {r.stderr[-200:]}'
    n += 1
    r2 = subprocess.run([sys.executable, '-c', 'import sys; sys.path.insert(0, sys.argv[1]); import oak_limit; print(oak_limit.limit())', CAD],
                        capture_output=True, text=True, env=dict(os.environ, OAK_OFF='', OAK_CAD_MEM_GB='0'))
    assert r2.stdout.strip() == 'None', f'0 by hand: no limit is set ({r2.stdout.strip()})'
    n += 1
    r2 = subprocess.run([sys.executable, '-c', 'import sys; sys.path.insert(0, sys.argv[1]); import oak_limit; print(oak_limit.limit())', CAD],
                        capture_output=True, text=True, env=dict(os.environ, OAK_OFF='cadmem', OAK_CAD_MEM_GB=''))
    assert r2.stdout.strip() == 'None', f'switched off: nothing is set ({r2.stdout.strip()})'
    n += 1
else:
    assert oak_limit.limit(GB) is None, 'nothing is done on other systems'
    n += 1
print(f't212_cad_memory_test: {n} passed')
