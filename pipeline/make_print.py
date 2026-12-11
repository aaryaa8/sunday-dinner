"""Make the print for one dinner from its menu.

1. A small text model picks the one dish worth drawing, describes it as a
   concrete visual subject, and says whether it has a clear flat colour.
2. The image model draws that subject in the carving style of the fish on
   Michelle's table runner (three crops of it are the references).
3. printstep turns the drawing into ink on a transparent ground.

Writes public/prints/<date>.webp, keeps the raw drawing in pipeline/raw/, and
records the print in data/dinners.json.

Usage: python3 pipeline/make_print.py 2026-11-01 [--seed N] [--dish "..."]
Needs OPENAI_API_KEY (in this repo's cloud sessions a proxy supplies it).
"""
import argparse
import base64
import fcntl
import io
import json
import os
import sys
from pathlib import Path

import requests
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
import printstep  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "dinners.json"
REFS = [ROOT / "pipeline" / "refs" / f for f in ("fish1.png", "fish2.png", "fish4.png")]
API = "https://api.openai.com/v1"
KEY = os.environ.get("OPENAI_API_KEY", "proxy-injected")
TEXT_MODEL = os.environ.get("SD_TEXT_MODEL", "gpt-5.4-mini")
IMAGE_MODEL = os.environ.get("SD_IMAGE_MODEL", "gpt-image-2.6-flare")

STYLE = (
    "Images labelled as references show a hand block-printed cotton table runner. "
    "Copy only the carving style of its black fish: chunky, wobbly carved outlines, simple dotted "
    "and striped fills, flat blue-black ink with slightly uneven coverage, on plain white cotton. "
    "Do not include fish, the blue zigzag border, plates, bowls or food from the reference photos. "
    "No text. One subject, centred loosely, generous empty white around it, flat and not shaded, "
    "not photographic."
)

PICK = """You choose what to draw for one dinner in a hand-carved block print.
The menu is below, one dish per line. Pick the single dish that would make the most
recognisable, characterful print (usually the main dish, or the one with a story).
Describe it as a concrete visual subject for an illustrator: what objects, how many,
their shapes, how they sit. Describe the dish only, nothing about style. Avoid plates
unless the dish needs a vessel (a tray, a pot); never people or hands.

Answer JSON only: {"dish": "<the menu line you picked, exactly>",
"subject": "<one sentence, 15-40 words>"}"""


def post(path, **kw):
    r = requests.post(f"{API}/{path}", headers={"Authorization": f"Bearer {KEY}"}, timeout=300, **kw)
    if r.status_code != 200:
        raise RuntimeError(f"{path}: {r.status_code} {r.text[:400]}")
    return r.json()


def pick(menu, note=None):
    text = "Menu:\n" + "\n".join(menu) + (f"\nNote from the host: {note}" if note else "")
    d = post("chat/completions", json={
        "model": TEXT_MODEL,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": PICK}, {"role": "user", "content": text}],
    })
    out = json.loads(d["choices"][0]["message"]["content"])
    out["second_ink"] = None     # every print is slate only, like the runner's fish (decided 10 Dec)
    return out


def draw(subject):
    files = [("image[]", (p.name, p.read_bytes(), "image/png")) for p in REFS]
    d = post("images/edits", files=files, data={
        "model": IMAGE_MODEL, "size": "1024x1024", "quality": "medium",
        "prompt": f"{STYLE} Subject: {subject}.",
    })
    return Image.open(io.BytesIO(base64.b64decode(d["data"][0]["b64_json"])))


def render_print(img, ink, second, seed, width=720):
    """The finished print as an RGBA image: ink trimmed to its own proportions,
    so a wide dish takes less height on the page; a tall one is padded to square."""
    out = printstep.make(img, ink, second, seed)
    box = out.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox()
    if box:
        out = out.crop(box)
    m = int(max(out.size) * 0.03)
    w, h = out.width + 2 * m, out.height + 2 * m
    w = max(w, h)
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    canvas.alpha_composite(out, ((w - out.width) // 2, (h - out.height) // 2))
    return canvas.resize((width, round(h * width / w)), Image.LANCZOS)


def webp_bytes(img, **kw):
    buf = io.BytesIO()
    img.save(buf, "WEBP", **({"quality": 88, "method": 6} | kw))
    return buf.getvalue()


def save_print(img, date, ink, second, seed, width=720):
    canvas = render_print(img, ink, second, seed, width)
    path = ROOT / "public" / "prints" / f"{date}.webp"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(webp_bytes(canvas))
    return path, canvas.size


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("date")
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--dish", help="skip the text model and draw this subject")
    ap.add_argument("--ink", help="second ink (or none); overrides the text model")
    ap.add_argument("--reprint", action="store_true", help="reuse pipeline/raw/<date>.webp")
    a = ap.parse_args()

    data = json.loads(DATA.read_text())
    entry = next((e for e in data["dinners"] if e["date"] == a.date), None)
    if not entry or not entry.get("menu"):
        sys.exit(f"{a.date}: no dinner with a menu")
    seed = a.seed if a.seed is not None else int(a.date.replace("-", "")) % 10007

    raw_path = ROOT / "pipeline" / "raw" / f"{a.date}.webp"
    prev = entry.get("print") or {}
    if a.reprint:
        img = Image.open(raw_path)
        choice = {"dish": prev.get("dish"), "subject": prev.get("subject"), "second_ink": prev.get("ink")}
    else:
        choice = ({"dish": None, "subject": a.dish, "second_ink": None} if a.dish
                  else pick(entry["menu"], entry.get("note")))
        img = draw(choice["subject"])
        raw_path.parent.mkdir(parents=True, exist_ok=True)
        raw_path.write_bytes(webp_bytes(img.convert("RGB"), quality=92))
    if a.ink:
        choice["second_ink"] = None if a.ink == "none" else a.ink

    path, size = save_print(img, a.date, printstep.SLATE, choice["second_ink"], seed)
    rec = {"file": f"prints/{path.name}", "w": size[0], "h": size[1], "dish": choice["dish"], "subject": choice["subject"],
           "ink": choice["second_ink"], "seed": seed}
    # several prints can run at once: lock, re-read, write only this entry
    with open(DATA.with_suffix(".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = json.loads(DATA.read_text())
        next(e for e in data["dinners"] if e["date"] == a.date)["print"] = rec
        DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({"date": a.date, **rec}))


if __name__ == "__main__":
    main()
