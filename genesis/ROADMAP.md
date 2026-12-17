# GENESIS roadmap

Status key: **done** = built and tested in code; **next** = the next work; **planned** = designed but not started.

## Phase 1: the Mind (done, needs on-PC verification with the 14B model)
* Local model client, structured decisions, reflection, consolidation, period planning. **done**
* Memory: episodic, semantic, procedural, autobiographical, beliefs, self-model, goals, forgetting. **done**
* 18 persistent emotions, body, collapse and recovery. **done**
* World: terrain, materials, weather, seasons, plants, animals, fire, building, writing marks. **done**
* Divine channel and world commands with admin-only log. **done**
* Time controls and three fidelity levels; jumps up to 100 years. **done**
* Saves, backups, recovery, checkpoints, branching. **done**
* Browser observer UI with 2D map. **done**
* Windows launcher, setup, diagnostics, proof tests. **done**
* Run `Genesis.bat setup` on the target PC and record real timings for qwen3:14b in DEVLOG. **next** (needs the PC)

## Phase 2: the Universe in 3D (planned)
* A Godot 4 client that connects to the existing local API (polling now; a WebSocket stream to be added) and renders terrain,
  water, sky, weather, day and night, plants, animals, fire and the inhabitant's structures from the real world state.
* Camera modes: follow, free, the inhabitant's view radius.
* The 2D browser UI stays as the light client (and the phone view).
* Budget: the 14B model uses about 11 GB of VRAM, leaving about 5 GB for rendering.

## Phase 3: deeper interaction and discovery (planned)
* Larger world with streamed regions (the current 720 m limit is the main reason some creator requests are refused).
* More materials and processes (tanning, weaving, pottery glazing, metallurgy beyond copper), tools that degrade.
* Richer structure physics (load paths, roofs, doors), crafted containers, storage.
* Art and writing that persist and can be re-read by the inhabitant later.

## Phase 4: the Creator (planned)
* Creator "miracles" with lasting physical traces, revelation history, and analysis tools for how its trust evolved.
* Optional voice input (local speech-to-text) for divine messages.

## Phase 5: Time and history (planned)
* Background service so the world can keep running with the browser closed (the setting exists; a Windows service/tray app is planned).
* History browser with a timeline chart, chapter view, and comparison of branched timelines.
* Measured cost estimate shown before a long jump.

## Phase 6: advanced emergence (planned)
* Language drift: track the words it coins and how its usage changes.
* More inhabitants (the original two-agent idea) once one mind runs reliably on the target hardware.
* Fine-tuning experiments on its own life history (research option, off by default).
