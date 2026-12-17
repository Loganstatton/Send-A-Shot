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
* Browser observer UI (now the 3D world, see Phase 2). **done**
* Windows launcher, setup, diagnostics, proof tests. **done**
* Run `Genesis.bat setup` on the target PC and record real timings for qwen3:14b in DEVLOG. **next** (needs the PC)

## Phase 2: the Universe in 3D (first version done, in the browser instead of Godot)
Built with three.js in the existing web page, so it runs on the cloud deployment and on phones with no install.
* Continuous terrain from the simulation grid: curved coasts, elevation, mountains, carved river beds, caves. **done**
* Water: sea with reflections of the sky, rivers that flow downhill, lakes. **done** (no true mirror reflections of the land)
* Plants from the simulation: broadleaf and conifer trees (bare in winter), bushes with their berries, root plants, reeds, grass
  that moves in the wind; fruit shown only where the simulation has stock. **done**
* Loose items, animals (rabbit, deer, boar, fish), his structures (lean-to built from its real piece count, roofed once it shelters),
  fire with light and smoke. **done** (animals are simple shapes that glide between positions; no walk cycles yet)
* Sky: sun, moon, stars, clouds, day and night from the simulation's clock; fog, rain, snow, thunderstorms from its weather. **done**
* The inhabitant: a simple procedural figure posed by his real current action (walking, digging, eating, drinking, picking up,
  examining, striking, rubbing, building, sitting, sleeping, blacked out, shivering when cold). **done** (not a detailed
  rigged character model; no facial expressions)
* Camera: follow, behind him, his eyes, orbit, cinematic, free (WASD), world map, double-click to fly, stays clear of hills and rocks. **done**
* Graphics presets Low / Medium / High / Ultra. **done**
* Sound: wind, rain, thunder, water, fire, footsteps, synthesised from the world state, off by default. **done** (no animal calls or music)
* Snow lying on the ground after snowfall, footprints, seasonal leaf colours in the trees themselves. **planned** (the simulation does
  not track lying snow yet, so it is only shown while it snows)
* A WebSocket stream instead of polling (movement is smoothed between 2.5 s updates). **planned**

## Interface redesign (done)
* Full-screen world, floating top bar, status card, dock with seven panels, one open at a time, Esc to close. **done**
* Phones: bottom sheets you can swipe, five-item dock plus More, safe areas, 44 px touch targets. **done**
* Cinematic mode with subtitles of his recorded thoughts and words. **done**
* Time: quick jumps from 1 hour to 100 years, progress, cancel, and a summary built from what was recorded during the jump. **done**
* Chronicle: history and memory in one searchable list, repeats folded together; his story, events, memories, lessons. **done**
* Mind: readable self-model, his relationship with you, goals, open questions with credences, feelings over time from recorded changes. **done**
* World console: plain-language changes by category, pick a place in the world, developer details hidden. **done**
* Browser notifications when he speaks to you. **planned**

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
