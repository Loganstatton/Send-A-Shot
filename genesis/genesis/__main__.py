"""Command line entry point.

  python -m genesis              check everything, then start the simulation
  python -m genesis setup        detect hardware, install/verify the model, run real model tests
  python -m genesis setup --model qwen3:8b
  python -m genesis check        full diagnostics (no changes)
  python -m genesis test         run the automated test suite
Options: --port N  --slot NAME  --no-browser  --phone
"""
from __future__ import annotations

import argparse
import sys
import threading
import webbrowser

from . import config as C
from . import diagnostics as D
from .llm import OllamaClient


def main(argv=None):
    ap = argparse.ArgumentParser(prog="genesis")
    ap.add_argument("command", nargs="?", default="run", choices=["run", "setup", "check", "test", "cloud"])
    ap.add_argument("--model"); ap.add_argument("--port", type=int); ap.add_argument("--slot")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--phone", action="store_true", help="let your phone (same Wi-Fi or Tailscale) open GENESIS, protected by an access key")
    a = ap.parse_args(argv)
    cfg = C.load()
    if a.port: cfg["port"] = a.port
    if a.slot: cfg["slot"] = a.slot
    if a.phone:
        import secrets
        cfg["listen_host"] = "0.0.0.0"
        if not cfg.get("access_key"):
            cfg["access_key"] = secrets.token_urlsafe(12)
            C.save(cfg)
    if a.command == "cloud":
        return cloud(cfg)
    if a.command == "setup":
        return 0 if D.setup(cfg, a.model) else 1
    if a.command == "check":
        return 0 if D.check(cfg) else 1
    if a.command == "test":
        import unittest, os
        suite = unittest.defaultTestLoader.discover(os.path.join(C.APP_DIR, "tests"))
        return 0 if unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful() else 1
    # run
    if not cfg.get("model"):
        print("First start: running setup.")
        if not D.setup(cfg, a.model):
            return 1
        cfg = C.load()
    rep = D.Report()
    print("\n=== Startup checks ===")
    client = OllamaClient(cfg["ollama_host"], cfg["model"], cfg["embed_model"], cfg["num_ctx"])
    if not D.ensure_server(client, rep):
        return 1
    try:
        if not client.has_model(cfg["model"]):
            rep.fail(f"Model {cfg['model']} is missing.", "Run: Genesis.bat setup"); return 1
    except Exception as e:
        rep.fail(str(e)); return 1
    if not D.test_model(client, rep, quick=True):
        print("\nThe model is not working correctly, so GENESIS will not start a mind. Run: Genesis.bat check")
        return 1
    from .server import serve
    if not a.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(f"http://127.0.0.1:{cfg['port']}/")).start()
    serve(cfg, client)
    return 0


def cloud(cfg):
    """Always-on server mode (Render): Claude as the mind, data on a persistent disk, phone access by key.
    Settings come from environment variables:
      ANTHROPIC_API_KEY            required for the mind to think
      GENESIS_ACCESS_KEY           required; the key in the phone link
      PORT                         set by Render
      GENESIS_DATA_DIR             persistent disk path (default /var/data)
      GENESIS_MODEL                default claude-opus-5-5
      GENESIS_MAX_CALLS_PER_DAY    spending cap, default 1500 model calls per UTC day (Render sets 600)
      GENESIS_SPEED                clock speed after a restart, default 1 (real time)
    """
    import os
    from .claude_llm import ClaudeClient
    from .llm import LLMError
    from .server import serve
    env = os.environ
    key = env.get("GENESIS_ACCESS_KEY", "").strip()
    if len(key) < 12:
        print("GENESIS_ACCESS_KEY must be set (at least 12 characters); refusing to start without access protection.", flush=True)
        return 1
    data = env.get("GENESIS_DATA_DIR", "/var/data")
    cfg.update(listen_host="0.0.0.0", port=int(env.get("PORT", 10000)), access_key=key, background_simulation=True, auto_resume_seconds=120,
               saves_dir=os.path.join(data, "saves"), slot=env.get("GENESIS_SLOT", cfg.get("slot") or "first_world"))
    llm = ClaudeClient(env.get("GENESIS_MODEL", "claude-opus-5-5"), int(env.get("GENESIS_MAX_CALLS_PER_DAY", 1500)))
    print(f"GENESIS cloud mode: model {llm.model}, data in {data}, cap {llm.max_calls_per_day} calls/day.", flush=True)
    if llm.client is None:
        print("WARNING: ANTHROPIC_API_KEY is not set. The world will load, but the mind cannot think until it is added.", flush=True)
    else:
        try:
            llm.chat_json("You answer with JSON.", "Say hello in one word.", {"type": "object", "properties": {"word": {"type": "string"}},
                          "required": ["word"]}, purpose="startup check", max_tokens=50)
            print("Model check passed: Claude answered.", flush=True)
        except LLMError as e:
            print(f"Model check FAILED: {e}", flush=True)
    serve(cfg, llm, speed=float(env.get("GENESIS_SPEED", 1)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
