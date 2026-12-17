# GENESIS development log

## 2026-12-17: Phase 1 built and tested

**Built:** all Phase 1 modules (`llm`, `world`, `body`, `perception`, `actions`, `emotions`, `memory`, `mind`, `sim`, `creator`,
`store`, `config`, `diagnostics`, `server`), the browser UI, the Windows launcher, docs and 29 automated tests.

**Automated tests:** 29 of 29 pass in about 15 s (`python -m genesis test`). They cover world physics (knapping, fire, cooking,
building, collapse), immortality and recovery, memory recall/forgetting/goal deduplication, the autonomous loop, model failure (the
mind stops and no behaviour is substituted), the voice, admin-only world commands, honest refusals, accelerated and historical jumps,
saving, checkpoints, branching, recovery of a damaged save, the HTTP API, and UI responsiveness while the model thinks.
The tests use a clearly labelled test double in place of the model; it lives only in `tests/` and is never used by the program.

**Real-model test (in the cloud build machine, not the target PC):** Ollama 0.40.23, `qwen3:1.7b` and `nomic-embed-text`,
4 CPU threads, **no GPU**.
* `setup` passed every proof step: generation, valid action choice, memory storage, retrieval by meaning, using a recalled memory
  in a decision ("I was violently sick after eating the dark purple berries…"), and an unattended loop (14 actions in 379 s).
* Live run through the UI: the inhabitant explored, set goals, reflected, answered the voice (aloud, its own choice), and a world
  command ("make it rain heavily for two hours") was translated and applied in 52 s.
* Speed on that CPU: about 24 s per model call, so roughly 4× real time at high fidelity. The 5070 Ti should be far faster; the real
  numbers will come from `Genesis.bat check` on the PC.
* Thinking quality of the 1.7B model is weak: repetitive thoughts, near-duplicate goals, and once it spoke its own inner monologue as
  its reply. That is the smallest fallback model; the PC will use the 14B model.

**Bugs found and fixed during testing:**
* World object updates scanned every object for every object when it rained (10-day jump took 36 s; now 2 s).
* Knapping could never produce a flake from a stone harder than the hammer; now depends on hardness difference and brittleness.
* Measured speed in the UI was wrong (sampled one tick); now measured over a 6 s window.
* The GPU percentage was printed on a machine with no GPU (Ollama reports `size_vram` anyway); now GPU placement is only reported when an
  NVIDIA GPU is present.
* Object references with stray characters from the model (`o621'}}`) failed to resolve; now tolerated.
* Reworded duplicate goals were stored as new goals; now merged (word overlap ≥ 70 %).
* "Unknown" was accepted as a chosen name; non-names are now ignored.
* An identical repeated inward remark to the voice was logged again each time; now only once.
* The UI froze while the model was thinking (the state request waited for the mind's lock); it now shows the last state with
  "the mind is thinking…" and messages are queued and delivered at the next step.
* The world-command translator added an unrequested object; the prompt now says to include only what is asked.

**Not verified yet (needs the PC):** the qwen3:14b download and its speed on the RTX 5070 Ti, and the Windows launcher itself (it was
written for Windows 11 cmd and checked for CRLF line endings, but could not be run here).

## Cloud deployment (Render + Claude Haiku 5.5)

Runs unattended on Render (`render.yaml`), with an access key, a daily call budget and auto-resume after model errors.
Measured live: a 30-day jump took 54 s and 15 model calls (about $0.009); a 1-day full-detail jump takes about 6 min and 70 calls.

Bugs found on the live deployment and fixed:
* The model sometimes wrote a sentence before its JSON; the JSON is now extracted, and the server retries after an error.
* `go_to` stopped short or wandered around water; it now follows a shortest path and arrives within reach.
* A month jump ran at accelerated fidelity (about 70 min); beyond 7 days the auto setting now uses historical.
* A collapsed being never woke: the collapse check ran before the wake-up check while integrity was still at the floor.
* While the mind was thinking, the screen showed the body from before a jump; the live body is now shown.
* The activity panel was emptied by every restart, and an open page stopped updating; the feed is now saved and numbering continues.
* `wait` with 0 hours made the being idle for a full hour; 0 now means a short pause (15 min).

## 3D world and new interface

The 2D emoji map is replaced by a real-time 3D view of the same world, built with three.js (bundled, so the server still needs no
Node). Source in `frontend/` (`npm install && npm run build` writes `genesis/web/`). Everything drawn comes from the simulation:
the 72×72 tile grid and its elevation are smoothed into continuous terrain, rivers and lakes are one surface levelled from the water
tiles, and every plant, item, animal, structure and fire is an object from `/api/map`. Day, night, sun, moon, stars, fog, rain,
snow and lightning follow the simulation's clock and weather.

The interface is now a full-screen world with floating parts: a top bar (clock, weather, speed), a compact status card, a camera bar
and a dock of seven panels (Observe, Inhabitant, Mind, Communicate, World, Time, Chronicle), one open at a time; Settings holds
display, sound, saves and statistics. On phones the panels are bottom sheets and the dock shows five items plus More.

Server: `/api/map` now sends elevation and a terrain hash (`tv`) so the terrain is sent once; static files are gzipped and cached by
content hash; `/api/timeline` takes `after=` (for the time-jump summary); jobs record `from_t`.

Bug found while testing against the live world: a fire that ran out of fuel vanished silently, so the being kept trying to feed a
fire that was gone (a dry-grass flame lasts about 3 minutes). Burning out is now an event he perceives.
