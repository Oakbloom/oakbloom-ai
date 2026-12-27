# Oakbloom - starts ArcAngel's own server (https://github.com/itstxl/arcangel, MIT) with a key in front of it (2.170).
# ArcAngel has no key of its own, so every program on the computer could use it, and read what is asked. Its code is not
# changed: only its request handler is wrapped. /health answers without the key, as llama.cpp's does.
#   python serve.py <ArcAngel's server folder> <the server's own arguments>     the key: OAK_ARC_KEY in the environment
import hmac
import os
import sys

server_dir = sys.argv[1]
key = os.environ.pop('OAK_ARC_KEY', '')
if len(key) < 32:
    sys.exit('serve.py: OAK_ARC_KEY is missing')
sys.path.insert(0, server_dir)
sys.argv = [os.path.join(server_dir, 'inkling_server.py')] + sys.argv[2:]
import inkling_server  # noqa: E402

make = inkling_server.make_handler


def make_locked(server, metrics_only=False):
    class Locked(make(server, metrics_only)):
        def allowed(self):
            got = (self.headers.get('Authorization') or '').encode('latin-1', 'replace')
            if hmac.compare_digest(got, b'Bearer ' + key.encode()):
                return True
            self.close_connection = True           # what was sent is not read
            self._json(401, {'error': {'message': 'wrong or missing key'}})
            return False

        def do_GET(self):
            if self.path == '/health' or self.allowed():
                super().do_GET()

        def do_POST(self):
            if self.allowed():
                super().do_POST()
    return Locked


inkling_server.make_handler = make_locked
inkling_server.main()
