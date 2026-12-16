# Genesis

**Genesis** is an observation laboratory. Two artificial agents begin with no memories, names, goals, or knowledge in a persistent 2D world. You watch what emerges.

It is not a game. Nothing tells the agents to survive, cooperate, make fire, or believe in you.

Everything runs locally on your PC. Simulation, memory, and all AI inference stay on your own computer (Python + Ollama on your GPU). The dashboard is a web page that the program serves to your own browser, or to your phone on your Wi-Fi. The browser only draws pictures. No AI runs in the browser, and there are no API fees.

---

## 1. Architecture

```
┌──────────────────────────── one agent (×2, fully independent) ────────────────────────────┐
│                                                                                            │
│  BODY (mind.py)            raw signals only: hunger, thirst, fatigue, pain, body temp,     │
│                            injury, sickness, wetness, health → death                       │
│        │                                                                                   │
│  PERCEPTION (perception.py)  appearance only: "a moving, murmuring clear surface",         │
│        │                     never "water". Same-looking things share a signature.         │
│        ▼                                                                                   │
│  EMBODIED LEARNER (mind.py: Learner)   ← the ONLY store of verified world knowledge        │
│     (action, appearance) → running mean of what actually happened to the body,             │
│     outcome novelty, delayed credit (sickness hours later), learning by watching the other │
│        │                                                                                   │
│  ACTION SELECTION (agent.py)  softmax over motor primitives × perceived things:            │
│     value = learned relief × bodily urgency + curiosity for the untried                    │
│             + emotional modulation + bounded bias from the language mind                   │
│        │                                                                                   │
│  PHYSICS (world.py) decides the outcome. Always.                                           │
│                                                                                            │
│  EMOTIONS (mind.py)  curiosity, fear, happiness, sadness, loneliness, anger,               │
│     trust/attachment to the other, trust in the voice. Baselines drift with lived          │
│     experience → temperament emerges instead of being assigned.                            │
│                                                                                            │
│  MEMORY (memory.py, SQLite)  short-term buffer + long-term episodic store, own rows only.  │
│     Salience = emotional intensity at encoding; consolidation happens during sleep.        │
│                                                                                            │
│  LANGUAGE MIND (cognition.py → local LLM via Ollama)                                       │
│     Input: ONLY this agent's sensations, percepts, memories, verified associations,        │
│            self-coined words, beliefs, what it heard, what the voice said.                 │
│     Output: inner monologue, feeling, speech, reply to the voice, coined words,            │
│             beliefs, impressions, and an *intention* (a nudge, not a command).             │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Why it is hybrid.** A pretrained language model already "knows" that water quenches thirst, that friction makes fire, and that red berries might be food. If the language model drove the body directly, the agents would only *act out* that knowledge. So Genesis splits the mind in two:

| Layer | Role | Where its knowledge comes from |
|---|---|---|
| Embodied learner | decides what the body does | only from what physically happened to this body, or what it watched the other body do |
| Language mind | thinks, feels, talks, interprets the voice | the LLM's fluency, constrained to the agent's own records |

### The world (`world.py`)

A 112×84 tile world, generated from a seed. It has lakes, rivers, sand, grassland, forest, hills, mountains, caves, and an edge where the world just ends in grey nothing.

Every object carries physical properties: mass, hardness, length, sharpness, brittleness, dryness, flammability, pliability, nutrition, hydration, toxicity, pathogens, and spoilage. The rules are generic:

- **Friction:** rubbing builds heat in proportion to hardness and dryness. Wet material barely warms. Above an ignition point that depends on the tinder's dryness, fire starts.
- **Fire:** consumes fuel, spreads across dry ground in wind, cooks food lying in it (cooked food loses its pathogens), and lights the darkness. Rain puts it out.
- **Fracture:** striking a brittle stone with something hard can split off a sharp flake. Hard flint on hard stone can throw sparks, and sparks landing on dry tinder can ignite it.
- **Binding:** pressing two things together with something pliable binds them into one composite. Its mass, length, and sharpness add up, so it can strike harder.
- **Shelter:** things set down on a tile, trees, and caves reduce rain and wind there.
- **Food and illness:** toxins sicken fast. Pathogens (raw or spoiled flesh) sicken hours later, so cause and effect are not obvious.
- **Ecology:** berries regrow by season, fruit ripens in late summer, and mushrooms appear after rain. Rabbits and deer graze, breed, and flee. Wolves hunt, attack at night when hungry, and avoid fire. Fish move in the lakes. Stone and flint are finite.
- **Time and weather:** a day/night cycle, four seasons (6 days each by default), clear, cloudy, rain, storm, and snow. Lightning can start fires. Temperature depends on season, time of day, weather, altitude, and caves.

There are **no recipes, no crafting menu, and no tech tree.** "Make fire" is not an action. The only actions are motor primitives: *grab, put your mouth to, strike (with), rub (against), touch, set down, press together and bind, drape over yourself, hold out to the other, step into, sit still, lie down, cry out, wander, go near, move away from, go back to where you once saw...*

### How agents learn

The learner keeps, for each *(primitive, appearance)* pair such as `mouth|moving-surface`, the average change in every discomfort channel that followed. Nothing is pre-seeded; at birth the table is empty (a unit test checks this).

- **Curiosity** pulls toward untried pairs. Discomfort without a known remedy makes the agent restless and more exploratory. This is a generic drive, not a hint.
- **Generalisation:** if putting several things in the mouth eased hunger, an untried thing in the mouth inherits a weak version of that expectation.
- **Delayed credit:** when sickness rises, recent ingestions share the blame. This is how an agent can come to suspect raw flesh, and sometimes blame the wrong thing.
- **Watching the other:** if an agent sees the other being act and visibly ease or flinch, it learns too, at about a third of the weight of doing it itself.
- **Places:** an agent remembers where things it found valuable looked like they were, and can go back.

In headless test runs with the language model turned off, agents independently discovered drinking from water, eating berries, sleeping, catching fish and rabbits, knapping flint into sharp flakes, binding objects, and giving objects to each other. Several also died: of thirst before they found water, of starvation, or of sickness from eating raw carcasses and toxic berries. Outcomes differ between worlds and runs.

### The language mind

Every ~60 simulated minutes, after salient events, when it hears speech, and immediately when you speak, an agent's state is rendered into a prompt from **its own records only** and sent to the local model. The reply can:

- voice a thought and a feeling,
- **speak aloud**: the words are generated, and the other agent hears them if within 12 tiles; its own language mind then interprets them,
- **reply to your voice** (inwardly) and update what it thinks the voice is, and how much it trusts it,
- coin words for things (`"zum" = moving-surface`); those words then replace descriptions in its future prompts,
- choose a name for itself, form beliefs, and update its impression of and trust in the other,
- state an intention. This adds a bounded bonus (default +0.6) to one candidate action. The body may still do something else, and the world decides what happens.

There is no scripted dialogue, no dialogue tree, and no keyword matching. If the model server is down, there are **no thoughts, no speech, and no replies**. The dashboard says the language layer is offline and fills nothing in.

---

## 2. Preventing agents from "pretending to learn"

1. **No names for things.** The world is rendered to agents as appearance, sound, smell, motion, and warmth. Unit tests scan every description and a full prompt for words like *water, tree, berry, fire, wolf, stone* and fail if one appears. During development, those tests caught a cave description that said "rock".
2. **Look-alikes are genuinely ambiguous.** Bare bushes of the edible and toxic kinds look identical. Some pale mushrooms are toxic and some are not. Appearance is evidence, not an answer.
3. **No high-level actions exist.** The language model cannot "build a shelter" or "make fire". It can only nudge the body toward primitives, and physics decides the result.
4. **Verified knowledge has a separate ledger.** The *Knowledge* panel lists only associations backed by recorded bodily experience or observation, with counts. What the language model *says* goes into *Beliefs*, labelled as unverified, with its source (self, the other being, the voice).
5. **Leakage is measured, not hidden.** Every generated text is scanned for pretrained concepts (water, fire, food, tool, god, simulation...) the agent has no grounding for. Words that you or the other being said to it are excluded, since it heard them. Each subject's leakage tally appears in the *Mind* tab and in exports. A unit test checks that an LLM claiming "I have made fire" changes no physics and no verified knowledge.
6. **Ablation switch.** Set *Intention → body influence* to 0 in the Lab tab and the body ignores the language mind entirely. Comparing runs shows what language contributes.

### Honest limitations

- **The language model is not blank.** Its English fluency comes bundled with concepts. The prompts tell it that it knows only what it has experienced, and the leakage detector measures how often it slips, but it will still sometimes guess correctly *because it is pretrained*. Lexical detection also misses paraphrases.
- **They will speak English** (or whatever language the model favours). A truly emergent proto-language is not achievable with a pretrained model. What you can observe is coined vocabulary, naming, and shared beliefs.
- **The embodied learner is simple:** an associative, homeostatic, curiosity-driven value model, not deep RL. It is transparent and fast, and it learns within one lifetime. It will not discover long multi-step plans (rub for 40 turns *with tinder present* to make fire) easily. Language intentions can make such sequences more likely. If neither agent makes fire in 100 days, that is a legitimate result.
- **Emotions are numbers with dynamics.** They influence behaviour, memory salience, and prompts. They are not, and are not claimed to be, feelings, consciousness, or sentience.
- **Speed vs. thought density.** One GPU serves both minds one request at a time (~1–4 s each). With *Hold time while thinking* on (the default), time pauses during thoughts, so minds stay present at any speed setting. Turn it off and the world runs faster, but the minds think less often relative to world time, and the body acts on habit between thoughts.

---

## 3. Install & run (Windows 11)

You need:

- **Python 3.10+.** The launcher offers to install it with `winget` if it's missing.
- **Ollama** (https://ollama.com/download). The launcher offers `winget install Ollama.Ollama`.
- **A model.** On first run the launcher offers to download `qwen2.5:14b` (≈9 GB). It fits in 16 GB of VRAM with room for context.

No `pip install` is needed. Genesis uses only the Python standard library.

### Steps

1. Copy the `genesis` folder anywhere, e.g. `C:\Genesis`.
2. Double-click **`Genesis.bat`**. It:
   - checks Python, SQLite, the GPU (`nvidia-smi`), and Ollama, and offers to install what's missing,
   - starts Ollama if it isn't running,
   - checks the model, offers to download it, and runs a test inference on the GPU,
   - checks the port, opens or resumes your latest experiment, and opens the dashboard in your browser.
3. The simulation starts **paused**. Press ▶.

To watch on your **phone**, double-click **`Genesis-Phone.bat`** and open the full link it prints (with `?key=...`) on a phone on the same Wi-Fi. If Windows asks, allow Python through the firewall on *Private* networks only. The key is random on every launch. On the phone you can tap an agent to open its mind, pinch to zoom, drag to pan, and use ⇕ to enlarge the panel. You can also "Add to Home Screen".

### Remote access (checking on them away from home)

Genesis keeps running on your PC while you're out; your phone just needs a private route to it.
Use **Tailscale** (free for personal use): it links your own devices into a private network without opening
any port on your router, so nobody else on the internet can reach the observatory.

1. Install Tailscale on the PC (https://tailscale.com/download/windows) and on your phone (App Store / Play Store),
   and sign in to both with the same account.
2. Start `Genesis-Phone.bat`. It prints an extra line: `Away from home (Tailscale on): http://100.x.y.z:8765/?key=...`
3. Open that link on your phone, from anywhere, with Tailscale switched on in the phone app.
4. Keep the PC awake: Settings → System → Power → "When plugged in, put my device to sleep after: Never".

Do **not** port-forward Genesis on your router: it is a plain HTTP server meant for private networks.

### Command line

```
Genesis.bat --check          run every check and exit
Genesis.bat --pull           download the model without asking
Genesis.bat --model qwen2.5:7b    use a different/faster model
Genesis.bat --no-llm         run with language minds disabled (embodied learning only)
Genesis.bat --experiment NAME     open or create a named experiment
Genesis.bat --port 8766      use another port
```

`genesis_config.json` is created on first run. You can change `model`, `host`, `fallback_models`, `temperature`, and `port` there. Set `"provider": "openai"` and `"host": "http://127.0.0.1:8080"` to use llama.cpp's `llama-server` instead of Ollama. The `"sim"` block overrides world settings, e.g. `{"season_days": 10, "think_interval": 45}`.

**Model choices for an RTX 5070 Ti (16 GB):** `qwen2.5:14b` (default, best balance), `qwen2.5:7b` or `llama3.1:8b` (faster, shallower), `qwen2.5:32b` (deeper but partly offloaded to CPU, so slow). Any Ollama chat model that can produce JSON works.

### Troubleshooting

| Symptom | Fix |
|---|---|
| Red dot / "language minds offline" | Ollama isn't running or the model is missing. Run `Genesis.bat --check`. |
| `HTTP 404 ... model not found` | `ollama pull qwen2.5:14b`, or set an installed model in `genesis_config.json` |
| Very slow thoughts | check `nvidia-smi` shows Ollama on the GPU; try `qwen2.5:7b` |
| "port already in use" | Genesis is already open: use the existing tab, or `--port 8766` |
| Phone can't connect | use `Genesis-Phone.bat`, the same Wi-Fi, the full link with `?key=`, and allow the firewall prompt |
| Settings broken | delete `genesis_config.json` |
| Experiment won't load | each experiment is a folder in `experiments\` (`state.json` + `memory.db`). Open another one from the Lab tab. |

---

## 4. The observatory

- **Map:** live world with day/night, fire light, rain, and snow. Zoom, pan, follow A or B. *Labels* shows true object identities to you only; the agents never get them. Thought and speech bubbles float over each subject.
- **Subjects:** what each subject is doing, its inner monologue, needs, emotions, and trust and attachment.
- **Mind:** sensations as they are rendered to the subject, its percepts (with the hidden truth in grey for you), the current value of every possible action, beliefs, its view of the other, its view of the voice, coined words, emergent temperament, leakage tally, and short-term memory.
- **Voice:** talk to A, B, or both. They experience you as an unexplained inner voice and answer (or don't) in their own way.
- **Dialogue:** everything they've said to each other, plus their thoughts, naming events, and new beliefs.
- **Knowledge:** verified knowledge, "firsts", and the full table of learned associations.
- **Memory:** searchable episodic memory per subject, with a long-term filter.
- **History:** significant events (first fire, first kill, first words, deaths, lightning fires...).
- **Lab:** pause, resume, and speed; save or reload; export JSON or a Markdown transcript; restart with blank minds in the same or a new world; create or open independent experiments; ablation and timing controls.

Saving happens automatically every simulated day and on exit (Ctrl+C in the window).

---

## 5. Tests

```
cd genesis
python -m unittest discover -s tests -v
```

There are 21 tests, covering:

- world physics: friction ignition, wet failure, rain extinguishing fire, cooking
- deterministic generation and save/load round-trips
- no object names in percepts or prompts
- look-alike ambiguity
- blank start
- learning thirst relief from experience
- social learning by watching
- delayed sickness credit
- memory privacy
- voice → reply → belief plumbing
- speech delivery between agents
- leakage detection
- language claims cannot create outcomes
- offline model producing **no** fake text
- the HTTP API with access-key enforcement, export, and restart

`tests/fake_llm.py` is a **test double**. It imitates Ollama's HTTP shape with mechanical replies, so the plumbing can be tested on machines without a GPU. The application never uses it.

**What was verified where:** everything above was run on Linux without a GPU. That covers the full test suite, multi-day headless runs, and the dashboard in a real browser at iPhone and desktop sizes. **Real inference against Ollama on your RTX 5070 Ti has not been run by me.** The client follows Ollama's documented `/api/chat` (with JSON-schema structured output, plus an automatic fallback to plain JSON mode for older Ollama versions). `Genesis.bat --check` runs a real test inference on your machine and reports the result.

## 6. Files

```
genesis/
  Genesis.bat, Genesis-Phone.bat   Windows launchers
  genesis/__main__.py   checks + launcher      world.py      physics, ecology, weather
  genesis/perception.py appearance-only senses  mind.py       body, emotions, learner
  genesis/agent.py      primitives & choices    memory.py     SQLite episodic memory
  genesis/cognition.py  prompts, LLM layer, leakage   llm.py   Ollama / OpenAI-compatible client
  genesis/sim.py        simulation loop, save/load, export
  genesis/server.py     JSON API + static UI    web/          mobile-first dashboard
  tests/                unit + integration tests
  experiments/          your runs (created at first launch)
```
