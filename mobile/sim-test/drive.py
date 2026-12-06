#!/usr/bin/env python3
"""Drives the NEXT iPhone app in a simulator like a person would, and records what it sees.

Run by .github/workflows/ios-simulator.yml on a Mac: the app is pointed at a private demo copy of NEXT
(scripts/demo-server.mjs), never production. Uses Facebook's idb to read what's on screen (the accessibility tree,
which includes the web content) and to tap and type. Every step is screenshotted; each step's screen description is
saved as JSON next to it, so a failure can be diagnosed from the artifacts alone.

Env: UDID (simulator), OUT (folder for screenshots), DEMO_INFO (demo-info.json), BUNDLE (app id), DATABASE_URL, SCHEMA.
Exit code 1 if any required step failed.
"""
import json, os, re, subprocess, sys, time

UDID, OUT, BUNDLE = os.environ["UDID"], os.environ["OUT"], os.environ.get("BUNDLE", "com.sendashot.next")
INFO = json.load(open(os.environ["DEMO_INFO"]))
os.makedirs(OUT, exist_ok=True)
results = []


def run(cmd, timeout=60):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def idb(*args, timeout=60):
    return run(["idb", *args, "--udid", UDID], timeout=timeout)


def _parse(out):
    try:
        data = json.loads(out or "[]")
    except json.JSONDecodeError:
        data = [json.loads(line) for line in (out or "").splitlines() if line.strip().startswith("{")]
    return data if isinstance(data, list) else [data]


def _flatten(items):
    flat = []
    for e in items:
        if isinstance(e, dict):
            flat.append(e)
            flat.extend(_flatten(e.get("children") or []))
    return flat


def elements():
    """Everything on screen, web content included: idb's nested listing reaches into the web view."""
    flat = _flatten(_parse(idb("ui", "describe-all", "--json", "--nested").stdout))
    if len(flat) <= 1:
        flat = _flatten(_parse(idb("ui", "describe-all", "--json").stdout)) or flat
    return flat


def probe():
    """Print what idb can see, three ways, so the log shows which one reaches into the web view."""
    for args in (["describe-all", "--json"], ["describe-all", "--json", "--nested"], ["describe-point", "--json", "220", "300"]):
        r = idb("ui", *args)
        print(f"      probe {' '.join(args)}: {(r.stdout or r.stderr or '')[:1500]}", flush=True)


def text_of(e):
    return " ".join(str(e.get(k) or "") for k in ("AXLabel", "AXValue", "title", "AXUniqueId")).strip()


def find(pattern, kinds=None, timeout=30, pick="first"):
    """Wait for an on-screen element whose label/value matches `pattern` (regex, case-insensitive)."""
    rx = re.compile(pattern, re.I)
    end = time.time() + timeout
    while True:
        found = [e for e in elements() if rx.search(text_of(e)) and (not kinds or (e.get("type") or e.get("role") or "") in kinds)
                 and (e.get("frame") or {}).get("width", 0) > 0]
        if found:
            if pick == "last":
                return max(found, key=lambda e: e["frame"]["y"])
            return found[0]
        if time.time() > end:
            raise RuntimeError(f"nothing on screen matches {pattern!r}")
        time.sleep(1)


def tap(e):
    f = e["frame"]
    idb("ui", "tap", str(round(f["x"] + f["width"] / 2)), str(round(f["y"] + f["height"] / 2)))
    time.sleep(1.2)


def type_text(s):
    idb("ui", "text", s)
    time.sleep(0.6)


def shot(name):
    run(["xcrun", "simctl", "io", UDID, "screenshot", os.path.join(OUT, f"{name}.png")])
    with open(os.path.join(OUT, f"{name}.json"), "w") as fh:
        json.dump(elements(), fh, indent=1)


def psql(q):
    url = os.environ.get("DATABASE_URL")
    if not url:
        return None
    r = run(["psql", url, "-qAt", "-c", f"SET search_path={os.environ['SCHEMA']}; {q}"])
    return (r.stdout or "").strip().splitlines()[-1] if r.stdout.strip() else None


def screen_summary(limit=30):
    seen = []
    for e in elements():
        t = text_of(e)
        if t and t not in seen:
            seen.append(t)
    return " | ".join(x[:50] for x in seen[:limit])


def app_log(name):
    r = run(["xcrun", "simctl", "spawn", UDID, "log", "show", "--last", "3m", "--style", "compact",
             "--predicate", 'process == "App" OR subsystem CONTAINS "capacitor"'], timeout=120)
    path = os.path.join(OUT, f"{name}-app.log")
    open(path, "w").write(r.stdout or "")
    tail = "\n".join((r.stdout or "").splitlines()[-25:])
    print(f"      app log (last lines):\n{tail}", flush=True)


def step(n, name, fn, required=True):
    label = f"{n:02d}-{name}"
    try:
        detail = fn() or ""
        shot(label)
        results.append({"step": label, "ok": True, "detail": detail})
        print(f"PASS  {label}  {detail}", flush=True)
        print(f"      on screen: {screen_summary()}", flush=True)
    except Exception as exc:  # noqa: BLE001 - record and keep going so later steps still get screenshots
        shot(label + "-FAILED")
        results.append({"step": label, "ok": False, "required": required, "detail": str(exc)})
        print(f"FAIL  {label}  {exc}", flush=True)
        print(f"      on screen: {screen_summary(60)}", flush=True)
        app_log(label)


def app_running():
    r = run(["xcrun", "simctl", "spawn", UDID, "launchctl", "list"])
    return f"UIKitApplication:{BUNDLE}" in (r.stdout or "") or BUNDLE in (r.stdout or "")


# ---------------------------------------------------------------------------------------------------------------------
def open_app(timeout=180):
    """A brand-new simulator's first app launch can take minutes; try a few times."""
    last = None
    for _ in range(3):
        try:
            r = run(["xcrun", "simctl", "launch", "--terminate-running-process", UDID, BUNDLE], timeout=timeout)
            if r.returncode == 0:
                return r.stdout.strip()
            last = r.stderr.strip()
        except subprocess.TimeoutExpired as exc:
            last = f"launch timed out after {timeout}s"
        time.sleep(10)
    raise RuntimeError(f"the app would not open: {last}")


def launch():
    pid = open_app()
    time.sleep(20)
    probe()
    find(r"Find them first|Back emerging artists", timeout=180)
    return f"app opened on Discover ({pid})"


def sign_in():
    tap(find(r"^Log in$", timeout=20))
    tap(find(r"Email", kinds={"TextField", "SearchField"}, timeout=30))
    type_text(INFO["signIn"]["email"])
    tap(find(r"Password", kinds={"SecureTextField", "TextField"}, timeout=10))
    type_text(INFO["signIn"]["password"])
    tap(find(r"^Log in$", kinds={"Button"}, timeout=10, pick="last"))
    find(r"Rue Delgado", timeout=40)
    return f"signed in as {INFO['signIn']['name']}"


def push_prompt():
    alert = find(r"Would Like to Send You Notifications|Notifications may include", timeout=25)
    shot("03a-push-prompt")
    tap(find(r"^Allow$", timeout=10))
    return f"iOS asked for notification permission ({text_of(alert)[:60]}…); tapped Allow"


def open_artist():
    tap(find(r"Rue Delgado", timeout=20))
    find(r"Founding Edition spots left", timeout=40)
    return "artist page open"


def share_sheet():
    tap(find(r"^Share$", kinds={"Button"}, timeout=20))
    find(r"Copy|AirDrop|Messages|Mail|Save to Files|Reminders", timeout=20)
    shot("05a-share-sheet")
    try:
        tap(find(r"^Close$|^Cancel$", timeout=5))
    except RuntimeError:
        idb("ui", "swipe", "200", "300", "200", "900", "--duration", "0.3")
    time.sleep(1.5)
    return "the iPhone share sheet opened (native Share plugin)"


def buy():
    tap(find(r"^Buy ·|^Buy\b", kinds={"Button"}, timeout=20, pick="last"))
    tap(find(r"Review purchase", timeout=20))
    tap(find(r"Confirm purchase", timeout=20))
    try:
        tap(find(r"^Skip$", timeout=20))
    except RuntimeError:
        pass
    find(r"See your card|Keep going|BACKER", timeout=30)
    time.sleep(2)
    n = psql(f"SELECT COUNT(*) FROM next_transactions WHERE user_id = {INFO['signIn']['id']} AND artist_id = {INFO['revealArtist']['id']}")
    return f"bought Rue Delgado; Founding card revealed; trades recorded: {n}"


def profile():
    try:
        tap(find(r"^Keep going$", timeout=10))
    except RuntimeError:
        pass
    tap(find(r"^You$", timeout=20, pick="last"))
    find(r"Edit profile|Followers", timeout=40)
    return "own profile open"


def push_token():
    n = psql("SELECT COUNT(*) FROM push_tokens")
    if n is None:
        return "not checked (no database access)"
    if int(n) == 0:
        raise RuntimeError("no push token reached the server (expected on an unsigned simulator build: Apple only issues tokens to signed apps)")
    return f"{n} push token(s) registered with the server"


def offline():
    run(["xcrun", "simctl", "terminate", UDID, BUNDLE])
    app_dir = run(["xcrun", "simctl", "get_app_container", UDID, BUNDLE, "app"]).stdout.strip()
    cfg_path = os.path.join(app_dir, "capacitor.config.json")
    cfg = json.load(open(cfg_path))
    cfg["server"]["url"] = "http://localhost:9/next"          # nothing listens there: like having no connection
    json.dump(cfg, open(cfg_path, "w"))
    open_app()
    find(r"You.re offline|Try again", timeout=90)
    return "offline screen shown with Try again"


steps = [
    ("discover", launch, True),
    ("sign-in", sign_in, True),
    ("push-permission", push_prompt, False),
    ("artist-page", open_artist, True),
    ("share-sheet", share_sheet, False),
    ("buy-and-reveal", buy, True),
    ("profile", profile, True),
    ("push-token", push_token, False),
    ("offline-screen", offline, True),
]
for i, (name, fn, req) in enumerate(steps, 1):
    step(i, name, fn, req)
    if not app_running() and name != "offline-screen":
        results.append({"step": f"{i:02d}-{name}-crash-check", "ok": False, "required": True, "detail": "the app is no longer running"})
        print("FAIL  the app is no longer running", flush=True)
        break

json.dump(results, open(os.path.join(OUT, "results.json"), "w"), indent=2)
failed_required = [r for r in results if not r["ok"] and r.get("required", True)]
print(f"\n{sum(r['ok'] for r in results)}/{len(results)} steps passed; {len(failed_required)} required step(s) failed")
sys.exit(1 if failed_required else 0)
