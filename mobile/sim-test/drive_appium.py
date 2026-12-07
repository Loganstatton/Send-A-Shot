#!/usr/bin/env python3
"""Drives the NEXT iPhone app in a simulator like a person would, through Appium (XCUITest).

Run by .github/workflows/ios-simulator.yml against a private demo copy of NEXT (scripts/demo-server.mjs), never
production. Appium can reach both halves of the app: the web view (NEXT's pages, through Safari's Web Inspector
connection: the Debug build's web view is inspectable) and the native layer (iOS's notification prompt, the share
sheet). Every step is screenshotted; the log says what was on screen.

Env: UDID, OUT, DEMO_INFO, BUNDLE, DATABASE_URL, SCHEMA. Exit code 1 if any required step failed.
"""
import json, os, subprocess, sys, time

from appium import webdriver
from appium.options.ios import XCUITestOptions
from appium.webdriver.common.appiumby import AppiumBy
from selenium.webdriver.common.by import By

UDID, OUT, BUNDLE = os.environ["UDID"], os.environ["OUT"], os.environ.get("BUNDLE", "com.sendashot.next")
INFO = json.load(open(os.environ["DEMO_INFO"]))
os.makedirs(OUT, exist_ok=True)
results = []


def run(cmd, timeout=120):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def psql(q):
    url = os.environ.get("DATABASE_URL")
    if not url:
        return None
    r = run(["psql", url, "-qAt", "-c", f"SET search_path={os.environ['SCHEMA']}; {q}"])
    lines = (r.stdout or "").strip().splitlines()
    return lines[-1] if lines else None


opts = XCUITestOptions()
opts.udid = UDID
opts.bundle_id = BUNDLE
opts.no_reset = True
opts.new_command_timeout = 900
opts.set_capability("appium:wdaLaunchTimeout", 600000)
opts.set_capability("appium:wdaConnectionTimeout", 600000)
opts.set_capability("appium:webviewConnectTimeout", 60000)
opts.set_capability("appium:additionalWebviewBundleIds", ["*"])
opts.set_capability("appium:autoAcceptAlerts", False)
# The simulator is already booted without a window (CI has no screen); otherwise Appium reboots it to show one.
opts.set_capability("appium:isHeadless", True)
opts.set_capability("appium:simulatorStartupTimeout", 600000)
d = webdriver.Remote("http://127.0.0.1:4723", options=opts)
d.implicitly_wait(0)


def native():
    d.switch_to.context("NATIVE_APP")


def web(timeout=90):
    end = time.time() + timeout
    while time.time() < end:
        ctxs = [c for c in d.contexts if c.startswith("WEBVIEW")]
        if ctxs:
            d.switch_to.context(ctxs[-1])
            return
        time.sleep(2)
    raise RuntimeError(f"no web view to connect to (contexts: {d.contexts})")


def wait(fn, timeout=30, what="element"):
    end, last = time.time() + timeout, None
    while time.time() < end:
        try:
            r = fn()
            if r:
                return r
        except Exception as exc:  # noqa: BLE001
            last = exc
        time.sleep(1)
    raise RuntimeError(f"timed out waiting for {what}" + (f" ({last})" if last else ""))


def by_text(text, tag="*"):
    return wait(lambda: next((e for e in d.find_elements(By.XPATH, f"//{tag}[normalize-space()='{text}']") if e.is_displayed()), None),
                what=f"'{text}'")


def click(el):
    d.execute_script("arguments[0].scrollIntoView({block:'center'}); arguments[0].click();", el)
    time.sleep(1.5)


def page_has(text, timeout=40):
    return wait(lambda: text in d.execute_script("return document.body ? document.body.innerText : ''"), timeout, f"page text '{text}'")


def page_summary():
    try:
        if d.current_context == "NATIVE_APP":
            return " | ".join(sorted({e.get_attribute("label") or "" for e in d.find_elements(AppiumBy.XPATH, "//*[@label]")} - {""}))[:900]
        return d.execute_script("return location.pathname + ' :: ' + (document.body ? document.body.innerText : '')").replace("\n", " ⏎ ")[:900]
    except Exception as exc:  # noqa: BLE001
        return f"(couldn't read the screen: {exc})"


def shot(name):
    # A screenshot is evidence, never a reason to stop: the simulator can be slow to capture while the 3D card animates.
    path = os.path.join(OUT, f"{name}.png")
    try:
        d.get_screenshot_as_file(path)
        return
    except Exception:  # noqa: BLE001
        pass
    try:
        run(["xcrun", "simctl", "io", UDID, "screenshot", path], 45)
    except Exception as exc:  # noqa: BLE001
        print(f"      (no screenshot for {name}: {exc})", flush=True)


def step(n, name, fn, required=True):
    label = f"{n:02d}-{name}"
    try:
        detail = fn() or ""
        shot(label)
        results.append({"step": label, "ok": True, "detail": detail})
        print(f"PASS  {label}  {detail}\n      on screen: {page_summary()}", flush=True)
    except Exception as exc:  # noqa: BLE001
        shot(label + "-FAILED")
        results.append({"step": label, "ok": False, "required": required, "detail": str(exc)[:500]})
        print(f"FAIL  {label}  {str(exc)[:500]}\n      on screen: {page_summary()}", flush=True)


# ---------------------------------------------------------------------------------------------------------------------
def discover():
    web(120)
    page_has("Find them first", 120)
    return f"Discover loaded in the app ({d.current_context})"


def sign_in():
    web()
    click(by_text("Log in", "a"))
    page_has("Forgot password", 40)
    email = wait(lambda: d.find_element(By.ID, "auth-email"))
    email.click(); email.send_keys(INFO["signIn"]["email"])
    pw = d.find_element(By.ID, "auth-password")
    pw.click(); pw.send_keys(INFO["signIn"]["password"])
    click(d.find_element(By.CSS_SELECTOR, "form button[type=submit]"))
    # Signed in = back on NEXT with the signed-in navigation (the "You" tab), not the guest "Sign up free" header.
    try:
        wait(lambda: d.execute_script("return !!document.querySelector(\"a[href='/next/you']\") && !document.body.innerText.includes('Sign up free')"),
             60, "the signed-in app")
    except RuntimeError:
        alerts = d.execute_script("return [...document.querySelectorAll('[role=alert]')].map(e => e.innerText).filter(Boolean).join(' | ')")
        raise RuntimeError(f"still signed out at {d.execute_script('return location.pathname')}; alerts: {alerts or 'none'}")
    return f"signed in as {INFO['signIn']['name']}"


def push_permission():
    # NEXT asks about 4 s after sign-in. iOS shows the prompt itself (outside the app), so ask XCUITest for system alerts.
    native()
    end, buttons = time.time() + 45, None
    while time.time() < end and not buttons:
        try:
            buttons = d.execute_script("mobile: alert", {"action": "getButtons"})
        except Exception:  # noqa: BLE001 - no alert yet
            time.sleep(1.5)
    if not buttons:
        state = "unknown"
        try:
            web()
            state = d.execute_async_script(
                "const done = arguments[arguments.length - 1];"
                "const p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;"
                "if (!p) return done('no push plugin in the app');"
                "p.checkPermissions().then(r => done(JSON.stringify(r) + ' asked-before=' + localStorage.getItem('next_push_asked'))).catch(e => done('error ' + e));")
        except Exception as exc:  # noqa: BLE001
            state = f"couldn't read ({exc})"
        raise RuntimeError(f"no notification prompt appeared; app's permission state: {state}")
    shot("03a-push-prompt")
    d.execute_script("mobile: alert", {"action": "accept", "buttonLabel": "Allow"})
    time.sleep(2)
    return f"iOS asked about notifications (buttons: {', '.join(buttons)}) — tapped Allow"


def artist_page():
    web()
    click(by_text("Rue Delgado"))
    page_has("Founding Edition spots left", 40)
    return "artist page open"


def share_sheet():
    web()
    click(wait(lambda: d.find_element(By.CSS_SELECTOR, "[data-testid=share-artist]")))
    native()
    wait(lambda: d.find_elements(AppiumBy.IOS_PREDICATE, "label IN {'Copy', 'AirDrop', 'Messages', 'Mail', 'Save to Files', 'Reminders', 'Notes'}"), 20, "the share sheet")
    shot("05a-share-sheet")
    closers = d.find_elements(AppiumBy.IOS_PREDICATE, "label IN {'Close', 'Cancel'} AND type == 'XCUIElementTypeButton'")
    if closers:
        closers[0].click()
    else:
        d.execute_script("mobile: swipe", {"direction": "down"})
    time.sleep(2)
    return "the iPhone share sheet opened"


def buy_and_reveal():
    web()
    bar = wait(lambda: d.find_element(By.CSS_SELECTOR, "[data-testid=mobile-trade-bar]"))
    click(next(b for b in bar.find_elements(By.TAG_NAME, "button") if b.text.strip().startswith("Buy")))
    amount = wait(lambda: d.find_element(By.ID, "trade-panel-next-credits"), 20, "the amount box")
    amount.clear(); amount.send_keys("500")
    click(by_text("Review purchase", "button"))
    click(by_text("Confirm purchase", "button"))
    wait(lambda: d.find_elements(By.CSS_SELECTOR, "[data-testid=founding-reveal]"), 30, "the reveal")
    skip = d.find_elements(By.XPATH, "//button[normalize-space()='Skip']")
    if skip:
        click(skip[0])
    wait(lambda: d.find_elements(By.CSS_SELECTOR, "[data-testid=founding-card]"), 30, "the Founding card")
    time.sleep(2.5)
    n = psql(f"SELECT COUNT(*) FROM next_transactions WHERE user_id = {INFO['signIn']['id']} AND artist_id = {INFO['revealArtist']['id']}")
    return f"bought Rue Delgado, Founding card revealed; trades recorded: {n}"


def profile():
    web()
    keep = d.find_elements(By.XPATH, "//button[normalize-space()='Keep going']")
    if keep:
        click(keep[0])
    # The artist page hides the tab bar (its Buy bar sits there), so go back to Discover first, as a person would.
    if not d.find_elements(By.CSS_SELECTOR, "nav a[href='/next/you']"):
        click(wait(lambda: next((a for a in d.find_elements(By.XPATH, "//a[normalize-space()='Back to Discover']")), None), 20, "Back to Discover"))
    click(wait(lambda: d.find_element(By.CSS_SELECTOR, "nav a[href='/next/you']")))
    page_has("", 5)
    you = d.execute_script("return location.pathname")
    if you != "/next/you":
        raise RuntimeError(f"expected the You page, got {you}")
    links = d.find_elements(By.CSS_SELECTOR, f"a[href='/next/profile/{INFO['signIn']['id']}']")
    if links:
        click(links[0])
        page_has("Edit profile", 40)
    return "the You tab and own profile open"


def push_token():
    n = psql("SELECT COUNT(*) FROM push_tokens")
    if n is None:
        return "not checked"
    if int(n) == 0:
        raise RuntimeError("no push token reached the server (expected for an unsigned simulator build: Apple issues tokens only to signed apps)")
    return f"{n} push token(s) registered with the server"


def offline():
    # No connection to NEXT: stop the demo's HTTPS front, then open the app again, as after a reboot with no signal.
    native()
    d.terminate_app(BUNDLE)
    run(["pkill", "-f", "https-proxy.mjs"])
    d.activate_app(BUNDLE)
    time.sleep(8)

    def offline_shown():
        native()
        if d.find_elements(AppiumBy.IOS_PREDICATE, "label CONTAINS[c] 'offline'"):
            return True
        for ctx in [c for c in d.contexts if c.startswith("WEBVIEW")]:
            try:
                d.switch_to.context(ctx)
                if "offline" in (d.execute_script("return document.body ? document.body.innerText : ''") or "").lower():
                    return True
            except Exception:  # noqa: BLE001
                pass
        return False
    try:
        wait(offline_shown, 90, "the offline screen")
    except RuntimeError:
        logs = run(["xcrun", "simctl", "spawn", UDID, "log", "show", "--last", "3m", "--style", "compact",
                    "--predicate", 'process == "App"'], 120).stdout
        cap = [l for l in logs.splitlines() if "⚡️" in l or "WebView" in l][-15:]
        raise RuntimeError("offline screen not shown; app log: " + " / ".join(x.strip()[-160:] for x in cap))
    return "the offline screen with Try again"


steps = [
    ("discover", discover, True), ("sign-in", sign_in, True), ("push-permission", push_permission, False),
    ("artist-page", artist_page, True), ("share-sheet", share_sheet, False), ("buy-and-reveal", buy_and_reveal, True),
    ("profile", profile, True), ("push-token", push_token, False), ("offline-screen", offline, True),
]
for i, (name, fn, req) in enumerate(steps, 1):
    step(i, name, fn, req)
try:
    d.quit()
except Exception:  # noqa: BLE001
    pass
json.dump(results, open(os.path.join(OUT, "results.json"), "w"), indent=2)
failed = [r for r in results if not r["ok"] and r.get("required", True)]
print(f"\n{sum(r['ok'] for r in results)}/{len(results)} steps passed; {len(failed)} required step(s) failed")
sys.exit(1 if failed else 0)
