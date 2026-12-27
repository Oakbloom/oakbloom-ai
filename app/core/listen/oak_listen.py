# Oakbloom's listener (2.81): speech to text on the processor with whisper.cpp (through pywhispercpp), so the chat
# model keeps the graphics card. Qwen 4 cannot hear, so something small writes down what is said first.
#   1. Whisper tiny picks the language (about 0.5 s; Swedish or English, other languages pass through).
#   2. Swedish: KB-Whisper small from the Swedish National Library (9.5 % word errors on FLEURS Swedish, vs 24 % for
#      Whisper small and Gemma 4 E2B). Other languages: OpenAI Whisper small (7.4 % on FLEURS English).
#   3. Silero voice detection (in whisper.cpp): silence and fan noise give no text at all (without it, Whisper wrote
#      "Tack." and Gemma "Jag är Oakbloom" on plain noise; test 2026-12-18, /oakbloom/voice-test/results.md).
#      With whisper.cpp's default Silero settings the recording was cut too tightly and words at the edges were lost
#      (English 7.3 -> 10 % errors), so only pauses over 2 s are taken out and 0.8 s is kept around speech
#      (Swedish 10.1 %, English 7.1 %, the same as without Silero; noise still gives nothing).
# Runs as a small local web server on 127.0.0.1 only; every request needs the key Oakbloom gave it. It ends itself
# after --idle seconds without a request, so its memory (about 0.7 GB) is free while nobody speaks.
import argparse, base64, io, json, os, threading, time, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, required=True)
ap.add_argument('--models', required=True)
ap.add_argument('--key-file', required=True)
ap.add_argument('--idle', type=int, default=600)
ap.add_argument('--threads', type=int, default=0)
a = ap.parse_args()

KEY = open(a.key_file, encoding='utf-8').read().strip()
import numpy as np
from pywhispercpp.model import Model
import _pywhispercpp as pw

def threads():
    if a.threads > 0: return a.threads
    n = os.cpu_count() or 4
    return n if n <= 8 else min(8, n // 2)   # i9-9900K: 16 logical -> 8 (its real cores)
T = threads()
M = lambda f: os.path.join(a.models, f)
VAD = M('ggml-silero-v6.2.0.bin')
common = dict(n_threads=T, print_progress=False, print_realtime=False, print_timestamps=False, no_timestamps=True,
              greedy={'best_of': 1})         # whisper.cpp's default 5 retries made a sentence 2x slower, same words
# whisper.cpp's flash attention: the same words, about 15 % faster on the processor (KB-Whisper small, 5 sentences).
CTX = {'flash_attn': True}
t0 = time.time()
vad = pw.whisper_vad_default_params()
vad.speech_pad_ms, vad.min_silence_duration_ms = 800, 2000
common.update(vad=True, vad_model_path=VAD, vad_params=vad)
# Whisper tiny only guesses the language (about 0.5 s on a 4-core test machine).
tiny = Model(M('ggml-tiny-q5_1.bin'), redirect_whispercpp_logs_to=None, context_params=CTX, n_threads=T, print_progress=False)
small = Model(M('ggml-small-q5_1.bin'), redirect_whispercpp_logs_to=None, context_params=CTX, **common)
swedish = Model(M('kb-whisper-small-q5_0.bin'), redirect_whispercpp_logs_to=None, context_params=CTX, **common)
print(f'[listen] models loaded in {time.time() - t0:.1f} s, {T} threads', flush=True)

lock = threading.Lock()
last = [time.time()]

def pcm(data):
    w = wave.open(io.BytesIO(data))
    if w.getsampwidth() != 2: raise ValueError('the recording must be 16-bit WAV')
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    ch, rate = w.getnchannels(), w.getframerate()
    if ch > 1: x = x.reshape(-1, ch).mean(axis=1)
    if rate != 16000:                         # the window sends 16 kHz already; anything else is resampled simply
        n = int(len(x) * 16000 / rate); x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    return x

def pick_language(x):
    # Whisper tiny's language guess. Swedish vs English is clear-cut: on 80 test sentences tiny found every English one
    # at least 1000x likelier English than Swedish, and no Swedish one more than 3x likelier English. So English wins
    # only when it is 10x likelier (Whisper small alone called 1 of 40 Swedish sentences Spanish); a language other
    # than these two is used when tiny is sure of it.
    (top, p), probs = tiny.auto_detect_language(x)
    sv, en = float(probs.get('sv', 0)), float(probs.get('en', 0))
    if top not in ('sv', 'en') and p >= 0.6: return top
    return 'en' if en > 10 * sv else 'sv'

def transcribe(x, long=False):
    lang = pick_language(x)
    model = swedish if lang == 'sv' else small
    # A piece of an attached recording (2.113) is written down with time stamps on: whisper.cpp then goes on after the last
    # one, where it otherwise sometimes stopped after the first of two sentences (19 s piece, 14 of 28 words). Same speed.
    segs = model.transcribe(x, language=lang, no_timestamps=not long)
    return ' '.join(s.text.strip() for s in segs).strip(), lang

class H(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def send(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def ok_key(self):
        return self.headers.get('Authorization', '') == f'Bearer {KEY}'
    def do_GET(self):
        if self.path == '/health': return self.send(200, {'status': 'ok'})
        self.send(404, {'error': 'not found'})
    def do_POST(self):
        if not self.ok_key(): return self.send(401, {'error': 'wrong key'})
        if self.path != '/transcribe': return self.send(404, {'error': 'not found'})
        n = int(self.headers.get('Content-Length', '0') or 0)
        if n <= 0 or n > 8_000_000: return self.send(400, {'error': 'the recording is empty or too large'})
        try:
            body = json.loads(self.rfile.read(n))
            x = pcm(base64.b64decode(body.get('wav', '')))
        except Exception as e:
            return self.send(400, {'error': f'not a WAV recording ({e})'})
        with lock:
            last[0] = time.time(); t = time.time()
            try: text, lang = transcribe(x, body.get('long') is True)
            except Exception as e: return self.send(500, {'error': str(e)[:300]})
            last[0] = time.time()
        print(f'[listen] {len(x) / 16000:.1f} s of sound, {lang}, {time.time() - t:.1f} s', flush=True)
        self.send(200, {'text': text, 'lang': lang, 'seconds': round(time.time() - t, 1)})

srv = ThreadingHTTPServer(('127.0.0.1', a.port), H)
def idle():
    while True:
        time.sleep(15)
        if not lock.locked() and time.time() - last[0] > a.idle:
            print('[listen] idle, ending', flush=True); os._exit(0)
threading.Thread(target=idle, daemon=True).start()
print(f'[listen] ready on 127.0.0.1:{a.port}', flush=True)
srv.serve_forever()
