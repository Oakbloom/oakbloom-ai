# Stands in for ArcAngel's inkling_server.py in tests (no Intel card needed): the same start arguments and the same HTTP as
# the real one, as far as Oakbloom uses it. What it does depends on the last question: "arc:<word>".
import argparse, json, os, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STATE = {'busy': False, 'ctx_used': 0, 'n_ctx': 0, 'last': None}


def note(o):
    if os.environ.get('FAKE_ARC_LOG'):
        with open(os.environ['FAKE_ARC_LOG'], 'a') as f:
            f.write(json.dumps(o) + '\n')


def make_handler(server, metrics_only=False):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass

        def _json(self, code, o):
            b = json.dumps(o).encode()
            self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)

        def do_GET(self):
            self._json(200, {'status': 'ok'} if self.path == '/health' else STATE)

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            note({'body': body})
            c = body['messages'][-1].get('content') or ''
            text = c if isinstance(c, str) else ' '.join(p.get('text', '') for p in c)
            do = text.split('arc:')[1].split()[0] if 'arc:' in text else ''
            if 'one word' in text or 'just the word' in text: words = ['ready']
            else: words = ['Hello ', 'from ', 'ArcAngel.']
            if do == 'big' and not body.get('stream'):
                return self._json(400, {'error': {'message': 'prompt of 70000 tokens does not fit the 65536-token context'}})
            last = {'prompt_tokens': 100, 'prompt_processed': 40, 'prompt_s': 0.1, 'completion_tokens': len(words), 'gen_s': 0.05, 'gen_tok_s': 75.5, 'spec_drafted': 8, 'spec_accepted': 6}
            use = {'prompt_tokens': 100, 'completion_tokens': len(words)}
            if ' late' in text: time.sleep(.9)
            if do == 'hang' or do == 'slow':                   # hang: a job died on the card, no word and no error
                for _ in range(40 if do == 'slow' else 600): time.sleep(.1); STATE['ctx_used'] += do == 'slow'
            if not body.get('stream'):
                STATE['last'] = last
                return self._json(200, {'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': ''.join(words)}, 'finish_reason': 'stop'}], 'usage': use, 'timings': last})
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()

            def say(delta, finish=None, **more):
                self.wfile.write(('data: ' + json.dumps({'choices': [{'index': 0, 'delta': delta, 'finish_reason': finish}], **more}) + '\n\n').encode()); self.wfile.flush()
            STATE['busy'] = True
            try:
                say({'role': 'assistant', 'content': ''})
                if do == 'big':
                    self.wfile.write(b'data: {"error":{"message":"prompt of 70000 tokens does not fit the 65536-token context"}}\n\n'); return
                if do == 'error':
                    self.wfile.write(b'data: {"error":{"message":"UR_RESULT_ERROR_DEVICE_LOST"}}\n\n'); return
                if do == 'die': print('error: the card was lost', flush=True); os._exit(3)
                if do in ('picture', 'video'):                 # asks Oakbloom to make one, as the real model does
                    say({'reasoning_content': 'I make it.'})
                    say({'tool_calls': [{'index': 0, 'id': 'c1', 'type': 'function', 'function': {'name': 'make_' + do, 'arguments': json.dumps({'prompt': 'A boat on a lake.'})}}]}); say({}, 'tool_calls', usage=use); self.wfile.write(b'data: [DONE]\n\n'); return
                if do == 'tool':
                    say({'reasoning_content': 'I use a tool.'})
                    for _ in range(8): time.sleep(.15); STATE['ctx_used'] += 10
                    say({'tool_calls': [{'index': 0, 'id': 'c1', 'type': 'function', 'function': {'name': 'x', 'arguments': '{}'}}]}); say({}, 'tool_calls', usage=use); self.wfile.write(b'data: [DONE]\n\n'); return
                for i, w in enumerate(words * (60 if do == 'long' else 1)):
                    if do == 'half' and i == 2: print('error: stopped half way', flush=True); os._exit(3)
                    say({'content': w}); time.sleep(.03)
                STATE['last'] = last
                say({}, 'stop', usage=use); self.wfile.write(b'data: [DONE]\n\n')
            except (BrokenPipeError, ConnectionResetError): note({'gone': True})
            finally: STATE['busy'] = False
    return H


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--port', type=int); p.add_argument('--host'); p.add_argument('--n-ctx', type=int)
    a, rest = p.parse_known_args()
    note({'start': sys.argv[1:], 'env': {k: v for k, v in os.environ.items() if k.startswith('Q4_') or k == 'OAK_TOKEN'}})
    if os.environ.get('FAKE_ARC_BROKEN') and os.path.exists(os.environ['FAKE_ARC_BROKEN']):
        sys.exit('engine: only 3.0 GiB of VRAM free, not enough')
    STATE['n_ctx'] = a.n_ctx
    print('qwen4: hot-expert cache %s of 256 experts per layer' % (0 if os.path.exists(os.environ.get('FAKE_ARC_FULL') or '/nonexistent') else 59), flush=True)
    print('cache: switched to a stashed conversation', flush=True)
    ThreadingHTTPServer((a.host, a.port), make_handler(None)).serve_forever()
