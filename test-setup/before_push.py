#!/usr/bin/env python3
"""Runs here what GitHub runs in the "Tests" check, several tests at a time, so that a fault shows before the push and not after.

    python3 test-setup/before_push.py            everything
    python3 test-setup/before_push.py t70 t129   only the tests whose line has one of these words

The list is read from .github/workflows/tests.yml, so nothing has to be kept in step. Windows tests need GitHub's Windows machine."""
import os, re, shutil, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
lines = open(os.path.join(root, '.github', 'workflows', 'tests.yml'), encoding='utf-8').read().split('\n')
jobs = [m.group(1) for l in lines if (m := re.match(r'\s+(?:run: )?((?:node|python3)(?: -B)? test-setup/.*)$', l))]
# A test line this program would not see must not be left out quietly.
seen = sum('test-setup/' in l and not l.lstrip().startswith('#') for l in lines)
if len(jobs) != seen: sys.exit(f'{seen} lines of tests.yml name a test, {len(jobs)} were understood: mend the pattern in before_push.py')
words = sys.argv[1:]
if words: jobs = [j for j in jobs if any(w in j for w in words)]

# As on GitHub's machine: no engine installed (some tests would start the real one) and an empty home folder.
home = tempfile.mkdtemp(prefix='oak-checks-'); real = os.path.expanduser('~')
env = dict(os.environ, HOME=home, PATH=os.pathsep.join(d for d in os.environ['PATH'].split(os.pathsep) if not d.startswith(real + os.sep)))
for k in [k for k in env if k.startswith('OAK_') or k == 'NODE_PATH']: del env[k]

limit = 2700 if env.get('CQ_PY') else 900   # with real CAD parts one test alone may take over 15 minutes beside the others

def run(job):
    t = time.time()
    try: p = subprocess.run(job, shell=True, cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=limit); code, out = p.returncode, p.stdout.decode('utf-8', 'replace')
    except subprocess.TimeoutExpired as e: code, out = f'no end after {limit // 60} minutes', (e.stdout or b'').decode('utf-8', 'replace')
    return job, code, out, time.time() - t

t0 = time.time(); bad = []
with ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
    for job, code, out, s in pool.map(run, jobs):
        if code: bad.append(job); print(f'FAILED ({code}, {s:.0f} s): {job}\n' + '\n'.join(out.rstrip().split('\n')[-25:]) + '\n', flush=True)
shutil.rmtree(home, ignore_errors=True)
print(f'{len(jobs) - len(bad)} of {len(jobs)} passed in {time.time() - t0:.0f} s' + (': do not push' if bad else ''))
sys.exit(1 if bad else 0)
