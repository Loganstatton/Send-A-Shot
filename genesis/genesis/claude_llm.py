"""Cloud mind: Claude (Anthropic API) in place of a local Ollama model.

Used by `python -m genesis cloud` (the Render deployment). Same rules as the local client:
no fallback text, ever. If the API fails, refuses, or the daily budget is spent, an LLMError
is raised, the inhabitant does not act, and the reason is shown.

The `anthropic` package is only needed for cloud mode (see requirements.txt); local mode stays
standard-library only.
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import threading
import time

from .llm import LLMError, LLMStats, _strip_fences

# Claude Haiku 5.5 list prices per million tokens (prompts up to 100K tokens), used only for the
# cost estimate shown in the Performance tab. The bill from Anthropic is authoritative.
PRICE_IN, PRICE_OUT = 0.10, 0.50


class ClaudeClient:
    def __init__(self, model: str = "claude-haiku-5-5", max_calls_per_day: int = 1500, effort: str = "low"):
        try:
            import anthropic
        except ImportError:
            raise LLMError("The 'anthropic' package is not installed (pip install -r requirements.txt).") from None
        self._anthropic = anthropic
        self.model = model
        self.effort = effort
        self.max_calls_per_day = max_calls_per_day
        self.stats = LLMStats()
        self.sees = os.environ.get("GENESIS_SIGHT", "1") != "0"   # pictures of what his eyes see go with his decisions
        self.embed_ok = False          # no embedding model in cloud mode: memory search uses word overlap
        self.embed_model = None
        self._day, self._day_calls = _dt.date.today(), 0
        self._lock = threading.Lock()
        self.client = anthropic.Anthropic() if os.environ.get("ANTHROPIC_API_KEY") else None

    # ------------------------------------------------------------ budget
    def _spend_one(self):
        with self._lock:
            today = _dt.date.today()
            if today != self._day:
                self._day, self._day_calls = today, 0
            if self._day_calls >= self.max_calls_per_day:
                raise LLMError(f"Daily budget of {self.max_calls_per_day} model calls is used up; the mind rests until tomorrow (UTC).")
            self._day_calls += 1

    def budget_ok(self) -> bool:
        return _dt.date.today() != self._day or self._day_calls < self.max_calls_per_day

    def cost_usd(self) -> float:
        return round(self.stats.prompt_tokens / 1e6 * PRICE_IN + self.stats.output_tokens / 1e6 * PRICE_OUT, 4)

    def calls_today(self) -> int:
        return self._day_calls if _dt.date.today() == self._day else 0

    # ------------------------------------------------------------ generation
    def chat_json(self, system: str, user: str, schema: dict, purpose: str = "think",
                  temperature: float = 0.8, max_tokens: int = 700, retries: int = 1, images=None) -> dict:
        """Ask Claude for a JSON object following `schema`; validated here. `temperature` is accepted for
        interface compatibility but not sent (Claude Haiku 5.5 rejects non-default sampling settings)."""
        if self.client is None:
            raise LLMError("ANTHROPIC_API_KEY is not set on the server, so the mind cannot think. Add it in Render > Environment.")
        sys_prompt = (system + "\n\nAnswer with exactly one JSON object and nothing else. It must match this JSON Schema:\n"
                      + json.dumps(schema, separators=(",", ":")))
        last = ""
        for _ in range(retries + 1):
            self._spend_one()
            t0 = time.time()
            content = user
            if images and self.sees:
                import base64
                content = [{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": base64.b64encode(p).decode()}}
                           for p in images] + [{"type": "text", "text": user}]
            try:
                r = self.client.messages.create(
                    model=self.model,
                    max_tokens=max(2048, max_tokens * 3),   # room for adaptive thinking plus the answer
                    system=sys_prompt,
                    messages=[{"role": "user", "content": content}],
                    thinking={"type": "adaptive"},
                    output_config={"effort": self.effort},
                )
            except self._anthropic.BadRequestError as e:
                if content is not user and "image" in str(e).lower():
                    # this model will not take pictures: carry on with words alone rather than stop the mind
                    self.sees = False
                    self.stats.record(purpose, time.time() - t0, False, err=f"sight turned off: {e}")
                    return self.chat_json(system, user, schema, purpose, temperature, max_tokens, retries)
                msg = f"Claude API error: {e}"
                self.stats.record(purpose, time.time() - t0, False, err=msg)
                raise LLMError(msg) from None
            except self._anthropic.APIError as e:
                msg = f"Claude API error: {e}"
                self.stats.record(purpose, time.time() - t0, False, err=msg)
                raise LLMError(msg) from None
            secs = time.time() - t0
            pt, ot = r.usage.input_tokens, r.usage.output_tokens
            if r.stop_reason == "refusal":
                last = "Claude declined this request (refusal)."
                self.stats.record(purpose, secs, False, pt, ot, last)
                continue
            text = "".join(b.text for b in r.content if b.type == "text")
            try:
                obj = json.loads(_strip_fences(text))
                if not isinstance(obj, dict):
                    raise ValueError("not an object")
                missing = [k for k in schema.get("required", []) if k not in obj]
                if missing:
                    raise ValueError(f"missing keys {missing}")
                self.stats.record(purpose, secs, True, pt, ot)
                return obj
            except (ValueError, json.JSONDecodeError) as e:
                why = "the answer was cut off" if r.stop_reason == "max_tokens" else str(e)
                last = f"model returned unusable JSON ({why}): {text[:200]!r}"
                self.stats.record(purpose, secs, False, pt, ot, last)
        raise LLMError(last)

    def embed(self, texts):
        return None
