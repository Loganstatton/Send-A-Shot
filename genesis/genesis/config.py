"""Settings, stored in genesis_config.json next to the program."""
from __future__ import annotations

import json
import os

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_PATH = os.path.join(APP_DIR, "genesis_config.json")

DEFAULTS = {
    "ollama_host": "http://127.0.0.1:11434",
    "model": "",                      # chosen by setup from your hardware
    "embed_model": "nomic-embed-text",
    "num_ctx": 8192,
    "port": 8765,
    "saves_dir": os.path.join(APP_DIR, "saves"),
    "slot": "first_world",
    "autosave_seconds": 60,
    "backup_minutes": 15,
    "background_simulation": False,   # keep the clock running with no browser tab open
}

# Models tried in order of preference for the available GPU memory.
# Sizes are Ollama's default 4-bit downloads; "vram_gb" includes room for an 8k context.
MODEL_LADDER = [
    {"name": "qwen3:14b", "vram_gb": 11.0, "download_gb": 9.3, "note": "best reasoning that still leaves ~5 GB of a 16 GB card for the 3D view"},
    {"name": "qwen3:8b", "vram_gb": 7.0, "download_gb": 5.2, "note": "good reasoning, lighter"},
    {"name": "qwen3:4b", "vram_gb": 4.0, "download_gb": 2.6, "note": "reduced-memory fallback"},
    {"name": "qwen3:1.7b", "vram_gb": 2.0, "download_gb": 1.4, "note": "minimum; runs on CPU, noticeably weaker thinking"},
]


def load() -> dict:
    cfg = dict(DEFAULTS)
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, encoding="utf-8") as f:
                cfg.update(json.load(f))
        except (OSError, ValueError) as e:
            print(f"! genesis_config.json could not be read ({e}); using defaults. Delete the file to reset it.")
    return cfg


def save(cfg: dict):
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({k: v for k, v in cfg.items() if k != "listen_host"}, f, indent=2)  # phone mode is per launch
    os.replace(tmp, CONFIG_PATH)


def recommend_model(vram_total_gb: float | None, vram_free_gb: float | None = None) -> dict:
    budget = vram_total_gb or 0
    if vram_free_gb is not None:
        budget = min(budget, vram_free_gb + 0.5)
    for m in MODEL_LADDER:
        if budget >= m["vram_gb"]:
            return m
    return MODEL_LADDER[-1]
