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
    ap.add_argument("command", nargs="?", default="run", choices=["run", "setup", "check", "test"])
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


if __name__ == "__main__":
    sys.exit(main())
