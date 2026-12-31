import json, time, sys, threading, queue
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
SUBS = []
LOCKED = set()
HEALED = False
INSTALLED = [m for m in __import__("os").environ.get("OAK_FAKE_MODELS", "").split(",") if m]
LOG = open(__import__('os').environ.get('OAK_REQS') or __import__('os').path.join(__import__('tempfile').gettempdir(), 'oak-reqs.jsonl'), 'a')
CUR = {"tokens": 0}
def chunk(delta, finish=None, timings=None):
    o = {"choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
    if finish: o["usage"] = {"prompt_tokens": CUR["tokens"], "completion_tokens": 10}
    if timings: o["timings"] = timings
    return ("data: " + json.dumps(o) + "\n\n").encode()
def draft_gone(model):
    import os
    try: lines = open(os.path.join(os.environ["OAK_DATA"], "models.ini"), encoding="utf-8").read().splitlines()
    except Exception: return False
    sec = None
    for l in lines:
        l = l.strip()
        if l.startswith("["): sec = l[1:-1]
        elif sec == model and l.startswith(("model-draft", "chat-template-file")):
            if not os.path.exists(l.split("=", 1)[1].strip()): return True
    return False

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path == '/models?reload=1':
            global HEALED; HEALED = True; LOCKED.clear(); print('RELOAD', flush=True); self.send_response(200); self.end_headers(); self.wfile.write(b'{}'); return
        if self.path.startswith('/props?'):
            from urllib.parse import urlparse, parse_qs
            qs = parse_qs(urlparse(self.path).query); mid = qs.get("model", [""])[0]
            LOG.write(json.dumps({"props": mid, "autoload": qs.get("autoload", [""])[0]}) + "\n"); LOG.flush()
            PROPS = {
              "gemma-small": {"chat_template": "{% if enable_thinking %}<|think|>{% endif %}...", "chat_template_caps": {"supports_reasoning_effort": False, "reasoning_effort_levels": [], "reasoning_effort_rejected": []}},
              "text-only": {"chat_template": "<start_of_turn>user ...", "chat_template_caps": {"supports_reasoning_effort": False, "reasoning_effort_levels": [], "reasoning_effort_rejected": []}},
              "Qwen4-35B-A3B-IQ4_XS": {"chat_template": "{% if reasoning_effort %}...", "chat_template_caps": {"supports_reasoning_effort": True, "reasoning_effort_levels": ["none", "low", "high", "xhigh"], "reasoning_effort_rejected": ["minimal", "medium", "max"]}},
            }
            loaded = {"gemma-small", "text-only"} | set(globals().get("NOW_LOADED", set()))
            if mid not in loaded or mid not in PROPS:
                self.send_response(400); self.end_headers(); self.wfile.write(b'{"error":{"message":"model is not loaded"}}'); return
            b = json.dumps(PROPS[mid]).encode(); self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b); return
        if self.path == '/health':
            self.send_response(200); self.end_headers(); self.wfile.write(b'{"status":"ok"}'); return
        if self.path in ('/v1/models', '/models'):
            base = [] if __import__("os").environ.get("FRESH") else [{"id": "Qwen4-35B-A3B-IQ4_XS", "status": {"value": "unloaded"}}, {"id": "unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M", "status": {"value": "unloaded"}}, {"id": "gemma-small", "status": {"value": "loaded"}}, {"id": "text-only", "status": {"value": "loaded"}}, {"id": "ggml-org/Kev-0.8B-GGUF:Q8_0", "status": {"value": "unloaded"}}, {"id": "ggml-org/gemma-4-12B-it-GGUF:Q4_0", "status": {"value": "unloaded"}}, {"id": "ggml-org/gemma-4-E2B-it-GGUF:Q8_0", "status": {"value": "unloaded"}}]
            b = json.dumps({"data": base + [{"id": m, "status": {"value": "unloaded"}, "can_remove": m not in LOCKED} for m in INSTALLED]}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b)
        elif self.path == '/models/sse':
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            q = queue.Queue(); SUBS.append(q)
            try:
                while True:
                    ev = q.get()
                    self.wfile.write(("data: " + json.dumps(ev) + "\n\n").encode()); self.wfile.flush()
            except Exception: pass
            finally: SUBS.remove(q)
        else: self.send_response(404); self.end_headers()
    def do_DELETE(self):
        from urllib.parse import urlparse, parse_qs
        mid = parse_qs(urlparse(self.path).query).get("model", [""])[0]
        if mid in INSTALLED and mid not in LOCKED: INSTALLED.remove(mid); self.send_response(200)
        else: self.send_response(404)
        self.end_headers()
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/models':
            mid = body["model"]
            LOG.write(json.dumps({"download": mid, "sidecars": body.get("sidecars")}) + "\n"); LOG.flush()   # 2.117
            def run():
                total = 3_000_000_000
                for i in range(1, 11):
                    time.sleep(0.4)
                    for q in list(SUBS): q.put({"event": "download_progress", "model": mid.split(':')[0], "data": {"progress": {"https://hf/x.gguf": {"done": total * i // 10, "total": total}}}})
                INSTALLED.append(mid); LOCKED.add(mid)
                for q in list(SUBS): q.put({"event": "download_finished", "model": mid, "data": {}})
            threading.Thread(target=run, daemon=True).start()
            self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b'{"success":true}'); return
        if self.path == '/tts':
            import struct, math
            if not body.get("model"):   # as the real engine from b13499 on: started with -hf it wants the name (the test PC, 2026-12-23)
                self.send_response(400); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b'{"error":{"code":400,"message":"model name is missing from the request","type":"invalid_request_error"}}'); return
            LOG.write(json.dumps({"tts": body}) + "\n"); LOG.flush()
            rate = 24000; n = int(rate * float(__import__("os").environ.get("TTS_SEC", "0.6")))
            data = b''.join(struct.pack('<h', int(3000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(n))
            hdr = b'RIFF' + struct.pack('<I', 36 + len(data)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, rate, rate * 2, 2, 16) + b'data' + struct.pack('<I', len(data))
            time.sleep(0.3)
            self.send_response(200); self.send_header('Content-Type', 'audio/wav'); self.send_header('Content-Length', str(len(hdr + data))); self.end_headers(); self.wfile.write(hdr + data); return
        if self.path == '/test/unlock':
            LOCKED.clear(); self.send_response(200); self.end_headers(); return
        if body.get("model") == "gemma-small" and not HEALED and self.path.endswith('/chat/completions'):
            self.send_response(500); self.send_header('Content-Type','application/json'); self.end_headers()
            self.wfile.write(b'{"error":{"code":500,"message":"model name=gemma-small failed to load","type":"server_error"}}'); return
        # As the real engine (the test PC, 2026-12-21): a guess-ahead file that is gone stops the whole model.
        if self.path.endswith('/chat/completions') and draft_gone(body.get("model")):
            self.send_response(500); self.send_header('Content-Type','application/json'); self.end_headers()
            self.wfile.write(json.dumps({"error": {"code": 500, "message": f"model name={body.get('model')} failed to load", "type": "server_error"}}).encode()); return
        if self.path == '/models/unload':
            self.send_response(200); self.end_headers(); return
        if not body.get("stream"):
            msgs = body["messages"]; last = msgs[-1]["content"]
            if body.get("tools"):
                msg = {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "get_weather", "arguments": "{\"city\": \"Stockholm\"}"}}]}
            elif "code word for item" in last:
                import re
                n = int(re.search(r"item (\d+)\?", last).group(1)); words = ['amber','birch','cedar','delta','ember','fjord','grove','heron','iris','juniper','kestrel','lumen']
                msg = {"role": "assistant", "content": f"{words[n % 12]}-{(n * 7919) % 1000}"}
            else:
                msg = {"role": "assistant", "content": "ready"}
            time.sleep(0.3)
            out = {"choices": [{"message": msg}], "timings": {"prompt_n": 6150, "prompt_ms": 28000, "prompt_per_second": 219.6, "predicted_per_second": 22.4}}
            b = json.dumps(out).encode(); self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b); return
        LOG.write(json.dumps(body) + "\n"); LOG.flush()
        globals().setdefault("NOW_LOADED", set()).add(body.get("model"))
        if body.get("model", "").startswith("ggml-org/Kev"):
            b = json.dumps({"error": {"code": 501, "message": "This model is a decision model without text generation", "type": "not_supported_error"}}).encode()
            self.send_response(501); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b); return
        msgs = body["messages"]; last = msgs[-1]
        def _chars(ms):
            n = 0
            for m in ms:
                c = m.get("content")
                if isinstance(c, str): n += len(c)
                elif isinstance(c, list): n += sum(len(p.get("text", "")) for p in c if p.get("type") == "text")
                if m.get("tool_calls"): n += len(json.dumps(m["tool_calls"]))
            return n + (len(json.dumps(body["tools"])) if body.get("tools") else 0)
        CUR["tokens"] = int(_chars(msgs) / 2.5)
        NCTX = int(__import__("os").environ.get("FAKE_NCTX", "0") or 0)
        if NCTX and body.get("model") == "text-only" and CUR["tokens"] > NCTX:
            LOG.write(json.dumps({"overflow": CUR["tokens"]}) + "\n"); LOG.flush()
            b = json.dumps({"error": {"code": 400, "message": f"request ({CUR['tokens']} tokens) exceeds the available context size ({NCTX} tokens), try increasing it", "type": "exceed_context_size_error", "n_prompt_tokens": CUR["tokens"], "n_ctx": NCTX}}).encode()
            self.send_response(400); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b); return
        has_img = any(isinstance(m.get("content"), list) for m in msgs)
        if has_img and body["model"] == "text-only":
            b = json.dumps({"error": {"code": 500, "message": "image input is not supported - hint: if this is unexpected, you may need to provide the mmproj"}}).encode()
            self.send_response(500); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b); return
        if any(isinstance(m.get("content"), list) and any(p.get("type") == "input_audio" for p in m["content"]) for m in msgs):
            parts = [p for m in msgs if isinstance(m.get("content"), list) for p in m["content"]]
            wavb = [p for p in parts if p.get("type") == "input_audio"][0]["input_audio"]["data"]
            import base64 as _b; raw = _b.b64decode(wavb)
            print("AUDIO", len(raw), raw[:4], raw[8:12], int.from_bytes(raw[24:28],"little"), body.get("model"), flush=True)
            self.send_response(200); self.send_header('Content-Type','text/event-stream'); self.end_headers()
            self.wfile.write(chunk({"content": "Hej Oakbloom, det h\u00e4r \u00e4r ett test."}))
            self.wfile.write(chunk({}, "stop", {"predicted_per_second": 20, "predicted_n": 8, "prompt_n": 50, "prompt_ms": 100}))
            self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.44 "page test": opens a page tool (kept hidden by Oakbloom), then measures through it.
        if not str(msgs[0]["content"]).startswith("You name chats") and isinstance(last.get("content"), str) and "page test" in " ".join(str(m.get("content")) for m in msgs if m.get("role") == "user" and isinstance(m.get("content"), str))[-200:]:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lu = max(i for i, m in enumerate(msgs) if m.get("role") == "user")
            lt = [m for m in msgs[lu:] if m.get("role") == "tool"]
            say = lambda t: (self.wfile.write(chunk({"content": t})), self.wfile.write(chunk({}, "stop")), self.wfile.write(b"data: [DONE]\n\n"))
            if lt and "not connected yet" in str(lt[-1]["content"]): say("I need your OK in Page tool first. PAGE-WAIT"); return
            if lt and "width" in str(lt[-1]["content"]): say("Measured: " + str(lt[-1]["content"])[:60] + " PAGE-OK"); return
            if lt and ("opened the default browser" in str(lt[-1]["content"]) or "Error" in str(lt[-1]["content"])): say("WRONG: " + str(lt[-1]["content"])[:80] + " PAGE-BAD"); return
            name = "page_tool__pagetool_open" if not lt else "page_tool__measure"
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "g" + str(int(time.time()*1000)), "type": "function", "function": {"name": name, "arguments": "{}"}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.44 "part test": the model looks at the added STL, then compares it with itself, then answers.
        if not str(msgs[0]["content"]).startswith("You name chats") and "part test" in " ".join(str(m.get("content")) for m in msgs if m.get("role") == "user" and isinstance(m.get("content"), str)):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            names = [t["function"]["name"] for t in body.get("tools", [])]
            lt = [m for m in msgs if m.get("role") == "tool"]
            imgs = sum(1 for m in msgs if m.get("role") == "user" and isinstance(m.get("content"), list) and any(c.get("type") == "image_url" for c in m["content"]))
            LOG.write(json.dumps({"part_tools": [n for n in names if n in ("view_part", "find_features", "compare_to_scan")], "tool_results": len(lt), "images_to_model": imgs}) + "\n"); LOG.flush()
            if "view_part" not in names:
                self.wfile.write(chunk({"content": "NO view_part"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            if len(lt) == 0:
                call = {"name": "view_part", "arguments": json.dumps({"path": "/parts/bracket.stl"})}
            elif len(lt) == 1:
                call = {"name": "find_features", "arguments": json.dumps({"path": "/parts/flange45.stl"})}
            elif len(lt) == 2:
                call = {"name": "compare_to_scan", "arguments": json.dumps({"model": "bracket.stl", "scan": "/parts/bracket.stl"})}
            else:
                self.wfile.write(chunk({"content": "I looked at the part and compared it. PART-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "p" + str(int(time.time()*1000)), "type": "function", "function": call}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # "make a video ...": the video tool (2.115), then a short answer. "sharp" and "tall" in the message choose the size.
        lastq = next((m["content"] for m in reversed(msgs) if m.get("role") == "user" and isinstance(m.get("content"), str)), "")
        if __import__("re").search(r"(?i)make a [a-z ]*video", lastq) and body.get("tools"):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            names = [t["function"]["name"] for t in body["tools"]]
            if last.get("role") == "tool": self.wfile.write(chunk({"content": "The video is ready. " + ("VIDEO-OK" if last["content"].startswith("Done") else "It did not work.")})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            if "make_video" not in names: self.wfile.write(chunk({"content": "NO make_video"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            args = {"prompt": "A red wooden boat drifts on a calm lake at sunrise. Mist rises from the water, the camera glides slowly past. Water laps against the hull and a bird calls.", "shape": "portrait" if "tall" in lastq else "landscape", "sharp": "sharp" in lastq}
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "v" + str(int(time.time()*1000)), "type": "function", "function": {"name": "make_video", "arguments": json.dumps(args)}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if __import__("re").search(r"(?i)make (me )?a song", lastq) and body.get("tools"):   # music
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            names = [t["function"]["name"] for t in body["tools"]]
            if last.get("role") == "tool": self.wfile.write(chunk({"content": "The song is ready. " + ("MUSIC-OK" if last["content"].startswith("Done") else "It did not work.")})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            if "make_music" not in names: self.wfile.write(chunk({"content": "NO make_music"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            args = {"title": "Summer by the lake", "style": "Warm acoustic pop, female voice, 100 bpm", "lyrics": "[Verse]\nMorning on the water\n[Chorus]\nSummer by the lake", "language": "en"}
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "m" + str(int(time.time()*1000)), "type": "function", "function": {"name": "make_music", "arguments": json.dumps(args)}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if __import__("re").search(r"(?i)(read|voice) .*(aloud into a file|over the video)", lastq) and body.get("tools"):   # 2.120
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            names = [t["function"]["name"] for t in body["tools"]]
            if last.get("role") == "tool": self.wfile.write(chunk({"content": "The speech is ready. " + ("SPEECH-OK" if last["content"].startswith("Done") else "It did not work.")})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            if "make_speech" not in names: self.wfile.write(chunk({"content": "NO make_speech"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            args = {"text": "Hej och välkommen. Så här fint är det vid sjön en tidig morgon, när dimman lättar och allt är alldeles stilla.", "over_video": "video" in lastq}
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "s" + str(int(time.time()*1000)), "type": "function", "function": {"name": "make_speech", "arguments": json.dumps(args)}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if isinstance(last.get("content"), list) and "__screenshot call returned" in json.dumps(last["content"]):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            n = sum(1 for p in last["content"] if p["type"] == "image_url")
            self.wfile.write(chunk({"content": f"I can see {n} picture of the part. Made a 40 x 20 x 5 mm box in the CAD program. CAD-DONE"}))
            self.wfile.write(chunk({}, "stop", {"predicted_n": 12, "predicted_per_second": 20.0, "prompt_n": 230, "prompt_ms": 3000})); self.wfile.write(b"data: [DONE]\n\n"); return
        if isinstance(last.get("content"), list) and not any("web test [" in str(m.get("content")) for m in msgs):
            n = sum(1 for p in last["content"] if p["type"] == "image_url")
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            for t in [f"I can see {n} image(s). ", "It looks like a **red square**."]:
                self.wfile.write(chunk({"content": t})); self.wfile.flush()
            self.wfile.write(chunk({}, "stop", {"predicted_n": 12, "predicted_per_second": 20.0, "prompt_n": 230, "prompt_ms": 3000})); self.wfile.write(b"data: [DONE]\n\n"); return
        if isinstance(last.get("content"), str):
            text = last["content"]
        # 2.39: the context fills up. "roomy test": cut off once (finish_reason length), then fine after the automatic
        # message; "roomy forever": always cut off; "parse test": llama.cpp's error for a tool call cut off half way.
        _users = " ".join(str(m.get("content")) for m in msgs if m.get("role") == "user")
        _naming = str(msgs[0]["content"]).startswith("You name chats")
        # 2.46: notes of a long job's earlier steps (keeps the values it finds in the steps)
        if str(msgs[0]["content"]).startswith("You write working notes"):
            import re as _re
            vals = sorted(set(_re.findall(r"SUMMARY: [^\n\\]*", str(msgs[1]["content"]))))[:3]
            LOG.write(json.dumps({"notes": True, "chars": len(str(msgs[1]["content"]))}) + "\n"); LOG.flush()
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            self.wfile.write(chunk({"content": "## Goal\nMeasure the part\n## Values found\n" + "\n".join("- " + v for v in vals) + "\n## Next steps\n1. Build it"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.48: a connected program that is not in use in this chat must be switched on first (use_program).
        _tn = [t["function"]["name"] for t in body.get("tools", [])] if body.get("tools") else []
        if not _naming and "use_program" in _tn and not any("__" in n for n in _tn) and any(k in _users for k in ("notes test", "lazy test", "pi test", "page test", "connector test")):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            prog = [t for t in body["tools"] if t["function"]["name"] == "use_program"][0]["function"]["parameters"]["properties"]["name"]["enum"][0]
            LOG.write(json.dumps({"use_program": prog, "names": _tn}) + "\n"); LOG.flush()
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "u" + str(int(time.time()*1000)), "type": "function", "function": {"name": "use_program", "arguments": json.dumps({"name": prog})}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.101 "big test": a program with 120 tools (fake_big_mcp.js). The user names it, so it is on without use_program;
        # the model finds a tool, runs it with a number sent as text, reads the program's guidance, and answers.
        if not _naming and "big test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            sysmsg = str(msgs[0].get("content"))
            LOG.write(json.dumps({"big": len(lt), "names": _tn, "listed": "has 120 tools" in sysmsg and "fit_plane" in sysmsg, "tools_chars": len(json.dumps(body.get("tools", []))), "sys_chars": len(sysmsg)}) + "\n"); LOG.flush()
            steps = [("search_tools", {"query": "fit a plane"}), ("call_tool", {"name": "fit_plane", "args": {"name": "top", "tolerance": "0.2"}}), ("call_tool", {"name": "get_reconstruction_guidance", "args": {"topic": "planes"}})]
            if len(lt) < len(steps) and "call_tool" in _tn:
                call = steps[len(lt)]
                self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "g" + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
            ok = len(lt) >= 3
            self.wfile.write(chunk({"content": f"Listed: {'has 120 tools' in sysmsg}. Found: {ok and 'bigcad__fit_plane' in str(lt[0]['content'])}. Ran: {ok and 'fit_plane done' in str(lt[1]['content']) and chr(34) + 'tolerance' + chr(34) + ':0.2' in str(lt[1]['content'])}. Guidance: {ok and 'END OF GUIDANCE' in str(lt[2]['content'])}. Tools sent: {len(_tn)}. BIG-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.110 "web test [[tool, args], ...]": the steps of a made-up model in the browser pane. A number written "@Name" is
        # looked up in what the tools gave so far, as a model would read it.
        _web = [m for m in msgs if m.get("role") == "user" and "web test [" in str(m.get("content"))]
        if not _naming and _web:
            import re as _re
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            at = max(i for i, m in enumerate(msgs) if m in _web); lt = [str(m.get("content")) for m in msgs[at:] if m.get("role") == "tool"]
            raw = str(_web[-1]["content"]); steps = json.JSONDecoder().raw_decode(raw[raw.index("web test [") + 9:])[0]
            LOG.write(json.dumps({"web": len(lt), "names": _tn, "rule": "same browser" in str(msgs[0].get("content")), "last": lt[-1] if lt else "", "pics": [p["image_url"]["url"] for m in msgs if isinstance(m.get("content"), list) for p in m["content"] if p.get("type") == "image_url"]}) + "\n"); LOG.flush()
            if len(lt) < len(steps):
                name, args = steps[len(lt)]; args = dict(args)
                if isinstance(args.get("n"), str):
                    hits = [m for t in reversed([str(m.get("content")) for m in msgs if m.get("role") == "tool"]) for m in _re.findall(r"\[(\d+) ([^\]]*)\]", t) if args["n"][1:].lower() in m[1].lower()]
                    args["n"] = int(hits[0][0]) if hits else 9999
                self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "w" + str(int(time.time()*1000)), "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"content": "WEB-DONE " + str(len(lt))})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.46 "notes test": a long job with long results until Oakbloom writes notes; then the answer says whether the notes came.
        if not _naming and "notes test" in " ".join(str(m.get("content")) for m in msgs if m.get("role") == "user"):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            got = [m for m in msgs if m.get("role") == "assistant" and "My notes of the steps so far" in str(m.get("content"))]
            steps = sum(1 for m in msgs if m.get("role") == "assistant" and m.get("tool_calls"))
            LOG.write(json.dumps({"notestest": steps, "tools_sent": len(lt), "notes_in": bool(got)}) + "\n"); LOG.flush()
            if got or steps >= 30:
                self.wfile.write(chunk({"content": f"Notes received: {bool(got)}; value kept: {'SUMMARY: two bores of 5.33' in str(got[0]['content']) if got else False}; steps sent: {len(lt)}. NOTES-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"content": f"Step {steps + 1}. " + " ".join(f"Face {i} of step {steps} measures {(i * 1.37 + steps * 0.11):.2f} mm, {['as planned', 'close to plan', 'a little off', 'within noise'][(i + steps) % 4]}." for i in range(30)), "tool_calls": [{"index": 0, "id": "n" + str(int(time.time()*1000)), "type": "function", "function": {"name": "fakecad__inspect_design", "arguments": json.dumps({"long": True, "spot": steps})}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # "full test": one tool call, then the chat no longer fits (llama.cpp's 400), fine after the automatic message.
        # "silent test": starts writing, then the engine hangs (OAK_STALL_MS makes the Core give up quickly in tests).
        # "reading hang": reports reading progress once, then hangs; "ping hang": only keep-alive pings, no data.
        if not _naming and ("reading hang" in _users or "ping hang" in _users):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            LOG.write(json.dumps({"hang": True, "return_progress": body.get("return_progress")}) + "\n"); LOG.flush()
            if "reading hang" in _users:
                self.wfile.write(("data: " + json.dumps({"choices": [], "prompt_progress": {"total": 20000, "cache": 0, "processed": 4096, "time_ms": 900}}) + "\n\n").encode()); self.wfile.flush()
                time.sleep(9); return
            for _ in range(12):
                try: self.wfile.write(b": ping\n\n"); self.wfile.flush()
                except Exception: return
                time.sleep(1)
            return
        if not _naming and "silent test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            self.wfile.write(chunk({"content": "Starting to"})); self.wfile.flush(); time.sleep(8); return
        # "repeat test": the model keeps calling the same read-only connector step; Oakbloom must stop it on the third.
        # "alike test": the same step with slightly different numbers each time; Oakbloom adds a note from the 6th.
        # 2.40 "suggest test": the model suggests the Demo CAD tool, then answers.
        if not _naming and "suggest test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            names = [t["function"]["name"] for t in body.get("tools", [])]
            sug = [t for t in body.get("tools", []) if t["function"]["name"] == "suggest_tool"]
            LOG.write(json.dumps({"suggest_tool": bool(sug), "enum": sug[0]["function"]["parameters"]["properties"].get("id", {}).get("enum") if sug else None}) + "\n"); LOG.flush()
            if last["role"] == "tool":
                self.wfile.write(chunk({"content": "Demo CAD would let me build it. Add it with the button, then ask again. SUGGEST-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            if not sug:
                self.wfile.write(chunk({"content": "NO suggest_tool"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "s" + str(int(time.time()*1000)), "type": "function", "function": {"name": "suggest_tool", "arguments": json.dumps({"id": "demo", "reason": "It can build the bracket you described as a solid part."})}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.174 "pc test": works on the computer itself; the steps come from the message, one JSON [name, arguments] per line.
        if not _naming and "pc test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            last = max(i for i, m in enumerate(msgs) if m.get("role") == "user")
            lt = [m for m in msgs[last:] if m.get("role") == "tool"]
            c = msgs[last]["content"]; c = c if isinstance(c, str) else " ".join(p.get("text", "") for p in c)
            seq = [json.loads(l) for l in c.split("\n") if l.startswith("[\"")]
            if "with this command, then use it" in c:            # 2.182: the yes from an install card
                seq = [["run_command", {"command": c.split("what I asked: ", 1)[1].split("\n")[0]}]]
            LOG.write(json.dumps({"pc_tools": [t["function"]["name"] for t in body.get("tools", [])], "system": msgs[0]["content"], "results": [m["content"] for m in lt]}) + "\n"); LOG.flush()
            if len(lt) >= len(seq):
                said = next((json.loads(l)["answer"] for l in c.split("\n") if l.startswith('{"answer"')), "")      # an answer of its own, in small pieces
                for k in range(0, len(said), 3): self.wfile.write(chunk({"content": said[k:k + 3]}))
                self.wfile.write(chunk({"content": "All steps are **done**. PC-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            call = seq[len(lt)]
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "pc" + str(len(lt)) + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.72 "clone test": the standard workspace has no terminal; the model is told it needs the Full workspace.
        if not _naming and "clone test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            names = [t["function"]["name"] for t in body.get("tools", [])]
            LOG.write(json.dumps({"clone_tools": names, "last_tool": lt[-1]["content"][:600] if lt else None}) + "\n"); LOG.flush()
            seq = [("use_workspace", {}), ("run_command", {"command": "git clone https://github.com/pallets/itsdangerous && cd itsdangerous && python -m pytest"})]
            if len(lt) >= len(seq):
                ok = "needs the Full workspace" in lt[-1]["content"]
                self.wfile.write(chunk({"content": "Cloning and running a repository needs the Full workspace; the button above sets it up. " + ("CLONE-OK" if ok else "CLONE-NO-HINT")})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            call = seq[len(lt)]
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "k" + str(len(lt)) + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.68 "window test": builds a plate in SolidCraft (the user's window or the hidden copy).
        if not _naming and "window test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            seq = [("solidcraft__call_command", {"id": "file.new", "params": {}}), ("solidcraft__batch", {"commands": [{"command": "sketch.create", "params": {"name": "base", "plane": "XY"}}, {"command": "solid.extrude", "params": {"sketch": "base", "distance": 5}}]}), ("solidcraft__inspect_design", {})]
            if len(lt) >= len(seq):
                self.wfile.write(chunk({"content": "The plate is built: 40 x 20 x 5 mm. WINDOW-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            call = seq[len(lt)]
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "w" + str(len(lt)) + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.42 "registry test": the model looks in the MCP Registry, then suggests an unchecked tool.
        if not _naming and "registry test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            if len(lt) >= 2:
                self.wfile.write(chunk({"content": "Widget MCP is unchecked, but it could do this. REGISTRY-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            call = ("find_tool", {"query": "widget"}) if not lt else ("suggest_tool", {"registry": "io.github.x/widget-mcp", "reason": "It can count widgets for you."})
            LOG.write(json.dumps({"registry_step": call[0], "last": str(lt[-1]["content"])[:300] if lt else ""}) + "\n"); LOG.flush()
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "r" + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if not _naming and "alike test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            if (lt and "this kind of step" in str(lt[-1]["content"])) or len(lt) >= 9:
                self.wfile.write(chunk({"content": f"Moved on after {len(lt)} similar steps. ALIKE-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            names = [t["function"]["name"] for t in body.get("tools", [])]
            ins = [n for n in names if n.endswith("__inspect_design")]
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "a" + str(int(time.time()*1000)), "type": "function", "function": {"name": ins[0] if ins else "NONE", "arguments": json.dumps({"spot": 10 + len(lt) * 0.1})}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        # 2.46 "pi test": a misspelt tool name (runs the right tool), a tool that does not exist (closest names, nothing run),
        # a long result (the model gets its start and end), then read_result for a word in the left-out middle.
        # "lazy test" (2.47: the connector's tools are sent in a short form): the model reads one with tool_help (full arguments as text; it is
        # declared), calls it, and answers with what it saw.
        if not _naming and "lazy test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool" and "is on for this chat" not in str(m.get("content"))]
            names = [t["function"]["name"] for t in body.get("tools", [])]
            sysmsg = str(msgs[0].get("content"))
            LOG.write(json.dumps({"lazy": len(lt), "names": names, "listed": "fakecad__inspect_design:" in sysmsg}) + "\n"); LOG.flush()
            if len(lt) == 0: call = ("tool_help", {"names": ["fakecad__inspect_design"]})
            elif len(lt) == 1: call = ("fakecad__inspect_design", {})
            else:
                self.wfile.write(chunk({"content": f"Help: {'Parameters' in str(lt[0]['content'])}. Ran: {'bodies' in str(lt[1]['content'])}. LAZY-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "l" + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if not _naming and "pi test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            names = [t["function"]["name"] for t in body.get("tools", [])]
            ins = [n for n in names if n.endswith("__inspect_design")] or ["fakecad__inspect_design"]   # 2.46: may be listed by name only
            LOG.write(json.dumps({"pi": len(lt), "has_read_result": "read_result" in names, "last": str(lt[-1]["content"])[-400:] if lt else ""}) + "\n"); LOG.flush()
            steps = [(ins[0].replace("__", "_").upper() if ins else "NONE", {}), ("mesh_find_planes", {}), (ins[0] if ins else "NONE", {"long": True})]
            if len(lt) < 3: call = steps[len(lt)]
            elif len(lt) == 3:
                import re as _re
                mm = _re.search(r"read_result \(step (\d+)\)", str(lt[-1]["content"]))
                call = ("read_result", {"step": int(mm.group(1)) if mm else 0, "find": "face 500"})
            else:
                end = "SUMMARY" in str(lt[2]["content"]); mid = "face 500:" in str(lt[3]["content"])
                self.wfile.write(chunk({"content": f"End kept: {end}. Middle read: {mid}. PI-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "p" + str(int(time.time()*1000)), "type": "function", "function": {"name": call[0], "arguments": json.dumps(call[1])}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if not _naming and "repeat test" in _users:
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            lt = [m for m in msgs if m.get("role") == "tool"]
            LOG.write(json.dumps({"repeat": len(lt), "last": str(lt[-1]["content"])[-160:] if lt else ""}) + "\n"); LOG.flush()
            if (lt and "Not run again" in str(lt[-1]["content"])) or len(lt) >= 6:
                self.wfile.write(chunk({"content": f"Stopped repeating after {len(lt)} steps. REPEAT-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            names = [t["function"]["name"] for t in body.get("tools", [])]
            ins = [n for n in names if n.endswith("__inspect_design")]
            self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "r" + str(int(time.time()*1000)), "type": "function", "function": {"name": ins[0] if ins else "NONE", "arguments": "{}"}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
        if not _naming and "full test" in _users:
            if last["role"] == "user" and "ran out of room" not in str(last.get("content")):
                names = [t["function"]["name"] for t in body.get("tools", [])]
                ins = [n for n in names if n.endswith("__inspect_design")]
                self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
                self.wfile.write(chunk({"tool_calls": [{"index": 0, "id": "z" + str(int(time.time()*1000)), "type": "function", "function": {"name": ins[0] if ins else "NONE", "arguments": "{}"}}]})); self.wfile.write(chunk({}, "tool_calls")); self.wfile.write(b"data: [DONE]\n\n"); return
            if last["role"] == "tool":
                b_ = json.dumps({"error": {"code": 400, "message": "request (35419 tokens) exceeds the available context size (32768 tokens), try increasing it", "type": "exceed_context_size_error", "n_prompt_tokens": 35419, "n_ctx": 32768}}).encode()
                self.send_response(400); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b_); return
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            self.wfile.write(chunk({"content": "Carried on after a full chat. FULL-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
        if not _naming and "parse test" in _users and "ran out of room" not in str(last.get("content")):
            b_ = json.dumps({"error": {"code": 500, "message": "Failed to parse tool call arguments as JSON: [json.exception.parse_error.101] unexpected end of input"}}).encode()
            self.send_response(500); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b_); return
        if not _naming and ("roomy test" in _users or "roomy forever" in _users or "parse test" in _users):
            self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
            LOG.write(json.dumps({"roomy": True, "auto": "ran out of room" in str(last.get("content")), "think": body.get("chat_template_kwargs"), "effort": body.get("reasoning_effort")}) + "\n"); LOG.flush()
            if "ran out of room" in str(last.get("content")) and "roomy forever" not in _users:
                self.wfile.write(chunk({"content": "Did the next step briefly. ROOM-OK"})); self.wfile.write(chunk({}, "stop")); self.wfile.write(b"data: [DONE]\n\n"); return
            self.wfile.write(chunk({"reasoning_content": "Let me build the model now. " * 20})); self.wfile.write(chunk({}, "length")); self.wfile.write(b"data: [DONE]\n\n"); return
        self.send_response(200); self.send_header('Content-Type', 'text/event-stream'); self.end_headers()
        w = lambda b: (self.wfile.write(b), self.wfile.flush())
        tim = {"predicted_n": 42, "predicted_per_second": 21.3, "prompt_n": 812, "prompt_ms": 3700, "draft_n": 64, "draft_n_accepted": 51}
        text = last.get("content") or ""
        # 2.31.1 test 2: a pasted long text read with read_document twice, then a slow answer
        if "read_document" in [t["function"]["name"] for t in body.get("tools", [])] and not str(msgs[0]["content"]).startswith("You name chats") and not str(msgs[0]["content"]).startswith("You write the summary"):
            import re as _r2
            docid = (_r2.findall(r"\[doc:([\w-]+)\]", json.dumps(msgs)) or ["x"])[-1]
            ntool = sum(1 for m in msgs if m["role"] == "tool")
            if last["role"] in ("user", "tool") and ntool < 2 and not any(m["role"] == "user" and m.get("content") == "continue" for m in msgs[-1:]):
                fr, to = (2, 6) if ntool == 0 else (7, 10)
                w(chunk({"reasoning_content": "I will read the document."}))
                w(chunk({"tool_calls": [{"index": 0, "id": "rd" + str(ntool) + str(int(time.time()*1000)), "type": "function", "function": {"name": "read_document", "arguments": json.dumps({"doc": docid, "from": fr, "to": to})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
            w(chunk({"reasoning_content": "Now I summarize."}))
            for i in range(300):
                w(chunk({"content": f"Summary sentence {i} about Stockholm. "})); time.sleep(0.05)
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.31.1 test: tool step, then thinking, then a slow answer that can be stopped
        if body.get("tools") and any(isinstance(m.get("content"), str) and "slowtool" in m["content"] for m in msgs if m["role"] == "user") and not str(msgs[0]["content"]).startswith("You name chats"):
            if last["role"] == "user" and "slowtool" in str(text):
                w(chunk({"reasoning_content": "Let me search first."}))
                w(chunk({"tool_calls": [{"index": 0, "id": "t" + str(int(time.time()*1000)), "type": "function", "function": {"name": "web_search", "arguments": json.dumps({"query": "stockholm history"})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
            if last["role"] in ("tool", "user"):
                w(chunk({"reasoning_content": "Now I write the answer."}))
                for i in range(300):
                    w(chunk({"content": f"Sentence {i} about Stockholm, number {i * 37 % 101}. "})); time.sleep(0.05)
                w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.210: a number copied wrong into a table (t222_talk_ui.js).
        if not str(msgs[0]["content"]).startswith("You name chats") and "slip test" in str(text):
            for p in ["Here:\n\n| Region | Sales |\n|---|---|\n| North | 6,120.25 |\n| South | 6,637.50 |\n", "| East | 5,093.75 |\n| Total | 16,851.50 |\n\nSouth: 6,637.50."]:
                w(chunk({"content": p}))
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.210: talk mode was opened: the model reads its instructions ahead (t222_talk_ui.js).
        if body.get("max_tokens") == 1 and text == "Hi":
            LOG.write(json.dumps({"ready": msgs[0]["content"], "tools": body.get("tools")}) + "\n"); LOG.flush()
            w(chunk({"content": "H"})); w(chunk({}, "length", tim)); w(b"data: [DONE]\n\n"); return
        # 2.210: a spoken question, answered slowly (t222_talk_ui.js).
        if not str(msgs[0]["content"]).startswith("You name chats") and "talk test" in str(text):
            LOG.write(json.dumps({"talk": [m["content"] if isinstance(m["content"], str) else " ".join(p.get("text", "") for p in m["content"]) for m in msgs], "tools": body.get("tools")}) + "\n"); LOG.flush()
            for i in range(12 if "long" in str(text) else 2):
                w(chunk({"content": f"This is spoken sentence number {'abcdefghijklm'[i]} of them. "})); self.wfile.flush(); time.sleep(0.6)
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.21 long chats: summary calls, long answers, and a question that shows what the model got
        import re as _re
        if msgs and msgs[0]["role"] == "system" and str(msgs[0]["content"]).startswith("You write the summary"):
            words = sorted(set(_re.findall(r"CODEWORD-[A-Z]+", text)))
            LOG.write(json.dumps({"summary_call": len(text), "previous": "Summary of the chat so far" in text}) + "\n"); LOG.flush()
            out = "## Earlier in this chat\n\n- The user is testing long chats in Oakbloom.\n- Codewords the user gave: " + ", ".join(words) + "\n- The assistant wrote long filler answers."
            time.sleep(0.5)
            for i in range(0, len(out), 20): w(chunk({"content": out[i:i+20]}))
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "user" and isinstance(text, str) and "bigtext" in text:
            ans = "Filler answer. " + " ".join(f"Point {i} says {i * 7919 % 1000} apples." for i in range(800))
            for i in range(0, len(ans), 2000): w(chunk({"content": ans[i:i+2000]}))
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.38: the engine dies mid-answer (driver reset): some text, then the connection just ends
        if last["role"] == "user" and isinstance(text, str) and "cutoff test" in text and not str(msgs[0]["content"]).startswith("You name chats"):
            w(chunk({"content": "Half an answer"})); return
        # 2.37 connectors: "cad test" makes a box with the connector, takes a screenshot, then answers
        if last["role"] == "user" and isinstance(text, str) and "cad test" in text and not str(msgs[0]["content"]).startswith("You name chats"):
            names = [t["function"]["name"] for t in body.get("tools", [])]
            ex = [n for n in names if n.endswith("__execute")]
            LOG.write(json.dumps({"cad_tools": names, "sys_has_connector": "connected to these programs" in str(msgs[0]["content"])}) + "\n"); LOG.flush()
            if not ex:
                w(chunk({"content": "NO connector TOOLS"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
            w(chunk({"tool_calls": [{"index": 0, "id": "x" + str(int(time.time()*1000)), "type": "function", "function": {"name": ex[0], "arguments": json.dumps({"command": "solid.box", "params": {"x": 40, "y": 20, "z": 5}})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and str(last["content"]).startswith("Created solid.box"):
            names = [t["function"]["name"] for t in body.get("tools", [])]
            sh = [n for n in names if n.endswith("__screenshot")][0]
            w(chunk({"tool_calls": [{"index": 0, "id": "y" + str(int(time.time()*1000)), "type": "function", "function": {"name": sh, "arguments": "{}"}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        _lt = [m for m in msgs if m.get("role") == "tool"]
        if last["role"] in ("tool", "user") and _lt and "The screenshot follows" in str(_lt[-1].get("content")) and msgs.index(_lt[-1]) >= len(msgs) - 3:
            w(chunk({"content": "Made a 40 x 20 x 5 mm box in the CAD program. CAD-DONE"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and "did not allow" in str(last["content"]):
            w(chunk({"content": "OK, I did not make the box. What would you like instead? CAD-DENIED"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.25 the user's folders
        if last["role"] == "user" and isinstance(text, str) and "my shed plan" in text and not str(msgs[0]["content"]).startswith("You name chats"):
            names = [t["function"]["name"] for t in body.get("tools", [])]
            if "search_folders" not in names:
                w(chunk({"content": "NO folder TOOLS"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
            w(chunk({"tool_calls": [{"index": 0, "id": "f" + str(int(time.time()*1000)), "type": "function", "function": {"name": "search_folders", "arguments": json.dumps({"query": "shed budget"})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and last["content"].startswith("Text files that contain"):
            w(chunk({"tool_calls": [{"index": 0, "id": "g" + str(int(time.time()*1000)), "type": "function", "function": {"name": "read_local_file", "arguments": json.dumps({"path": "MyProjects/plan.md"})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and last["content"].startswith("MyProjects/plan.md"):
            w(chunk({"content": "Your plan says: " + last["content"][:200]})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.23 past chats
        if last["role"] == "user" and isinstance(text, str) and "what did we decide about" in text and not str(msgs[0]["content"]).startswith("You name chats"):
            q = _re.search(r"decide about ([\w\s-]+)", text).group(1).strip()
            names = [t["function"]["name"] for t in body.get("tools", [])]
            if "search_chats" not in names:
                w(chunk({"content": "NO search_chats TOOL"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
            w(chunk({"tool_calls": [{"index": 0, "id": "s" + str(int(time.time()*1000)), "type": "function", "function": {"name": "search_chats", "arguments": json.dumps({"query": q})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and last["content"].startswith("Earlier chats"):
            cid = _re.search(r"id ([0-9a-f-]{36})", last["content"]).group(1)
            w(chunk({"tool_calls": [{"index": 0, "id": "r" + str(int(time.time()*1000)), "type": "function", "function": {"name": "read_chat", "arguments": json.dumps({"chat_id": cid})}}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and (last["content"].startswith("Chat \"") or last["content"].startswith("No earlier chats")):
            w(chunk({"content": "From the past chat: " + last["content"][:300]})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        # 2.22 Word and Excel files
        tnames = [t["function"]["name"] for t in body.get("tools", [])]
        if not str(msgs[0]["content"]).startswith("You name chats") and last["role"] == "user" and isinstance(text, str) and ("make word" in text or "make reminder" in text or "make excel" in text or "wrong docx" in text):
            LOG.write(json.dumps({"doc_tools": tnames}) + "\n"); LOG.flush()
            if "wrong docx" in text: call = {"name": "write_file", "arguments": json.dumps({"path": "notes.docx", "content": "plain text"})}
            elif "make reminder" in text: call = {"name": "make_reminder", "arguments": json.dumps({"events": [{"title": "Call the dentist", "start": "2099-01-07 09:00"}]})}
            elif "make word" in text: call = {"name": "create_document", "arguments": json.dumps({"path": "heat-pump-report.docx", "markdown": "# Heat pump report\n\nShort report with **bold** text.\n\n## Costs\n\n| Item | kr |\n|---|---:|\n| Pump | 95 000 |\n\n- one\n- two\n"})}
            else: call = {"name": "create_document", "arguments": json.dumps({"path": "budget-2027.xlsx", "sheets": [{"name": "Budget", "rows": [["Month", "Income", "Costs"], ["January", 42000, 31500], ["Total", "=SUM(B2:B2)", "=SUM(C2:C2)"]]}]})}
            if "create_document" not in tnames and call["name"] == "create_document":
                w(chunk({"content": "NO create_document TOOL"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
            w(chunk({"tool_calls": [{"index": 0, "id": "d" + str(int(time.time() * 1000)), "type": "function", "function": call}]})); w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "tool" and (last["content"].startswith("Created ") or "use create_document" in last["content"].lower() or "Use create_document" in last["content"]):
            w(chunk({"content": "Done: " + last["content"][:120]})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "user" and isinstance(text, str) and "which codewords" in text:
            sysp = str(msgs[0]["content"])
            m = _re.search(r"<earlier-part-summary>([\s\S]*?)</earlier-part-summary>", sysp)
            in_sum = sorted(set(_re.findall(r"CODEWORD-[A-Z]+", m.group(1)))) if m else []
            in_msgs = sorted(set(_re.findall(r"CODEWORD-[A-Z]+", json.dumps(msgs[1:]))))
            size = len(json.dumps(msgs))
            ans = f"Summary in prompt: {'yes' if m else 'no'}. From the summary: {', '.join(in_sum) or 'none'}. From messages: {', '.join(in_msgs) or 'none'}. Messages sent: {len(msgs)}, request {size} chars."
            w(chunk({"content": ans})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if body.get("tools") and last["role"] == "user" and "news" in text:
            w(chunk({"reasoning_content": "The user wants news, "})); time.sleep(0.1)
            w(chunk({"reasoning_content": "I should search."}))
            w(chunk({"tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "web_search", "arguments": ""}}]}))
            for p in ['{"query": ', '"sweden news', ' today"}']:
                w(chunk({"tool_calls": [{"index": 0, "function": {"arguments": p}}]})); time.sleep(0.05)
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if body.get("tools") and last["role"] == "tool" and last["content"].startswith("Search results"):
            w(chunk({"tool_calls": [{"index": 0, "id": "call_2", "type": "function", "function": {"name": "read_web_page", "arguments": "{\"url\": \"https://example.org/story\"}"}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "ponder" in text:
            for i in range(60):
                w(chunk({"reasoning_content": f"hmm{i} "})); time.sleep(0.05)
            for i in range(40):
                w(chunk({"content": f"word{i} "})); time.sleep(0.05)
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        tools = [t["function"]["name"] for t in body.get("tools", [])]
        has_img = any(isinstance(m.get("content"), list) and any(p.get("type") == "image_url" for p in m["content"]) for m in body["messages"])
        if has_img and body.get("model") == "text-only":
            self.send_response(500); self.send_header('Content-Type','application/json'); self.end_headers()
            self.wfile.write(b'{"error":{"code":500,"message":"image input is not supported - hint: you may need to provide the mmproj","type":"server_error"}}'); return
        if "look_at_page" in tools and last["role"] == "user" and "check" in text:
            w(chunk({"tool_calls": [{"index": 0, "id": "g1", "type": "function", "function": {"name": "write_file", "arguments": json.dumps({"path": "game.html", "content": open('/tmp/pv/game.html').read()})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "look_at_page" in tools and last["role"] == "tool" and last["content"].startswith("Wrote game.html"):
            w(chunk({"tool_calls": [{"index": 0, "id": "g2", "type": "function", "function": {"name": "look_at_page", "arguments": json.dumps({"file": "game.html", "keys": ["Space", "ArrowUp"]})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "look_at_page" in tools and (last["role"] == "tool" and "hidden browser" in last["content"] or (last["role"] == "user" and isinstance(last.get("content"), list))):
            note = "SAW_IMAGE" if has_img else "NO_IMAGE"
            tool_txt = [m for m in body["messages"] if m["role"] == "tool"][-1]["content"]
            msg = f"{note}; errors reported: {'undefinedFunction' in tool_txt}; vision note: {'cannot see images' in tool_txt}"
            w(chunk({"content": msg})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if "write_file" in tools and last["role"] == "user" and "page" in text:
            w(chunk({"tool_calls": [{"index": 0, "id": "h1", "type": "function", "function": {"name": "write_file", "arguments": json.dumps({"path": "snake.html", "content": "<h1>snake</h1>"})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "write_file" in tools and last["role"] == "user" and "fib" in text:
            args = {"path": "demo/fib.py", "content": "def fib(n):\n    a, b = 0, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a\n\nprint('fib(30) =', fib(30))\nprint(\"quotes: 'single' and \\\"double\\\" $HOME\")\n"}
            w(chunk({"tool_calls": [{"index": 0, "id": "w1", "type": "function", "function": {"name": "write_file", "arguments": json.dumps(args)}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "run_python" in tools and last["role"] == "tool" and last["content"].startswith("Wrote"):
            w(chunk({"tool_calls": [{"index": 0, "id": "p1", "type": "function", "function": {"name": "run_python", "arguments": json.dumps({"file": "demo/fib.py"})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "run_python" in tools and last["role"] == "tool" and "Exit code: 0" in last["content"] and "fib(30)" in last["content"]:
            w(chunk({"tool_calls": [{"index": 0, "id": "p2", "type": "function", "function": {"name": "run_python", "arguments": json.dumps({"code": "import json, os\nprint(json.dumps(sorted(os.listdir('demo'))))\n1/0"})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "run_command" in tools and last["role"] == "tool" and last["content"].startswith("Wrote"):
            w(chunk({"tool_calls": [{"index": 0, "id": "r1", "type": "function", "function": {"name": "run_command", "arguments": json.dumps({"command": "python3 demo/fib.py && echo 'it said: \"ok\"'"})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "run_command" in tools and last["role"] == "tool" and "Exit code: 0" in last["content"] and "fib(30)" in last["content"]:
            w(chunk({"tool_calls": [{"index": 0, "id": "r2", "type": "function", "function": {"name": "run_command", "arguments": json.dumps({"command": "sleep 30", "timeout_seconds": 2})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "run_command" in tools and last["role"] == "tool" and "timed out" in last["content"]:
            w(chunk({"tool_calls": [{"index": 0, "id": "r3", "type": "function", "function": {"name": "read_file", "arguments": json.dumps({"path": "../../etc/passwd"})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if msgs and msgs[0]["role"] == "system" and str(msgs[0]["content"]).startswith("You name chats"):
            w(chunk({"content": "Snake game in HTML"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        allconv = json.dumps(msgs)
        if "loop please" in allconv and (last["role"] == "user"):
            if "got stuck repeating" in text and "loop twice" not in allconv:
                w(chunk({"content": "Final answer after the loop."})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
            w(chunk({"reasoning_content": "Let me think. "}))
            try:
                for i in range(4000):
                    w(chunk({"reasoning_content": "0000000000"})); time.sleep(0.002)
            except Exception:
                return
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if "remember" in tools and last["role"] == "user" and "my name is" in text:
            w(chunk({"tool_calls": [{"index": 0, "id": "m1", "type": "function", "function": {"name": "remember", "arguments": json.dumps({"fact": "Name is Anna; works at Example Co"})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "remember" in tools and last["role"] == "tool" and last["content"].startswith("Saved as"):
            w(chunk({"content": "Nice to meet you, Anna!"})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "user" and "draw me" in text:
            ans = ("Here is a small diagram:\n\n```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 120\"><rect x=\"10\" y=\"30\" width=\"120\" height=\"60\" rx=\"10\" fill=\"#cde8d6\" stroke=\"#2d6a4f\"/><text x=\"70\" y=\"65\" text-anchor=\"middle\" font-family=\"sans-serif\">Engine</text><path d=\"M130 60 H190\" stroke=\"#333\" stroke-width=\"2\"/><rect x=\"190\" y=\"30\" width=\"120\" height=\"60\" rx=\"10\" fill=\"#dbe7f8\" stroke=\"#2b4f8a\"/><text x=\"250\" y=\"65\" text-anchor=\"middle\" font-family=\"sans-serif\">Chat</text><script>parent.document.title='HACKED-SVG'</script></svg>\n```\n\n"
                   "And a live page:\n\n```html\n<!DOCTYPE html><html><body style=\"font-family:sans-serif\"><h2 id=t>Counter</h2><button onclick=\"n.textContent=++c\">Click</button> <b id=n>0</b><canvas id=cv width=200 height=60></canvas>"
                   "<script>var c=0; var out=[]; try{out.push('parent:'+parent.document.title)}catch(e){out.push('parent blocked')} try{localStorage.x=1;out.push('storage ok')}catch(e){out.push('storage blocked')} "
                   "try{out.push('key:'+sessionStorage.getItem('oakKey'))}catch(e){out.push('session blocked')} fetch('/api/chats').then(r=>out.push('api '+r.status)).catch(()=>out.push('api blocked')).finally(()=>{document.getElementById('t').textContent='Counter | '+out.join(' | ')});"
                   "var g=cv.getContext('2d');g.fillStyle='#2d6a4f';g.fillRect(10,10,80,40);</script></body></html>\n```\n\nDone.")
            for i in range(0, len(ans), 40):
                w(chunk({"content": ans[i:i+40]})); time.sleep(0.01)
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if "run_python" in tools and last["role"] == "user" and "make chart" in text:
            code = "svg='<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 100\"><rect width=\"200\" height=\"100\" fill=\"#fff\"/>' + ''.join(f'<rect x=\"{10+i*30}\" y=\"{90-h}\" width=\"20\" height=\"{h}\" fill=\"#2d6a4f\"/>' for i,h in enumerate([20,50,35,70,60,80])) + '</svg>'\nopen('chart.svg','w').write(svg)\nprint('saved')"
            w(chunk({"tool_calls": [{"index": 0, "id": "c1", "type": "function", "function": {"name": "run_python", "arguments": json.dumps({"code": code})}}]}))
            w(chunk({}, "tool_calls", tim)); w(b"data: [DONE]\n\n"); return
        if "run_python" in tools and last["role"] == "tool" and "saved" in last["content"]:
            w(chunk({"content": "I made **chart.svg** with six bars."})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if last["role"] == "user" and "pressed Continue" in text or last["role"] == "assistant" and "word1 " in text:   # or the half answer itself, to be written on
            prev = last if last["role"] == "assistant" else next((m for m in reversed(msgs[:-1]) if m["role"] == "assistant"), None)
            import re as _re
            nums = [int(x) for x in _re.findall(r"word(\d+)", (prev or {}).get("content") or "")]
            n = max(nums) + 1 if nums else 0
            for i in range(n, n + 15):
                w(chunk({"content": f"word{i} "})); time.sleep(0.03)
            w(chunk({"content": "and that is the end."})); w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        if "slow" in text:
            for i in range(200):
                w(chunk({"content": f"word{i} "})); time.sleep(0.05)
            w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n"); return
        answer = ("## Today in Sweden\n\nHere is a **summary** with a [source](https://example.org/story).\n\n"
                  "| Topic | Note |\n|---|---|\n| Weather | Cold |\n| Trains | Delayed |\n\n"
                  "```python\nprint('hello <b>')\n```\n\n- one\n- two\n\n<script>alert(1)</script> [bad](javascript:alert(1))")
        for i in range(0, len(answer), 7):
            w(chunk({"content": answer[i:i+7]})); time.sleep(0.01)
        w(chunk({}, "stop", tim)); w(b"data: [DONE]\n\n")
ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 9931), H).serve_forever()
