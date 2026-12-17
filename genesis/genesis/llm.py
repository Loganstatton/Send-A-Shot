"""Local language-model access through Ollama.

Design rules:
* Everything goes to a local Ollama server (default http://127.0.0.1:11434).
  Nothing in GENESIS talks to the internet except `pull`, which downloads a
  model through Ollama itself.
* There is no fallback text. If the model cannot be reached or returns
  something unusable, an LLMError is raised and the caller must surface it.
  The mind then simply does not think until the model is back; it is never
  replaced by scripted responses.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field


class LLMError(RuntimeError):
    """The language model could not produce a usable answer."""


@dataclass
class LLMStats:
    calls: int = 0
    failures: int = 0
    prompt_tokens: int = 0
    output_tokens: int = 0
    seconds: float = 0.0
    last_error: str = ""
    last_latency: float = 0.0
    recent: list = field(default_factory=list)  # (purpose, seconds, ok)

    def record(self, purpose: str, secs: float, ok: bool, pt: int = 0, ot: int = 0, err: str = ""):
        self.calls += 1
        self.seconds += secs
        self.last_latency = secs
        self.prompt_tokens += pt
        self.output_tokens += ot
        if not ok:
            self.failures += 1
            self.last_error = err
        self.recent.append((purpose, round(secs, 2), ok))
        del self.recent[:-40]

    def to_dict(self):
        return {
            "calls": self.calls, "failures": self.failures, "prompt_tokens": self.prompt_tokens,
            "output_tokens": self.output_tokens, "seconds": round(self.seconds, 1),
            "avg_latency": round(self.seconds / self.calls, 2) if self.calls else None,
            "last_latency": round(self.last_latency, 2), "last_error": self.last_error,
            "tokens_per_sec": round(self.output_tokens / self.seconds, 1) if self.seconds else None,
        }


class OllamaClient:
    def __init__(self, host: str = "http://127.0.0.1:11434", model: str = "qwen3:14b",
                 embed_model: str | None = "nomic-embed-text", num_ctx: int = 8192,
                 timeout: float = 300.0, keep_alive: str = "30m"):
        self.host = host.rstrip("/")
        self.model = model
        self.embed_model = embed_model
        self.num_ctx = num_ctx
        self.timeout = timeout
        self.keep_alive = keep_alive
        self.stats = LLMStats()
        self.embed_ok: bool | None = None

    # ------------------------------------------------------------ plumbing
    def _req(self, path: str, payload: dict | None = None, timeout: float | None = None, method: str | None = None):
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(self.host + path, data=data, method=method or ("POST" if data else "GET"),
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as r:
                return json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:400]
            raise LLMError(f"Ollama answered HTTP {e.code} for {path}: {body}") from None
        except (urllib.error.URLError, ConnectionError, TimeoutError, OSError) as e:
            raise LLMError(f"Cannot reach Ollama at {self.host} ({e}). Is Ollama running?") from None

    # ------------------------------------------------------------ status
    def version(self) -> str:
        return self._req("/api/version", timeout=5).get("version", "?")

    def installed_models(self) -> list[dict]:
        return self._req("/api/tags", timeout=10).get("models", [])

    def has_model(self, name: str) -> bool:
        want = name if ":" in name else name + ":latest"
        return any(m.get("name") in (name, want) or m.get("model") in (name, want) for m in self.installed_models())

    def loaded_models(self) -> list[dict]:
        return self._req("/api/ps", timeout=10).get("models", [])

    def pull(self, name: str, progress=None) -> None:
        """Download a model through Ollama, streaming progress.

        Ollama verifies every layer against its sha256 digest and resumes
        interrupted downloads by itself, so re-running pull after a failure
        continues where it stopped.
        """
        req = urllib.request.Request(self.host + "/api/pull", data=json.dumps({"name": name, "stream": True}).encode(),
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=3600) as r:
                for line in r:
                    if not line.strip():
                        continue
                    ev = json.loads(line)
                    if ev.get("error"):
                        raise LLMError(f"Download of {name} failed: {ev['error']}")
                    if progress:
                        progress(ev)
        except (urllib.error.URLError, OSError) as e:
            raise LLMError(f"Download of {name} was interrupted ({e}). Run setup again to resume.") from None

    # ------------------------------------------------------------ generation
    def chat_json(self, system: str, user: str, schema: dict, purpose: str = "think",
                  temperature: float = 0.8, max_tokens: int = 700, retries: int = 1, images=None, effort=None) -> dict:
        """Ask the model for a JSON object that follows `schema`.

        Uses Ollama structured outputs. Raises LLMError when no valid object
        comes back; never invents one.
        """
        last = ""
        for attempt in range(retries + 1):
            payload = {
                "model": self.model,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "format": schema, "stream": False, "think": False, "keep_alive": self.keep_alive,
                "options": {"temperature": temperature, "num_ctx": self.num_ctx, "num_predict": max_tokens},
            }
            t0 = time.time()
            try:
                r = self._req("/api/chat", payload)
            except LLMError as e:
                # some older Ollama versions reject the "think" field
                if "think" in str(e) and "think" in payload:
                    payload.pop("think")
                    try:
                        r = self._req("/api/chat", payload)
                    except LLMError as e2:
                        self.stats.record(purpose, time.time() - t0, False, err=str(e2))
                        raise
                else:
                    self.stats.record(purpose, time.time() - t0, False, err=str(e))
                    raise
            secs = time.time() - t0
            text = (r.get("message") or {}).get("content", "")
            try:
                obj = json.loads(_strip_fences(text))
                if not isinstance(obj, dict):
                    raise ValueError("not an object")
                missing = [k for k in schema.get("required", []) if k not in obj]
                if missing:
                    raise ValueError(f"missing keys {missing}")
                self.stats.record(purpose, secs, True, r.get("prompt_eval_count", 0), r.get("eval_count", 0))
                return obj
            except (ValueError, json.JSONDecodeError) as e:
                last = f"model returned unusable JSON ({e}): {text[:200]!r}"
                self.stats.record(purpose, secs, False, r.get("prompt_eval_count", 0), r.get("eval_count", 0), last)
        raise LLMError(last)

    def embed(self, texts: list[str]) -> list[list[float]] | None:
        """Embeddings for memory retrieval. Returns None when no embedding model is available
        (memory retrieval then uses word overlap, which is reported in diagnostics)."""
        if not self.embed_model or self.embed_ok is False:
            return None
        try:
            r = self._req("/api/embed", {"model": self.embed_model, "input": texts, "keep_alive": self.keep_alive}, timeout=120)
            vecs = r.get("embeddings")
            if not vecs:
                raise LLMError("no embeddings returned")
            self.embed_ok = True
            return vecs
        except LLMError as e:
            self.embed_ok = False
            self.stats.last_error = f"embeddings unavailable: {e}"
            return None


def _strip_fences(t: str) -> str:
    t = t.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else t[3:]
        t = t.rsplit("```", 1)[0]
    t = t.strip()
    i = t.find("{")
    if i < 0:
        return t
    try:  # a model sometimes writes a sentence before its JSON object, or more text after it
        _, end = json.JSONDecoder().raw_decode(t, i)
        return t[i:end]
    except json.JSONDecodeError:
        j = t.rfind("}")
        return t[i:j + 1] if i < j else t
