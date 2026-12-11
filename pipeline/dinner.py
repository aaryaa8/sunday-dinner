"""What counts as a dinner: the checks every saved entry passes.

Used by scripts/add_dinner.py, which GitHub Actions runs for each form post.
relay/Code.gs repeats the same limits so a mistake shows up on the form at once.
"""
import datetime as dt
import re

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]


class Refused(Exception):
    """A dinner that can't be saved, with a message a person can act on."""


def human(date):
    y, m, d = map(int, date.split("-"))
    return f"{d} {MONTHS[m - 1]} {y}"


def clean_dinner(body):
    """Validate what the form sent and return a dinner entry (without its print)."""
    date = str(body.get("date", ""))
    if not re.fullmatch(r"20\d\d-\d\d-\d\d", date):
        raise Refused("Pick a date.")
    try:
        dt.date.fromisoformat(date)
    except ValueError:
        raise Refused("That date doesn't exist.")
    entry = {"date": date}
    if body.get("skipped"):
        entry["skipped"] = True
    else:
        raw = body.get("menu") or []
        if isinstance(raw, str):
            raw = raw.splitlines()
        menu = [str(m).strip()[:80] for m in raw if str(m).strip()]
        if len(menu) > 12:
            raise Refused("Twelve dishes at most.")
        entry["menu"] = menu
        for k in ("people", "bottles"):
            v = body.get(k)
            if v not in (None, ""):
                try:
                    v = int(v)
                except (TypeError, ValueError):
                    raise Refused(f"The number of {k} should be a number.")
                if not 0 < v <= 200:
                    raise Refused("That number doesn't look right.")
                entry[k] = v
    note = str(body.get("note") or "").strip()[:160]
    if note:
        entry["note"] = note
    if not entry.get("skipped") and not entry.get("menu") and not note:
        raise Refused("Add at least one dish or a note.")
    return entry
