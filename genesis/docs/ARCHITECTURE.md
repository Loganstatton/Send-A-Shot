# GENESIS architecture (Phase 1)

## 1. What the spec asks for, and what is realistic

The spec asks for an autonomous being with genuine cognition, rich memory, persistent emotions, a physical world it discovers by
experiment, a creator it may or may not trust, and time compression up to centuries. It must run locally on one PC
(Ryzen 7 9700X, RTX 5070 Ti 16 GB, 32 GB RAM) and must never fake intelligence or history.

### Limitations (stated plainly)

1. **No claim of consciousness.** A language model produces the inhabitant's choices and words. Whether that amounts to experience is
   unknown, and GENESIS makes no claim either way. The UI labels its output as model-generated.
2. **It is not a blank mind.** Every available language model was trained on human writing, so the inhabitant can use words and
   concepts from that training. GENESIS reduces this effect (the prompt gives it no facts about the world, no name, no purpose, no
   obligation to the voice, and everything it knows about *this* world must come from its own perception and memory), but cannot remove
   it. A truly blank learner would need a different kind of AI trained from nothing inside the simulation. That learner would not
   produce language for years of simulated time.
3. **Thinking costs real time.** The 14B model on a 5070 Ti should take roughly 1 to 4 seconds per decision (to be measured on the PC
   by `Genesis.bat check`). At high fidelity, 1000× speed therefore often turns into "as fast as it can think". The UI shows the speed
   actually achieved.
4. **Time compression is honest, not free.** In every fidelity level every simulated minute of the world is processed. What changes is
   how often the mind is consulted:

   | Fidelity | When the model is called | Rough cost per simulated year* |
   |---|---|---|
   | high | before each action | thousands of calls, hours of real time |
   | accelerated | when habits and plans run out, or something new happens | hundreds of calls |
   | historical | once per planning period (7, 30 or 120 days), plus consolidation and reflection | about 40–120 calls, a few minutes |

   \*Estimates; the Time tab measures the real values while a jump runs. A 100-year jump at 120-day periods is roughly 300 planning
   periods plus consolidations, so expect on the order of an hour or more of real time on the target PC. Nothing is summarised or
   invented to make it faster.
5. **The world is small.** 72 × 72 tiles of 10 m (720 m square). Commands that ask for things far beyond that are refused with the
   reason.
6. **2D observation only for now.** The 3D viewport is Phase 2. The 2D map shows the real world state.
7. **Simple physics.** Materials have numeric properties (hardness, brittleness, flammability, density, etc.) that drive outcomes such as
   knapping, fire, cooking, clay firing, smelting, floating and structural stability. This is a rules model, not a physics engine.

## 2. Architecture

A **hybrid**: simulation logic in Python handles everything that has a definite answer (physics, body, perception, emotion decay,
memory storage and retrieval, habits, executing plan steps). The **local language model** is used only for things that need judgement:

| Model call | Produces |
|---|---|
| `decide` | next action, a plan of up to 5 steps, goal changes, appraisal (emotion changes), importance, optional words to the voice |
| `respond_to_voice` | how it interprets the voice, its thought, whether to reply inwardly, speak aloud, or stay silent, belief updates |
| `reflect` | insights, belief and self-model updates, goal changes |
| `consolidate` | a life chapter summarising a day's episodes, and facts it believes it has learned |
| `plan_period` | a routine for a week or month in historical fidelity |
| `translate` (creator) | your world request turned into structured commands |

All calls use Ollama structured output (a JSON schema), are validated, and retry. If a call fails: the action is not taken, the error
is shown, and the clock is set to 0. There is no fallback personality.

Components:

* `llm.py`: Ollama HTTP client (standard library only), structured output, retry, statistics, embeddings.
* `world.py`: procedural island (noise terrain, lakes, river, caves), materials table, plants with seasonal stock, animals, weather,
  temperature, daylight, fire, decay, structures with stability and wear, and creator-only phenomena (sky colour, eclipse, gravity,
  multiple moons).
* `body.py`: energy, satiety, hydration, warmth, pain, sickness, integrity, wetness. Extreme states cause **collapse and later recovery,
  never death**. The being is not told it is immortal.
* `perception.py`: what is visible at the current light level and weather, what is within reach, sounds, sky, air.
* `actions.py`: 27 actions; outcomes come from material properties and skills (which grow with practice).
* `emotions.py`: 18 persistent states with decay, temperament, and appraisals from events and from the model.
* `memory.py`: SQLite store (below).
* `mind.py`: prompt building and the model calls listed above.
* `sim.py`: the loop, fidelity levels, time jumps, the inbox for the voice.
* `creator.py`: world-command operations, validation and execution.
* `store.py`: save database, backups, checkpoints, snapshots, branching.
* `server.py` + `web/`: local HTTP API and the observer UI.

## 3. Cognition loop

1. The world advances (in steps of 10 minutes at high fidelity, 60 otherwise; fire is always simulated in 10-minute steps).
2. Body and emotions update; perceivable events become interrupts.
3. If a voice message is waiting and it is conscious, `respond_to_voice` runs.
4. If interrupted, or with no plan, `decide` runs. Its context is built only from its perception, body sensations, emotions, active
   goals, held items, recalled memories (relevance + importance + recency + strength), learned facts, beliefs, its own self-model and
   recent life chapters.
5. In accelerated and historical fidelity, learned habits (water, food, sleep places it has discovered itself) and plan steps run
   without the model until something new happens.
6. Importance accumulates; past a threshold `reflect` runs. Once a day `consolidate` turns episodes into a chapter and facts.
7. Weak, unimportant, unrecalled memories fade daily; recalled memories strengthen.

## 4. Memory design

| Kind | Where |
|---|---|
| working memory | the context assembled for each call (perception, current plan, recent events) |
| episodic | `episodes` table: what, outcome, feeling, importance, strength, position, embedding |
| semantic | `knowledge` table: statements with confidence |
| procedural | skill levels plus learned habits |
| autobiographical | `chapters` (consolidated summaries), `self_history` |
| self-model | `self_model`: name, who I am, abilities, limitations, history, values, reality, purpose, the voice |
| beliefs | `beliefs`: competing hypotheses per question with credence and history |
| goals | `goals`: self-set, with status and progress |

Retrieval uses `nomic-embed-text` embeddings when available, otherwise word overlap (shown in the UI).

## 5. The creator

* **Divine communication:** your message enters its inbox and is perceived as an unexplained inner event. The model decides
  how to interpret it. Trust, suspicion, attachment and gratitude toward the voice are emotional states updated only by its own appraisals.
* **World commands:** translated at low temperature into operations from a fixed list, validated, executed, and recorded in an admin
  log that is never part of its context. It notices only what it can perceive, as an unexplained event.

## 6. Model choice

Checked in December 2026 (sources below). For 16 GB of VRAM the most recommended local models for agent work were Qwen3 14B and
gpt-oss 20B. gpt-oss 20B uses about 14 GB, leaving no room for the Phase 2 3D renderer, so **qwen3:14b** was chosen (Q4, about 9.3 GB,
about 11 GB with an 8k context), with a ladder of fallbacks: qwen3:8b, qwen3:4b, qwen3:1.7b. Setup chooses by detected VRAM and the
user can override with `--model`. Qwen3's thinking mode is turned off (`think: false`) for speed; structured output is enforced.

Sources:
* https://dev.to/rosgluk/best-llms-for-ollama-on-16gb-vram-gpu-393h
* https://www.docker.com/blog/local-llm-tool-calling-a-practical-evaluation/
* https://www.morphllm.com/best-ollama-models
* https://dev.to/onewallai/9-reasons-qwen359b-outshines-larger-models-for-local-agents-on-rtx-5070-ti-5c69

## 7. Reliability

`diagnostics.py` (run by setup, check and every start):
hardware (RAM, GPU via `nvidia-smi`), Python version, Ollama presence and server start, model presence, download with progress
(Ollama verifies sha256 and resumes interrupted downloads), then **proof tests**: a real generation, GPU offload percentage, a valid
action choice, storing and recalling a memory and using it, embeddings, and an autonomous loop in a temporary world. Results go to
`logs/diagnostics.txt`. A failed test stops startup with the reason and the next step to try.

Saves: SQLite in WAL mode, saved every 30 s while running, a backup copy every 15 min (6 kept), automatic snapshots before and after
time jumps, named checkpoints, and branching (a checkpoint copied into a new world). A database that fails its integrity check on load
is restored from the newest healthy backup, and that is logged.
