"""Startup diagnostics and setup.

Run `Genesis.bat setup` (or `python -m genesis setup`) once, and
`Genesis.bat check` whenever something seems wrong. Every check prints a
clear PASS / WARN / FAIL with what to do next, and the full report is saved
to logs/diagnostics.txt.

The model test is real: it loads the model, generates, checks structured
action selection, checks that a stored memory is retrieved and used, and runs
a few autonomous decisions in a test world. If any of that fails, GENESIS will
not start the simulation rather than run with a broken or substituted mind.
"""
from __future__ import annotations

import ctypes
import os
import platform
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

from . import config as C
from .llm import LLMError, OllamaClient

LOG_DIR = os.path.join(C.APP_DIR, "logs")


class Report:
    def __init__(self):
        self.lines, self.fails, self.warns = [], 0, 0

    def _p(self, tag, msg, hint=""):
        line = f"[{tag}] {msg}" + (f"\n       -> {hint}" if hint else "")
        print(line, flush=True); self.lines.append(line)

    def ok(self, m, h=""): self._p("PASS", m, h)
    def warn(self, m, h=""): self.warns += 1; self._p("WARN", m, h)
    def fail(self, m, h=""): self.fails += 1; self._p("FAIL", m, h)
    def info(self, m): self._p("....", m)

    def write(self):
        os.makedirs(LOG_DIR, exist_ok=True)
        p = os.path.join(LOG_DIR, "diagnostics.txt")
        with open(p, "w", encoding="utf-8") as f:
            f.write(f"GENESIS diagnostics {time.strftime('%Y-%m-%d %H:%M:%S')}\n" + "\n".join(self.lines) + "\n")
        return p


# ------------------------------------------------------------------ hardware
def ram_gb():
    try:
        if os.name == "nt":
            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong), ("ullTotalPhys", ctypes.c_ulonglong),
                            ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong), ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            m = MS(); m.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return m.ullTotalPhys / 2**30, m.ullAvailPhys / 2**30
        with open("/proc/meminfo") as f:
            info = {l.split(":")[0]: int(l.split()[1]) for l in f}
        return info["MemTotal"] / 2**20, info.get("MemAvailable", 0) / 2**20
    except Exception:
        return None, None


def gpu_info():
    exe = shutil.which("nvidia-smi")
    if not exe and os.name == "nt":
        cand = r"C:\Windows\System32\nvidia-smi.exe"
        exe = cand if os.path.exists(cand) else None
    if not exe:
        return None
    try:
        out = subprocess.run([exe, "--query-gpu=name,driver_version,memory.total,memory.used,memory.free", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=15).stdout.strip().splitlines()
        if not out:
            return None
        n, drv, tot, used, free = [x.strip() for x in out[0].split(",")]
        return {"name": n, "driver": drv, "total_gb": float(tot) / 1024, "used_gb": float(used) / 1024, "free_gb": float(free) / 1024}
    except Exception:
        return None


def find_ollama():
    exe = shutil.which("ollama")
    if exe:
        return exe
    for cand in [os.path.expandvars(r"%LOCALAPPDATA%\Programs\Ollama\ollama.exe"), r"C:\Program Files\Ollama\ollama.exe", "/usr/local/bin/ollama"]:
        if os.path.exists(cand):
            return cand
    return None


def ensure_server(client, rep, start=True):
    try:
        v = client.version(); rep.ok(f"Ollama server is running (version {v}) at {client.host}"); return True
    except LLMError:
        pass
    exe = find_ollama()
    if not exe:
        rep.fail("Ollama is not installed.", "Install it from https://ollama.com/download (or let Genesis.bat install it with winget), then run setup again.")
        return False
    if not start:
        rep.fail("Ollama is installed but its server is not running.", "Start the Ollama app, or run: ollama serve")
        return False
    rep.info("Starting the Ollama server...")
    flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    subprocess.Popen([exe, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
    for _ in range(30):
        time.sleep(1)
        try:
            v = client.version(); rep.ok(f"Ollama server started (version {v})"); return True
        except LLMError:
            continue
    rep.fail("The Ollama server did not start within 30 seconds.", "Open the Ollama app manually and look at its log (in the tray menu).")
    return False


def _bar(ev, state={"last": 0}):
    tot, done = ev.get("total"), ev.get("completed")
    status = ev.get("status", "")
    if tot and done is not None:
        if time.time() - state["last"] > 0.5 or done == tot:
            state["last"] = time.time()
            pct = done / tot * 100
            print(f"\r   {status[:28]:28s} {pct:5.1f}%  {done / 2**30:5.2f}/{tot / 2**30:5.2f} GB", end="", flush=True)
    elif status:
        print(f"\n   {status}", end="", flush=True)


# ------------------------------------------------------------------ model tests
def test_model(client, rep, quick=False):
    """Real tests against the loaded model. Returns True only if all essential tests pass."""
    ok = True
    t0 = time.time()
    try:
        r = client.chat_json("You answer with JSON.", "Say hello in one word and count from 1 to 3.",
                             {"type": "object", "properties": {"word": {"type": "string"}, "numbers": {"type": "array", "items": {"type": "integer"}}},
                              "required": ["word", "numbers"]}, purpose="test", temperature=0.2, max_tokens=60)
        rep.ok(f"Model {client.model} loaded and generated a response in {time.time() - t0:.1f} s: {r}")
    except LLMError as e:
        rep.fail(f"Model {client.model} could not generate: {e}", "Run setup again; if it repeats, choose a smaller model with: Genesis.bat setup --model qwen3:8b")
        return False
    try:
        ps = client.loaded_models() if gpu_info() else []
        if not ps:
            rep.info("No NVIDIA GPU detected, so the model runs on the CPU (much slower).")
        for m in ps:
            if m.get("name", "").startswith(client.model.split(":")[0]):
                size, vram = m.get("size", 0), m.get("size_vram", 0)
                frac = vram / size if size else 0
                msg = f"Model memory: {size / 2**30:.1f} GB, {frac * 100:.0f}% on the GPU"
                if frac > 0.95: rep.ok(msg)
                elif frac > 0: rep.warn(msg + " (partly on the CPU, slower)", "Close other GPU programs, or use a smaller model.")
                else: rep.warn(msg + " (running on the CPU only)", "Check the NVIDIA driver; Ollama could not use the GPU.")
    except LLMError:
        pass
    st = client.stats
    if st.output_tokens and st.seconds:
        rep.info(f"Speed: about {st.output_tokens / st.seconds:.0f} tokens/second")
    # structured action selection
    from .mind import DECIDE_SCHEMA, SYSTEM
    from . import actions as A
    scen = ("You have existed for about 2 hours.\nRIGHT NOW:\nGround: grassland. Sky: daylight. Air: mild.\n"
            "Within reach or close: [o3] a low bush hung with red berries (1 step east); [o4] a rounded stone (right here)\n"
            "Holding: nothing\nYour body: an empty, gnawing feeling in your belly\nFeelings: curiosity\nYour goals: none\n\n"
            "ACTIONS YOU CAN TAKE:\n" + A.ACTIONS_HELP + "\nDecide what you do next.")
    try:
        d = client.chat_json(SYSTEM, scen, DECIDE_SCHEMA, purpose="test", max_tokens=400)
        act = (d.get("action") or {}).get("action")
        if act in A.ACTION_NAMES:
            rep.ok(f"Autonomous action selection works: chose '{act}' {d['action'].get('args')} - thought: {d.get('thought', '')[:120]}")
        else:
            rep.fail(f"Model chose an invalid action: {d.get('action')}"); ok = False
    except LLMError as e:
        rep.fail(f"Action selection failed: {e}"); ok = False
    # memory retention and use
    from .memory import Memory
    db = sqlite3.connect(":memory:")
    mem = Memory(db, embedder=client.embed)
    mem.add_episode(100, 0, 0, "action", "I tried to eat the dark purple berries from the shaded bush", outcome="hours later I was violently sick", importance=0.8)
    mem.add_episode(200, 0, 0, "action", "I walked along the river", outcome="nothing happened", importance=0.2)
    rec = mem.recall("purple berries food hungry", 300, k=1)
    if rec and "purple" in rec[0]["what"]:
        rep.ok(f"Memory storage and retrieval works ({mem.retrieval_mode()}).")
    else:
        rep.fail("Memory retrieval returned the wrong memory."); ok = False
    try:
        ans = client.chat_json("You are a being answering from your memories only. JSON only.",
                               "Your memories: " + "; ".join(m["what"] + " -> " + m["outcome"] for m in rec) +
                               "\nYou are hungry and see dark purple berries. Will you eat them? Answer and give the reason from memory.",
                               {"type": "object", "properties": {"eat": {"type": "boolean"}, "reason": {"type": "string"}}, "required": ["eat", "reason"]},
                               purpose="test", temperature=0.2, max_tokens=120)
        if ans.get("eat") is False:
            rep.ok(f"The model uses retrieved memories in decisions: \"{ans.get('reason', '')[:120]}\"")
        else:
            rep.warn(f"The model ignored a relevant memory in the test: {ans}", "A larger model follows memories more reliably.")
    except LLMError as e:
        rep.fail(f"Memory-use test failed: {e}"); ok = False
    if client.embed_ok:
        rep.ok(f"Embedding model {client.embed_model} works (memory retrieval by meaning).")
    else:
        rep.warn(f"Embedding model {client.embed_model} is not available; memory retrieval uses word overlap.",
                 f"Optional: ollama pull {client.embed_model}")
    if quick or not ok:
        return ok
    # a few autonomous decisions in a throwaway world
    from .sim import Simulation
    from .store import Store
    tmp = tempfile.mkdtemp(prefix="genesis_test_")
    try:
        st = Store(tmp, "diag")
        sim = Simulation(st, client, seed=12345)
        t1 = time.time()
        sim.advance(45, "high")
        acts = [f for f in sim.feed if f["kind"] == "action"]
        if acts:
            rep.ok(f"Autonomous loop ran {len(acts)} actions in {time.time() - t1:.0f} s with no input: " + " | ".join(a["text"][:70] for a in acts[:3]))
        else:
            rep.fail("The autonomous loop produced no actions."); ok = False
        st.close()
    except LLMError as e:
        rep.fail(f"Autonomous loop failed: {e}"); ok = False
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return ok


# ------------------------------------------------------------------ entry points
def hardware(rep):
    rep.info(f"System: {platform.system()} {platform.release()} ({platform.machine()}), Python {sys.version.split()[0]}, {os.cpu_count()} CPU threads")
    if sys.version_info < (3, 10):
        rep.fail("Python 3.10 or newer is required.", "Install Python 3.12 from python.org")
    tot, avail = ram_gb()
    if tot:
        (rep.ok if tot >= 15 else rep.warn)(f"RAM: {tot:.0f} GB total, {avail:.0f} GB free")
    du = shutil.disk_usage(C.APP_DIR)
    (rep.ok if du.free > 20 * 2**30 else rep.warn)(f"Disk: {du.free / 2**30:.0f} GB free where GENESIS is installed",
                                                     "" if du.free > 20 * 2**30 else "Models need up to ~10 GB; free some space.")
    g = gpu_info()
    if g:
        rep.ok(f"GPU: {g['name']} (driver {g['driver']}), {g['total_gb']:.1f} GB VRAM, {g['free_gb']:.1f} GB free")
    else:
        rep.warn("No NVIDIA GPU detected (nvidia-smi not found).", "Install the current NVIDIA driver. Without a GPU the model runs on the CPU, slowly.")
    return g


def setup(cfg, model=None):
    rep = Report()
    print("\n=== GENESIS setup ===\n")
    g = hardware(rep)
    rec = C.recommend_model(g["total_gb"] if g else None, g["free_gb"] if g else None)
    chosen = model or cfg.get("model") or rec["name"]
    rep.info(f"Recommended model for this hardware: {rec['name']} ({rec['note']}). Using: {chosen}")
    client = OllamaClient(cfg["ollama_host"], chosen, cfg["embed_model"], cfg["num_ctx"])
    if not ensure_server(client, rep):
        rep.write(); return False
    for name, required in ((chosen, True), (cfg["embed_model"], False)):
        try:
            if client.has_model(name):
                rep.ok(f"Model {name} is already downloaded.")
                continue
            info = next((m for m in C.MODEL_LADDER if m["name"] == name), None)
            rep.info(f"Downloading {name}" + (f" (about {info['download_gb']} GB)" if info else "") + ". If this is interrupted, run setup again: it resumes.")
            client.pull(name, progress=_bar); print()
            rep.ok(f"Downloaded and verified {name} (Ollama checks every layer's sha256 digest).")
        except LLMError as e:
            (rep.fail if required else rep.warn)(str(e), "Check your internet connection and run setup again; the download resumes where it stopped.")
            if required:
                rep.write(); return False
    cfg["model"] = chosen
    C.save(cfg)
    rep.info("Testing the model for real (load, generate, choose actions, use memories, think autonomously)...")
    ok = test_model(client, rep)
    p = rep.write()
    print(f"\nReport saved to {p}")
    if ok:
        print("\nSetup complete. Start GENESIS with Genesis.bat\n")
    else:
        print("\nSetup found problems (see FAIL lines). GENESIS will not start a mind that does not work.\n")
    return ok


def check(cfg, full=True):
    rep = Report()
    print("\n=== GENESIS checks ===\n")
    hardware(rep)
    if not cfg.get("model"):
        rep.fail("No model has been set up yet.", "Run: Genesis.bat setup"); rep.write(); return False
    client = OllamaClient(cfg["ollama_host"], cfg["model"], cfg["embed_model"], cfg["num_ctx"])
    if not ensure_server(client, rep):
        rep.write(); return False
    try:
        if not client.has_model(cfg["model"]):
            rep.fail(f"Model {cfg['model']} is not downloaded.", "Run: Genesis.bat setup"); rep.write(); return False
    except LLMError as e:
        rep.fail(str(e)); rep.write(); return False
    ok = test_model(client, rep, quick=not full)
    print(f"\nReport saved to {rep.write()}")
    return ok and rep.fails == 0
