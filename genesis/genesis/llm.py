"""Local language-model client (Ollama, or any OpenAI-compatible local server
such as llama.cpp's llama-server). Standard library only."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request


class LLMError(RuntimeError):
    pass


class LLMClient:
    def __init__(self, provider="ollama", host="http://127.0.0.1:11434", model="qwen2.5:14b",
                 timeout=120, temperature=0.85, num_ctx=6144):
        self.provider = provider
        self.host = host.rstrip("/")
        self.model = model
        self.timeout = timeout
        self.temperature = temperature
        self.num_ctx = num_ctx
        self.calls = 0
        self.failures = 0
        self.total_latency = 0.0
        self.last_error = ""
        self.schema_ok = True

    def _post(self, path, payload, timeout=None):
        data = json.dumps(payload).encode()
        req = urllib.request.Request(self.host + path, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:400]
            raise LLMError(f"HTTP {e.code} from {self.host}{path}: {body}") from e
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            raise LLMError(f"cannot reach {self.host}: {e}") from e

    def _get(self, path, timeout=5):
        try:
            with urllib.request.urlopen(self.host + path, timeout=timeout) as r:
                return json.loads(r.read().decode())
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError, ValueError) as e:
            raise LLMError(f"cannot reach {self.host}: {e}") from e

    def status(self):
        """(reachable, model_present, installed_models, message)."""
        try:
            if self.provider == "ollama":
                tags = self._get("/api/tags")
                names = [m["name"] for m in tags.get("models", [])]
                want = self.model if ":" in self.model else self.model + ":latest"
                present = want in names or self.model in names
                return True, present, names, "" if present else f"model {self.model} not pulled"
            models = self._get("/v1/models")
            names = [m.get("id") for m in models.get("data", [])]
            return True, True, names, ""
        except LLMError as e:
            return False, False, [], str(e)

    def chat_json(self, system, user, schema):
        t0 = time.time()
        self.calls += 1
        try:
            if self.provider == "ollama":
                payload = {
                    "model": self.model, "stream": False, "keep_alive": "60m",
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                    "format": schema if self.schema_ok else "json",
                    "options": {"temperature": self.temperature, "num_ctx": self.num_ctx, "num_predict": 400},
                }
                try:
                    out = self._post("/api/chat", payload)
                except LLMError as e:
                    if self.schema_ok and "HTTP 400" in str(e):
                        self.schema_ok = False  # older Ollama: fall back to plain JSON mode
                        payload["format"] = "json"
                        out = self._post("/api/chat", payload)
                    else:
                        raise
                text = out.get("message", {}).get("content", "")
            else:
                payload = {
                    "model": self.model, "temperature": self.temperature, "max_tokens": 400,
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                    "response_format": {"type": "json_object"},
                }
                out = self._post("/v1/chat/completions", payload)
                text = out["choices"][0]["message"]["content"]
            data = parse_json(text)
            self.total_latency += time.time() - t0
            self.last_error = ""
            return data, text
        except Exception as e:  # noqa: BLE001 - every failure is reported, never faked
            self.failures += 1
            self.last_error = str(e)[:300]
            raise LLMError(str(e)) from e

    def stats(self):
        ok = self.calls - self.failures
        return {"provider": self.provider, "model": self.model, "host": self.host, "calls": self.calls,
                "failures": self.failures, "avg_latency": round(self.total_latency / ok, 2) if ok else None,
                "last_error": self.last_error}


def parse_json(text):
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:]
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        a, b = text.find("{"), text.rfind("}")
        if a >= 0 and b > a:
            return json.loads(text[a:b + 1])
        raise
