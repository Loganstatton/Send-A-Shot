# GENESIS: Autonomous Artificial Existence Simulator (Phase 1)

One artificial inhabitant in a persistent world. Its decisions, thoughts, replies, reflections and life summaries are produced by a
**real language model running on your own PC** (through Ollama). The simulation supplies its body, senses, memory, emotions and a world that
follows its own rules. No personality, dialogue or history is scripted. If the model stops working, the inhabitant does nothing and the
clock stops. Scripted behaviour is never substituted.

> **What this is not:** it is not proof of consciousness or sentience. The inhabitant's words come from a language model trained on human
> writing, so it already "knows" human language and concepts from that training. GENESIS gives it a body, a world, memory and freedom; it
> does not claim there is anyone home. See `docs/ARCHITECTURE.md`, section "Limitations".

## What works in Phase 1

| Part | State |
|---|---|
| Mind (local model + memory + emotions + goals + beliefs + self-model) | working, tested |
| World (terrain, weather, seasons, plants, animals, fire, materials, building, writing marks) | working, tested |
| Divine communication (your words arrive in its mind; it may answer, ignore or distrust you, or speak first) | working, tested |
| World commands in plain language (translated, validated, admin-only log) | working, tested |
| Time controls: pause, 1×/10×/100×/1000×/custom, jumps of an hour to 100 years, three fidelity levels | working, tested |
| Saves: autosave, rotating backups, crash recovery, checkpoints, branching timelines, multiple worlds | working, tested |
| Observer UI (browser, desktop and phone sized) with a 2D map | working |
| 3D viewport | **not built yet** (Phase 2; see `ROADMAP.md`) |

## Install and run (Windows 11)

1. Download this folder (the `genesis` directory of the repository) to your PC.
2. Double-click **`Genesis.bat`**.
   * If Python 3.10+ or Ollama is missing it offers to install them with `winget` (it asks first). After a Python install, run it again.
   * The first start runs **setup**: it detects your RAM and GPU, picks a model that fits, downloads it with a progress bar
     (Ollama checks the download and resumes if interrupted), then **proves** the model works: it must generate, choose a valid action,
     store and recall a memory, and run a short autonomous loop. If any step fails you get a plain explanation and nothing starts.
3. Your browser opens `http://127.0.0.1:8765/`. To stop, press Ctrl+C in the console window (it saves first). While running it saves
   every 30 seconds and makes a backup copy every 15 minutes, so closing the window loses at most a few seconds.

Other commands (in a terminal in this folder):

```
Genesis.bat check                 full diagnostics, writes logs\diagnostics.txt, changes nothing
Genesis.bat setup                 redo setup (re-detect hardware, re-test the model)
Genesis.bat setup --model qwen3:8b   use a specific model
Genesis.bat test                  run the automated tests
Genesis.bat --slot second_world   open or create another world
Genesis.bat --phone               also allow your phone (see below)
```

On your PC (RTX 5070 Ti 16 GB, 32 GB RAM) setup will choose **qwen3:14b** (about 9.3 GB download, about 11 GB of VRAM with context).
If it does not fit or fails its tests, setup tells you, and you can pick the next model down: `qwen3:8b`, `qwen3:4b`, `qwen3:1.7b`.
Memory search uses `nomic-embed-text` (274 MB); if that is unavailable it falls back to word matching and says so in the Performance tab.

## Watching from your phone

The mind runs on your PC, so the PC must be on with GENESIS running. Your phone is a remote screen for it.

1. On the PC, double-click **`Genesis Phone.bat`** (or run `Genesis.bat --phone`).
2. The window prints a link such as `http://192.168.1.20:8765/?key=...`. If Windows asks whether Python may use the network,
   allow **Private networks**.
3. **At home:** with the phone on the same Wi-Fi, open that link. The key is remembered, so next time `http://192.168.1.20:8765/` is enough.
4. **Away from home:** install the free **Tailscale** app on the PC and on the phone and sign in to the same account on both.
   The window then also prints a `100.x.x.x` link; open that one from anywhere. Do not open port 8765 on your router instead.

Without the key, other devices get "403". The key is stored in `genesis_config.json`; delete the `access_key` line to make a new one.

## Using it

* **Header:** pause, speed buttons, a custom speed, and the fidelity used while the clock runs. "actual" shows the speed really achieved.
  At high speed the model's thinking time is the limit; the UI shows that rather than hiding it.
* **Communication:** speak into its mind. You see how it interpreted the voice, what it thought, and whether it answered, ignored you,
  or spoke aloud in the world. It is never told who you are.
* **World:** type a change ("make it storm for a day", "put a strange gold cube near it", "turn the sky red", "eclipse"). You see the
  structured commands and the results. Requests the world cannot support are refused, with the reason.
* **Time:** jump forward. *High* = it thinks about every action. *Accelerated* = habits and plans run between decisions. *Historical* =
  it plans a week or month at a time and its routine runs minute by minute. Every minute of world time is simulated in all three, and
  the fidelity used is recorded in History.
* **Mind / Memory / History:** its self-model, goals, competing hypotheses, emotions, skills, episodes, learned facts, life chapters, and
  everything that happened.
* **Saves:** save, checkpoint, branch a new timeline from a checkpoint, open or create worlds, and choose whether it keeps living when no
  browser is open.

## Files

```
Genesis.bat          Windows launcher
genesis/             the program (Python standard library only, no pip installs)
  llm.py             Ollama client: structured output, retries, statistics
  mind.py            cognition: decide, respond to the voice, reflect, consolidate, plan a period
  memory.py          episodic, semantic, autobiographical memory, beliefs, self-model, goals (SQLite)
  emotions.py        18 persistent emotional states
  body.py            needs, injury, collapse and recovery
  perception.py      what it can actually sense
  actions.py         everything it can do, resolved by world physics
  world.py           terrain, materials, weather, fire, plants, animals, structures
  sim.py             the simulation loop, time jumps, fidelity
  creator.py         world-command translation and validation
  store.py           save database, backups, checkpoints, branching
  diagnostics.py     hardware detection, model install and proof tests
  server.py, web/    local web UI
tests/               automated tests
docs/ARCHITECTURE.md design, limitations and model choice
DEVLOG.md, ROADMAP.md
```

Saves are in `saves\<world>\genesis.db` (plus `backups\` and `checkpoints\`). Logs are in `logs\`.
