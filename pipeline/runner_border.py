"""Lift the runner's printed border off a photo and make it repeat down the page.

Source: docs/research/runner/runner-middle.jpg (the bottom border is the flattest run).
1. Trace the slate band's top edge column by column and straighten the strip on it.
2. Cut a run of the zigzag whose end lines up with its start, and crossfade one
   stroke at the seam so it tiles vertically without a visible join.
3. Separate the two inks from the cotton: alpha is how much darker than the local
   cotton a pixel is, colour is blue or slate depending on the pixel's blueness.
   The photo's white balance is corrected to the page's cotton (#F1F3F6).
4. Rotate so the border runs down the page: left edge has the zigzag outside,
   right edge is the same block turned 180 degrees, the way it is printed.

Writes public/runner/edge-left.webp and edge-right.webp. One-off; needs scipy.
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import (binary_closing, gaussian_filter, gaussian_filter1d,
                           map_coordinates, median_filter, percentile_filter)

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs/research/runner/runner-middle.jpg"
OUT = ROOT / "public/runner"
PAGE_COTTON = np.array([241, 243, 246], float)

im = np.asarray(Image.open(SRC).convert("RGB"), float)

# 1. slate band top edge, per column, in the bottom border
y0, y1 = 1120, 1270
c = im[y0:y1]
L = c.mean(2)
dark = binary_closing((L < 125) & (c.max(2) - c.min(2) < 50), structure=np.ones((5, 1)))
tops = np.full(im.shape[1], np.nan)
for x in range(im.shape[1]):
    d = np.diff(np.r_[False, dark[:, x], False].astype(int))
    st, en = np.where(d == 1)[0], np.where(d == -1)[0]
    if len(st):
        tops[x] = st[np.argmax(en - st)] + y0
ref = gaussian_filter1d(median_filter(tops, 61), 25)
ys = np.arange(-10, 198)                      # 10px of field, slate, rule, zigzag, hem
X = np.broadcast_to(np.arange(im.shape[1])[None, :], (len(ys), im.shape[1]))
Y = ref[None, :] + ys[:, None]
strip = np.dstack([map_coordinates(im[..., k], [Y, X], order=1) for k in range(3)])

# 2. a run of whole strokes that tiles
seg = strip[:, 450:1900]
key = np.dstack([(seg[..., 2] - seg[..., 0]) > 45, seg.mean(2) < 110]).astype(float)
W = 38                                         # one stroke
def match(T):
    return -np.abs(key[:, T:T + W] - key[:, :W]).mean()
T = max(range(1250, seg.shape[1] - W), key=match)
ramp = np.linspace(0, 1, W)[None, :, None]
tile = seg[:, :T].copy()
tile[:, :W] = seg[:, T:T + W] * (1 - ramp) + seg[:, :W] * ramp

# 3. ink off the cotton
Lt = tile.mean(2)
small = Lt[::4, ::4]
cotton = np.kron(percentile_filter(small, 95, size=(20, 20), mode="wrap"), np.ones((4, 4)))[:Lt.shape[0], :Lt.shape[1]]
cotton = gaussian_filter(cotton, 6, mode="wrap")
cotton_rgb = np.median(tile[Lt > np.percentile(Lt, 85)], axis=0)
b = (tile[..., 2] - tile[..., 0]) - (cotton_rgb[2] - cotton_rgb[0])
blueness = gaussian_filter(np.clip(b / (cotton - Lt + 8) / 0.45, 0, 1), 1.2, mode="wrap")
blue_px = tile[blueness > 0.9]
slate_px = tile[(blueness < 0.1) & (Lt < 100)]
wb = PAGE_COTTON / cotton_rgb
blue_ink = np.median(blue_px, axis=0)
slate_ink = np.median(slate_px, axis=0)
Lk = blueness * blue_ink.mean() + (1 - blueness) * slate_ink.mean()
alpha = np.clip((cotton - Lt) / (cotton - Lk), 0, 1)
alpha = np.clip((alpha - 0.15) / 0.85, 0, 1)    # drop the cotton's own shading
rgb = blueness[..., None] * (blue_ink * wb) + (1 - blueness[..., None]) * (slate_ink * wb)
rgba = np.dstack([np.clip(rgb, 0, 255), alpha * 255]).round().astype(np.uint8)

# 4. run it down the page
OUT.mkdir(parents=True, exist_ok=True)
left = Image.fromarray(rgba, "RGBA").transpose(Image.Transpose.ROTATE_270)
left.save(OUT / "edge-left.webp", "WEBP", quality=86, method=6)
left.transpose(Image.Transpose.ROTATE_180).save(OUT / "edge-right.webp", "WEBP", quality=86, method=6)
print(f"tile {T}px long ({T / W:.1f} strokes), {left.size[0]}px wide; "
      f"blue ink #{''.join(f'{int(v):02X}' for v in np.clip(blue_ink * wb, 0, 255))}, "
      f"slate #{''.join(f'{int(v):02X}' for v in np.clip(slate_ink * wb, 0, 255))}")
