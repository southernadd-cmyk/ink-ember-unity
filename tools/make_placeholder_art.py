"""Placeholder art for Ink & Ember, in the final shapes and sizes, until commissioned art replaces it.

Writes PNGs to Assets/StreamingAssets/art/. The game loads that folder at run time, so replacing any file
there changes the game without a Unity build (docs/ROADMAP-V1.md). Run: python tools/make_placeholder_art.py

Readability rules (docs/IMPROVEMENT-PLAN.md section 5): yours are solid pine-soot ink discs; the rival's are
cinnabar discs with a paper ring, so they differ by shape as well as colour; stones are square seal stamps;
chip marks are drawn in paper colour on top of any counter.
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'Assets', 'StreamingAssets', 'art')
S = 256                      # every sprite is square, one cell wide
INK = (36, 33, 27)
CINNABAR = (163, 60, 49)
PAPER = (244, 238, 223)
STEAM = (150, 146, 134)


def rough_polygon(cx, cy, radius, wobble, seed, points=180, square=False):
    rnd = random.Random(seed)
    phase = [rnd.uniform(0, math.tau) for _ in range(4)]
    out = []
    for k in range(points):
        a = math.tau * k / points
        r = radius
        if square:   # a rounded square (superellipse) for seal stones
            n = 6
            r = radius / (abs(math.cos(a)) ** n + abs(math.sin(a)) ** n) ** (1 / n)
        r *= 1 + wobble * (0.5 * math.sin(3 * a + phase[0]) + 0.3 * math.sin(7 * a + phase[1]) + 0.2 * math.sin(13 * a + phase[2]))
        r += rnd.uniform(-1.2, 1.2)
        out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out


def ink_body(colour, seed, square=False, ring=False, alpha=255):
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.polygon(rough_polygon(S / 2, S / 2, S * 0.43, 0.035, seed, square=square), fill=colour + (alpha,))
    # dry-brush streaks: lighter and darker passes across the body
    rnd = random.Random(seed + 1)
    streaks = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(streaks)
    for _ in range(26):
        y = rnd.uniform(S * 0.12, S * 0.88)
        shade = rnd.choice([18, -14])
        c = tuple(max(0, min(255, v + shade)) for v in colour) + (70,)
        sd.line([(S * 0.05, y + rnd.uniform(-8, 8)), (S * 0.95, y + rnd.uniform(-8, 8))], fill=c, width=rnd.randint(2, 5))
    streaks = streaks.filter(ImageFilter.GaussianBlur(1.4))
    mask = img.split()[3]
    img = Image.alpha_composite(img, Image.composite(streaks, Image.new('RGBA', (S, S), (0, 0, 0, 0)), mask))
    if square:   # a carved border, like a seal stamp
        d = ImageDraw.Draw(img)
        d.polygon(rough_polygon(S / 2, S / 2, S * 0.33, 0.02, seed + 2, square=True), outline=PAPER + (150,), width=6)
    if ring:     # the rival's mark: a paper ring inside the disc
        d = ImageDraw.Draw(img)
        r = S * (0.2 if not square else 0.16)
        d.ellipse([S / 2 - r, S / 2 - r, S / 2 + r, S / 2 + r], outline=PAPER + (220,), width=9)
    # a soft bleed at the edge, as ink on paper
    blurred = img.filter(ImageFilter.GaussianBlur(1.1))
    return blurred


def slot():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pts = rough_polygon(S / 2, S / 2, S * 0.42, 0.03, 7)
    d.line(pts + [pts[0]], fill=(85, 80, 68, 120), width=5)
    return img.filter(ImageFilter.GaussianBlur(0.8))


def steaming():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pts = rough_polygon(S / 2, S / 2, S * 0.42, 0.04, 11)
    d.polygon(pts, fill=STEAM + (140,))
    for k in range(0, len(pts), 12):   # a dashed rim: not anyone's yet
        d.line(pts[k:k + 6], fill=STEAM + (255,), width=8)
    return img.filter(ImageFilter.GaussianBlur(1.2))


def glyph(name):
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = PAPER + (235,)
    w = 12
    m = S / 2
    if name == 'chilli':   # a curved pod with a stalk
        d.arc([m - 60, m - 70, m + 60, m + 70], 200, 340, fill=c, width=30)
        d.line([(m + 40, m - 55), (m + 55, m - 80)], fill=c, width=w)
    elif name == 'spark':  # a four-point star
        d.polygon([(m, m - 75), (m + 16, m - 16), (m + 75, m), (m + 16, m + 16), (m, m + 75), (m - 16, m + 16), (m - 75, m), (m - 16, m - 16)], fill=c)
    elif name == 'gong':   # a ring and its boss
        d.ellipse([m - 62, m - 62, m + 62, m + 62], outline=c, width=w)
        d.ellipse([m - 18, m - 18, m + 18, m + 18], fill=c)
    elif name == 'steamer':  # three rising wisps
        for x in (-38, 0, 38):
            pts = [(m + x + 10 * math.sin(t / 8), m + 60 - t) for t in range(0, 120, 4)]
            d.line(pts, fill=c, width=w)
    elif name == 'ember':  # a flame
        d.polygon([(m, m - 78), (m + 40, m - 10), (m + 30, m + 50), (m, m + 68), (m - 30, m + 50), (m - 40, m - 10)], fill=c)
        d.polygon([(m, m - 20), (m + 18, m + 20), (m, m + 45), (m - 18, m + 20)], fill=(0, 0, 0, 0))
    elif name == 'sesame':  # three seeds
        for x, y in ((-34, 18), (34, 18), (0, -34)):
            d.ellipse([m + x - 14, m + y - 22, m + x + 14, m + y + 22], fill=c)
    elif name == 'brush':  # one diagonal stroke, heavy to light
        for t in range(0, 140, 2):
            r = 18 * (1 - t / 160)
            x, y = m - 60 + t * 0.86, m + 60 - t * 0.86
            d.ellipse([x - r, y - r, x + r, y + r], fill=c)
    return img.filter(ImageFilter.GaussianBlur(0.9))


def splash():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = random.Random(5)
    for _ in range(40):   # droplets thrown outward on landing
        a = rnd.uniform(0, math.tau)
        r = rnd.uniform(S * 0.3, S * 0.48)
        s = rnd.uniform(3, 11)
        x, y = S / 2 + r * math.cos(a), S / 2 + r * math.sin(a)
        d.ellipse([x - s, y - s, x + s, y + s], fill=INK + (200,))
    return img.filter(ImageFilter.GaussianBlur(0.8))


def puff():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rnd = random.Random(9)
    for _ in range(9):
        x, y, r = rnd.uniform(70, 186), rnd.uniform(70, 186), rnd.uniform(30, 55)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 90))
    return img.filter(ImageFilter.GaussianBlur(14))


def seal_mark():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.polygon(rough_polygon(m := S / 2, m, S * 0.4, 0.03, 21, square=True), fill=CINNABAR + (230,))
    d.line([(m - 50, m), (m + 50, m)], fill=PAPER + (230,), width=12)   # a carved cross: "closed"
    d.line([(m, m - 50), (m, m + 50)], fill=PAPER + (230,), width=12)
    return img.filter(ImageFilter.GaussianBlur(0.8))


def main():
    os.makedirs(OUT, exist_ok=True)
    art = {
        'slot': slot(),
        'yours': ink_body(INK, 1),
        'rival': ink_body(CINNABAR, 2, ring=True),
        'your-stone': ink_body(INK, 3, square=True),
        'rival-stone': ink_body(CINNABAR, 4, square=True, ring=True),
        'steaming': steaming(),
        'splash': splash(),
        'puff': puff(),
        'seal': seal_mark(),
    }
    for chip in ('chilli', 'spark', 'gong', 'steamer', 'ember', 'sesame', 'brush'):
        art['chip-' + chip] = glyph(chip)
    for name, img in art.items():
        img.save(os.path.join(OUT, name + '.png'), optimize=True)
    print('wrote', len(art), 'sprites to', os.path.normpath(OUT))


if __name__ == '__main__':
    main()
