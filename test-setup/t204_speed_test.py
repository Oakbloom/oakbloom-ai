"""oak_speed: on Windows the CAD program asks for full processor speed for itself, and Windows has taken it.
Run by python itself (no CadQuery needed). Off Windows nothing is done and nothing fails."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'core', 'cad'))
import oak_speed  # noqa: E402

n = 0
if sys.platform != 'win32':
    assert oak_speed.full_speed() is None and oak_speed.speed_state() is None, 'nothing is done off Windows'
    n += 1
else:
    before = oak_speed.speed_state()
    assert before is not None, 'Windows tells how the process is held'
    assert oak_speed.full_speed() is True, 'Windows takes the ask'
    after = oak_speed.speed_state()
    assert after is not None and after[0] & 1 == 1 and after[1] & 1 == 0, f'speed is ours to decide and not held back: {before} -> {after}'
    assert oak_speed.full_speed() is True, 'asking again is fine'
    n += 4
print(f't204_speed_test: {n} passed')
