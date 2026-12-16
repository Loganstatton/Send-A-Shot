"""TEST DOUBLE ONLY. A tiny HTTP server that imitates Ollama's API shape so the
plumbing (prompting, parsing, scheduling, voice replies, speech delivery) can be
tested without a GPU. It is never imported by the application itself.

Its replies are mechanical and deterministic; they are not, and do not pretend
to be, the agents' cognition.
"""
import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class FakeOllama:
    def __init__(self, reply_fn=None, model="test-model:latest"):
        self.prompts = []
        self.model = model
        self.reply_fn = reply_fn or default_reply
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _json(self, obj, code=200):
                b = json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def do_GET(self):
                if self.path == "/api/tags":
                    return self._json({"models": [{"name": outer.model}]})
                self._json({"error": "nf"}, 404)

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode())
                user = body["messages"][-1]["content"]
                outer.prompts.append(user)
                content = json.dumps(outer.reply_fn(user))
                self._json({"message": {"role": "assistant", "content": content}, "done": True})

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.port = self.httpd.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()


def default_reply(prompt):
    cids = re.findall(r"\[(c\d+)\]", prompt)
    voice = "a voice speaks inside your mind" in prompt
    return {
        "thought": "test-thought",
        "feeling": "test",
        "intention": cids[0] if cids else "none",
        "say": "test-utterance",
        "reply_to_voice": "test-reply" if voice else "",
        "name_thing": {"ref": "p1", "word": "zum"},
        "belief": "test-belief",
        "about_voice": "test-voice-view" if voice else "",
        "trust_voice_change": 0.5 if voice else 0,
        "emotion_shift": {"curiosity": 0.5},
    }
