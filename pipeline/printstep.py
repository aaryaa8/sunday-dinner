"""Turn a generated drawing into something closer to a real block print.

Steps: threshold the drawing to one ink, break the edges and knock out specks
where a hand-inked block would miss, vary the ink density, and optionally lay a
flat second ink under it, offset a little, the way a two-block print registers
imperfectly. The result is ink on a transparent ground: the page supplies the
cotton.

Same seed in, same print out, so a print can be remade exactly.
"""
import numpy as np
from PIL import Image, ImageFilter

S = 1000
COBALT = "#364D8E"
SLATE = "#242D40"   # the runner's fish and frame ink, from the photo
INKS = {
    "marigold": "#D9822A",
    "mustard": "#DD9E18",
    "tomato": "#A43A1E",
    "herb": "#56622A",
    "teal": "#2F6F73",
}


def hex2rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], float) / 255


def make(src, ink=COBALT, second=None, seed=7):
    """src: path or PIL image. Returns an RGBA PIL image, S x S."""
    rng = np.random.default_rng(seed)

    def noise(scale):
        n = rng.random((S // scale + 2, S // scale + 2))
        im = Image.fromarray((n * 255).astype(np.uint8)).resize((S, S), Image.BICUBIC)
        return np.asarray(im, float) / 255

    im = src if isinstance(src, Image.Image) else Image.open(src)
    im = im.convert("RGBA")
    flat = Image.new("RGBA", im.size, (255, 255, 255, 255))
    flat.alpha_composite(im)
    g = flat.convert("L").resize((S, S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.1))
    a = np.asarray(g, float) / 255

    # ink where the drawing is dark; wobble the threshold so edges break unevenly
    thr = 0.52 + (noise(40) - 0.5) * 0.18
    mask = (a < thr).astype(float)
    # ink starvation: big soft patches where coverage thins, plus fine specks
    starve = (noise(120) > 0.78) & (noise(6) > 0.55)
    specks = noise(3) > 0.93
    mask[starve | specks] = 0
    mask = np.asarray(Image.fromarray((mask * 255).astype(np.uint8))
                      .filter(ImageFilter.GaussianBlur(0.8)), float) / 255
    k = mask * (0.86 + noise(25) * 0.14)

    s2 = np.zeros_like(k)
    c2 = np.ones(3)
    if second:
        c2 = hex2rgb(INKS.get(second, second))
        sil = Image.fromarray(((np.asarray(g, float) < 200) * 255).astype(np.uint8))
        sil = sil.filter(ImageFilter.MaxFilter(21)).filter(ImageFilter.MinFilter(33)).filter(ImageFilter.GaussianBlur(4))
        s2 = (np.asarray(sil, float) / 255 > 0.5).astype(float)
        dx, dy = rng.integers(6, 13, 2) * rng.choice([-1, 1], 2)
        s2 = np.roll(np.roll(s2, dy, 0), dx, 1)
        s2 *= (noise(60) > 0.12) * (0.80 + noise(18) * 0.2)

    # overprint on white (multiply), then express it as colour + alpha over white
    c1 = hex2rgb(ink)
    col = (1 - s2)[..., None] + c2 * s2[..., None]
    col = col * (1 - k)[..., None] + col * c1 * k[..., None]
    alpha = 1 - (1 - s2) * (1 - k)
    safe = np.maximum(alpha, 1e-4)[..., None]
    rgb = np.clip((col - (1 - alpha)[..., None]) / safe, 0, 1)
    out = np.dstack([rgb, alpha])
    return Image.fromarray((out * 255).round().astype(np.uint8), "RGBA")


if __name__ == "__main__":
    import sys
    args = sys.argv[1:]
    if len(args) < 2:
        sys.exit("usage: printstep.py in.png out.png [ink_hex] [second|-] [seed]")
    second = args[3] if len(args) > 3 and args[3] != "-" else None
    make(args[0], args[2] if len(args) > 2 else COBALT, second,
         int(args[4]) if len(args) > 4 else 7).save(args[1])
    print("wrote", args[1])
