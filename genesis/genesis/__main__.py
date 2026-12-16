"""Genesis launcher: environment checks, model checks, then the observatory.

    python -m genesis               # check everything, start, open the browser
    python -m genesis --check       # only run the checks
    python -m genesis --lan         # also serve to phones/tablets on your network
    python -m genesis --no-llm      # run with language minds disabled (embodied layer only)
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import secrets
import shutil
import socket
import subprocess
import sys
import time
import webbrowser

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(HERE, "genesis_config.json")
DEFAULT_CONFIG = {
    "provider": "ollama",
    "host": "http://127.0.0.1:11434",
    "model": "qwen2.5:14b",
    "fallback_models": ["qwen2.5:7b", "llama3.1:8b"],
    "temperature": 0.85,
    "num_ctx": 6144,
    "port": 8765,
    "experiments_dir": "experiments",
    "sim": {},
}

OK, WARN, FAIL = "  [ OK ]", "  [WARN]", "  [FAIL]"


def load_config():
    cfg = dict(DEFAULT_CONFIG)
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, encoding="utf-8") as f:
                cfg.update(json.load(f))
        except (OSError, ValueError) as e:
            print(f"{WARN} could not read genesis_config.json ({e}); using defaults")
    else:
        try:
            with open(CONFIG_PATH, "w", encoding="utf-8") as f:
                json.dump(DEFAULT_CONFIG, f, indent=2)
        except OSError:
            pass
    return cfg


def find_ollama():
    exe = shutil.which("ollama")
    if exe:
        return exe
    if platform.system() == "Windows":
        for base in (os.environ.get("LOCALAPPDATA", ""), os.environ.get("ProgramFiles", "")):
            p = os.path.join(base, "Programs", "Ollama", "ollama.exe") if base else ""
            if p and os.path.exists(p):
                return p
            p = os.path.join(base, "Ollama", "ollama.exe") if base else ""
            if p and os.path.exists(p):
                return p
    return None


def gpu_info():
    smi = shutil.which("nvidia-smi")
    if not smi:
        return None
    try:
        out = subprocess.run([smi, "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"],
                             capture_output=True, text=True, timeout=10)
        return out.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def ensure_llm(cfg, client, auto_pull, interactive):
    """Returns (ok, message). Tries to start Ollama and pull the model if needed."""
    ok, present, models, msg = client.status()
    if not ok and cfg["provider"] == "ollama":
        exe = find_ollama()
        if not exe:
            print(f"{FAIL} Ollama is not installed or not on PATH.")
            print("         Install it from https://ollama.com/download (Windows installer), or run:")
            print("             winget install Ollama.Ollama")
            print("         then start Genesis again.")
            return False, "ollama missing"
        print(f"{WARN} Ollama is installed but not running; starting it ({exe}) ...")
        flags = 0x08000000 if platform.system() == "Windows" else 0  # CREATE_NO_WINDOW
        try:
            subprocess.Popen([exe, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=flags)
        except OSError as e:
            print(f"{FAIL} could not start Ollama: {e}")
            return False, str(e)
        for _ in range(30):
            time.sleep(1)
            ok, present, models, msg = client.status()
            if ok:
                break
    if not ok:
        print(f"{FAIL} cannot reach the model server at {cfg['host']}: {msg}")
        print("         Start Ollama (or llama-server) and try again, or run with --no-llm.")
        return False, msg
    print(f"{OK} model server reachable at {cfg['host']} ({len(models)} model(s) installed)")
    if present:
        print(f"{OK} model {client.model} is available")
        return True, ""
    for alt in cfg.get("fallback_models", []):
        if any(m == alt or m == alt + ":latest" for m in models):
            print(f"{WARN} {client.model} not installed; using installed fallback {alt}")
            client.model = alt
            return True, ""
    if cfg["provider"] != "ollama":
        return False, msg
    print(f"{WARN} model {client.model} is not installed (about 9 GB for qwen2.5:14b).")
    go = auto_pull
    if not go and interactive:
        try:
            go = input(f"         Download {client.model} now with 'ollama pull'? [Y/n] ").strip().lower() in ("", "y", "yes")
        except EOFError:
            go = False
    if not go:
        print(f"         Run:  ollama pull {client.model}   (or set another model in genesis_config.json)")
        return False, "model missing"
    exe = find_ollama() or "ollama"
    r = subprocess.run([exe, "pull", client.model])
    if r.returncode != 0:
        print(f"{FAIL} 'ollama pull {client.model}' failed. Check your internet connection and disk space,")
        print("         or pick a smaller model (e.g. qwen2.5:7b) in genesis_config.json.")
        return False, "pull failed"
    ok, present, _, _ = client.status()
    return present, "" if present else "model still missing after pull"


def warmup(client):
    print("         warming up the model on the GPU (first load can take a minute) ...")
    t0 = time.time()
    try:
        data, _ = client.chat_json("Reply with JSON only.", 'Reply with {"ok": true}', {"type": "object"})
        print(f"{OK} test inference succeeded in {time.time() - t0:.1f}s: {json.dumps(data)[:60]}")
        return True
    except Exception as e:  # noqa: BLE001
        print(f"{FAIL} test inference failed: {e}")
        return False


def tailscale_ip():
    """Tailscale gives each device a 100.64.0.0/10 address reachable only by your own devices."""
    import ipaddress
    cgnat = ipaddress.ip_network("100.64.0.0/10")
    exe = shutil.which("tailscale")
    if not exe and platform.system() == "Windows":
        p = os.path.join(os.environ.get("ProgramFiles", ""), "Tailscale", "tailscale.exe")
        exe = p if os.path.exists(p) else None
    if exe:
        try:
            out = subprocess.run([exe, "ip", "-4"], capture_output=True, text=True, timeout=5).stdout.split()
            for ip in out:
                if ipaddress.ip_address(ip) in cgnat:
                    return ip
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ipaddress.ip_address(ip) in cgnat:
                return ip
    except (OSError, ValueError):
        pass
    return None


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


def main(argv=None):
    ap = argparse.ArgumentParser(prog="genesis")
    ap.add_argument("--check", action="store_true", help="run checks and exit")
    ap.add_argument("--lan", action="store_true", help="allow phones/tablets on your network (access key required)")
    ap.add_argument("--no-llm", action="store_true", help="disable language minds (embodied learning only)")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--pull", action="store_true", help="download the model without asking")
    ap.add_argument("--port", type=int)
    ap.add_argument("--model")
    ap.add_argument("--experiment", help="open (or create) this experiment")
    args = ap.parse_args(argv)

    from .llm import LLMClient
    from .server import Manager, serve

    print("\nGENESIS - observation laboratory\n")
    cfg = load_config()
    if args.model:
        cfg["model"] = args.model
    port = args.port or cfg["port"]
    print("Checking environment:")
    if sys.version_info < (3, 10):
        print(f"{FAIL} Python 3.10+ is required (found {platform.python_version()})")
        return 2
    print(f"{OK} Python {platform.python_version()} ({platform.system()} {platform.release()})")
    import sqlite3
    print(f"{OK} SQLite {sqlite3.sqlite_version}")
    g = gpu_info()
    print(f"{OK} GPU: {g}" if g else f"{WARN} no NVIDIA GPU detected via nvidia-smi; inference will be slow on CPU")
    client = LLMClient(cfg["provider"], cfg["host"], cfg["model"], temperature=cfg["temperature"],
                       num_ctx=cfg["num_ctx"])
    llm_ok = False
    if args.no_llm:
        print(f"{WARN} language minds disabled (--no-llm): no thoughts, speech or voice replies will exist")
    else:
        llm_ok, _ = ensure_llm(cfg, client, args.pull, sys.stdin.isatty() and not args.check)
        if llm_ok:
            llm_ok = warmup(client)
        if not llm_ok:
            print(f"\n{WARN} Starting anyway. The world and embodied learning run; the agents will have")
            print("         NO inner monologue, speech or replies until the model server works.")
            print("         Nothing is faked: the dashboard shows the language layer as offline.\n")
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            print(f"{FAIL} port {port} is already in use. Is Genesis already running? "
                  f"Open http://127.0.0.1:{port} or start with --port {port + 1}")
            return 3
    except OSError:
        pass
    print(f"{OK} port {port} is free")
    if args.check:
        return 0 if (llm_ok or args.no_llm) else 1

    exp_dir = os.path.join(HERE, cfg["experiments_dir"])
    mgr = Manager(exp_dir, cfg.get("sim", {}), client)
    existing = mgr.list()
    if args.experiment:
        if any(e["name"] == args.experiment for e in existing):
            mgr.open(args.experiment)
        else:
            mgr.new(args.experiment)
    elif existing:
        latest = max(existing, key=lambda e: e.get("saved") or 0)
        print(f"{OK} resuming experiment '{latest['name']}' (day {latest['day']})")
        mgr.open(latest["name"])
    else:
        mgr.new("first-experiment")
        print(f"{OK} created experiment 'first-experiment'")
    if args.no_llm:
        mgr.sim.scheduler.enabled = False
    token = secrets.token_urlsafe(9) if args.lan else None
    host = "0.0.0.0" if args.lan else "127.0.0.1"
    httpd = serve(mgr, host, port, token)
    url = f"http://127.0.0.1:{port}/" + (f"?key={token}" if token else "")
    print(f"\nObservatory running at {url}")
    if args.lan:
        ip = lan_ip()
        print(f"On your phone (same Wi-Fi): http://{ip or '<this-pc-ip>'}:{port}/?key={token}")
        ts = tailscale_ip()
        if ts:
            print(f"Away from home (Tailscale on):   http://{ts}:{port}/?key={token}")
        else:
            print("Away from home: install Tailscale on this PC and your phone (see README, 'Remote access').")
        print("Windows may ask to allow Python through the firewall: allow it on Private networks only.")
    print("The simulation starts paused. Press Ctrl+C here to save and quit.\n")
    if not args.no_browser:
        try:
            webbrowser.open(url)
        except Exception:  # noqa: BLE001
            pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nSaving ...")
    finally:
        httpd.shutdown()
        mgr.sim.stop()
        print("Saved. Goodbye.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
