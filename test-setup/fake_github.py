# test only: a tiny stand-in for api.github.com (releases of a private repo) on 127.0.0.1:9940.
# Serves ~/work/ghfake/oakbloom-<FAKE_GH_VER>.zip (default 2.27.5) as the asset of that release. Logs to ~/work/ghfake/log.jsonl.
# 2.29: a file "public" in that folder makes the repo public (no token needed); "baddigest" sends a wrong sha256 digest.
import hashlib, json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
GOOD = 'Bearer github_pat_' + 'A' * 50
D = os.path.expanduser('~/work/ghfake'); VER = os.environ.get('FAKE_GH_VER', '2.27.5'); ZIP = os.path.join(D, f'oakbloom-{VER}.zip')
def digest():
    if os.path.exists(os.path.join(D, 'baddigest')): return 'sha256:' + '0' * 64
    return 'sha256:' + hashlib.sha256(open(ZIP, 'rb').read()).hexdigest()
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body=b'', ctype='application/json', extra=None):
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body)))
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        auth = self.headers.get('Authorization')
        open(os.path.join(D, 'log.jsonl'), 'a').write(json.dumps({'path': self.path, 'auth': auth, 'accept': self.headers.get('Accept')}) + '\n')
        if self.path.startswith('/dl/'):
            return self.send(200, open(ZIP, 'rb').read(), 'application/octet-stream')
        public = os.path.exists(os.path.join(D, 'public'))
        if auth != GOOD and not (public and auth is None): return self.send(401, b'{"message":"Bad credentials"}')
        if self.path == '/repos/oakbloom/oakbloom-ai': return self.send(200, json.dumps({'full_name': 'oakbloom/oakbloom-ai', 'private': True}).encode())
        if self.path.startswith('/repos/oakbloom/oakbloom-ai/releases?'):
            if os.path.exists(os.path.join(D, 'none')): return self.send(200, b'[]')
            rel = [{'name': 'Oakbloom 2.99.0 beta', 'tag_name': 'v2.99.0', 'draft': False, 'prerelease': True, 'assets': [{'id': 99, 'name': 'oakbloom-2.99.0.zip', 'size': 10}]},
                   {'name': f'Oakbloom {VER}', 'tag_name': f'v{VER}', 'draft': False, 'prerelease': False, 'body': '- Faster start\n- Fixes for the Files panel', 'published_at': '2026-12-13T10:00:00Z',
                    'assets': [{'id': 77, 'name': f'oakbloom-{VER}.zip', 'size': os.path.getsize(ZIP), 'digest': digest(), 'browser_download_url': f'http://127.0.0.1:9940/dl/oakbloom-{VER}.zip'}, {'id': 78, 'name': 'test-setup.zip', 'size': 5}]},
                   {'name': 'old', 'tag_name': 'v2.26.0', 'draft': False, 'prerelease': False, 'assets': [{'id': 50, 'name': 'oakbloom-2.26.0.zip', 'size': 5}]}]
            return self.send(200, json.dumps(rel).encode())
        if self.path == '/repos/oakbloom/oakbloom-ai/releases/assets/77' and self.headers.get('Accept') == 'application/octet-stream':
            return self.send(302, b'', extra={'Location': f'http://127.0.0.1:9940/dl/oakbloom-{VER}.zip?sig=abc'})
        return self.send(404, b'{"message":"Not Found"}')
ThreadingHTTPServer(('127.0.0.1', 9940), H).serve_forever()
