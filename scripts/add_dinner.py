"""Save one dinner sent from the form, with its print. GitHub Actions runs this.

The form posts to a small Google Apps Script (relay/Code.gs). The relay checks
the post and passes it to GitHub as a repository_dispatch event; the workflow
in .github/workflows/site.yml then runs this script, which:

  1. checks the dinner again (pipeline/dinner.py),
  2. makes the block print from the menu (pipeline/make_print.py), at most
     DAILY_PRINTS a day, counted in data/prints-made.json,
  3. commits data/dinners.json and the print to main, retrying if another
     dinner was saved at the same moment.

A date that already has a dinner can only be changed, or removed, when the relay
marks the post as trusted, which it does for Michelle's link (the key after # in
/add/#key). A removal takes the dinner, its print and its drawing off main.

Test locally against a scratch clone:
  GITHUB_EVENT_PATH=event.json python3 scripts/add_dinner.py
"""
import datetime as dt
import json
import os
import random
import re
import subprocess
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
from dinner import Refused, clean_dinner, human  # noqa: E402

BRANCH = os.environ.get("SD_BRANCH", "main")
DAILY = int(os.environ.get("DAILY_PRINTS", "6"))
DATA = ROOT / "data" / "dinners.json"
COUNT = ROOT / "data" / "prints-made.json"


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def say(msg, level="notice"):
    print(f"::{level}::{msg}", flush=True)


def output(**kw):
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a") as f:
            for k, v in kw.items():
                f.write(f"{k}={v}\n")


def today():
    return dt.datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()


def prints_today():
    try:
        c = json.loads(COUNT.read_text())
    except (OSError, ValueError):
        return 0
    return c.get("count", 0) if c.get("date") == today() else 0


def make(entry):
    """Draw the print. Returns (metadata, print webp, raw webp)."""
    import make_print
    import printstep
    choice = make_print.pick(entry["menu"], entry.get("note"))
    raw = make_print.draw(choice["subject"]).convert("RGB")
    seed = random.randrange(1, 10007)
    img = make_print.render_print(raw, printstep.SLATE, choice["second_ink"], seed)
    meta = {"dish": choice["dish"], "subject": choice["subject"], "ink": None,
            "seed": seed, "w": img.width, "h": img.height}
    return meta, make_print.webp_bytes(img), make_print.webp_bytes(raw, quality=92)


def commit_and_push(message, attempt):
    """Commit what's staged and push. False means another change landed first: start again."""
    git("-c", "user.name=Sunday Dinner form",
        "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
        "commit", "--quiet", "-m", message, "-m", "Sent from the form.")
    try:
        git("push", "--quiet", "origin", f"HEAD:{BRANCH}")
        return True
    except subprocess.CalledProcessError:
        if attempt < 3:
            return False
        raise


def remove(date):
    """Take one dinner off the page, with its print and drawing. Michelle's link only."""
    for attempt in range(4):
        git("fetch", "--quiet", "origin", BRANCH)
        git("reset", "--quiet", "--hard", f"origin/{BRANCH}")
        data = json.loads(DATA.read_text())
        if not any(d["date"] == date for d in data["dinners"]):
            say(f"{human(date)} isn't on the page, so there was nothing to remove.")
            output(changed="false")
            return
        data["dinners"] = [d for d in data["dinners"] if d["date"] != date]
        DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        for f in (ROOT / "public" / "prints" / f"{date}.webp", ROOT / "pipeline" / "raw" / f"{date}.webp"):
            f.unlink(missing_ok=True)
        git("add", "-A", "data", "public/prints", "pipeline/raw")
        if commit_and_push(f"Remove the dinner on {human(date)}", attempt):
            say(f"Removed {human(date)}.")
            output(changed="true")
            return


def main():
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    p = event.get("client_payload") or {}
    trusted = p.get("trusted") is True
    if p.get("remove") is True:
        date = str(p.get("date") or "")
        if not trusted or not re.fullmatch(r"20\d\d-\d\d-\d\d", date):
            say("Not removed: only Michelle's link can remove a dinner.", "error")
            sys.exit(1)
        return remove(date)
    try:
        entry = clean_dinner(p.get("dinner") or {})
    except Refused as e:
        say(f"Not saved: {e}", "error")
        sys.exit(1)
    date = entry["date"]

    made, tried = None, False
    for attempt in range(4):
        git("fetch", "--quiet", "origin", BRANCH)
        git("reset", "--quiet", "--hard", f"origin/{BRANCH}")
        data = json.loads(DATA.read_text())
        old = next((e for e in data["dinners"] if e["date"] == date), None)
        if old and not trusted:
            say(f"{human(date)} already has a dinner on the page, so this post was left out.")
            output(changed="false")
            return

        has_menu = not entry.get("skipped") and bool(entry.get("menu"))
        wants = has_menu and (p.get("new_print") is True if old else True)
        if wants and not tried:
            tried = True
            if prints_today() >= DAILY:
                say(f"Today's {DAILY} prints are used up, so {human(date)} is saved without a new one.", "warning")
            else:
                try:
                    made = make(entry)
                except Exception as e:  # noqa: BLE001 - the dinner still gets saved
                    say(f"The print didn't work ({e.__class__.__name__}: {str(e)[:200]}). Saving the dinner without it.",
                        "warning")

        e = dict(entry)
        if wants and made:
            meta, print_bytes, raw_bytes = made
            e["print"] = {"file": f"prints/{date}.webp", **meta}
            (ROOT / "public" / "prints" / f"{date}.webp").write_bytes(print_bytes)
            (ROOT / "pipeline" / "raw" / f"{date}.webp").write_bytes(raw_bytes)
            COUNT.write_text(json.dumps({"date": today(), "count": prints_today() + 1}) + "\n")
        elif has_menu and old and old.get("print"):
            e["print"] = old["print"]          # an edit keeps the print it had

        data["dinners"] = sorted([d for d in data["dinners"] if d["date"] != date] + [e],
                                 key=lambda d: d["date"])
        DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")

        what = "No dinner" if e.get("skipped") else ("Update dinner" if old else "Dinner")
        git("add", "-A", "data", "public/prints", "pipeline/raw")
        if not commit_and_push(f"{what} on {human(date)}", attempt):
            continue                           # another dinner landed first: start again from it
        say(f"Saved {human(date)}{' with a new print' if wants and made else ''}.")
        output(changed="true")
        return


if __name__ == "__main__":
    main()
