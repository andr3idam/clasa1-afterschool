#!/usr/bin/env python3
"""Rasterise the Albinuțe mark to the four sizes the app ships.

The mark is the same line-art bee as public/bee.svg: paper background, ink strokes, no honey, no fill.
Run after changing the geometry:  python3 scripts/make-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

PAPER = (247, 245, 239)
INK = (27, 26, 23)
SUPERSAMPLE = 4
OUT = Path(__file__).resolve().parent.parent / "public"

# geometry in the 40x40 viewBox of bee.svg — head + striped body, stripes clipped to the outline
BODY = (20, 18, 7.5, 8.5)  # cx, cy, rx, ry
HEAD = (20, 8, 3.2)
RULE_Y = (15, 19.5)
ANTENNA = [((18.4, 5.2), (16.6, 3.4)), ((21.6, 5.2), (23.4, 3.4))]
INSET = 0.3


def draw(size: int) -> Image.Image:
    scale = SUPERSAMPLE * size / 40
    canvas = size * SUPERSAMPLE
    img = Image.new("RGBA", (canvas, canvas), PAPER + (255,))
    d = ImageDraw.Draw(img)
    stroke = max(1, round(1.6 * scale))
    cx, cy, rx, ry = (v * scale for v in BODY)
    d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), outline=INK + (255,), width=stroke)
    hx, hy, hr = (v * scale for v in HEAD)
    d.ellipse((hx - hr, hy - hr, hx + hr, hy + hr), outline=INK + (255,), width=stroke)
    # stripes: chords of the body ellipse, computed in viewBox units so they stop at the outline
    cx0, cy0, rx0, ry0 = BODY
    for y in RULE_Y:
        half = max(0.0, rx0 * (1 - ((cy0 - y) / ry0) ** 2) ** 0.5 - INSET)
        d.line((((cx0 - half) * scale), y * scale, ((cx0 + half) * scale), y * scale),
               fill=INK + (255,), width=stroke)
    for (x1, y1), (x2, y2) in ANTENNA:
        d.line((x1 * scale, y1 * scale, x2 * scale, y2 * scale), fill=INK + (255,), width=stroke)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    for name, size in [
        ("icon-192.png", 192),
        ("icon-512.png", 512),
        ("apple-touch-icon.png", 180),
        ("favicon.png", 32),
    ]:
        draw(size).save(OUT / name, "PNG", optimize=True)
        print(f"wrote {name} ({size}x{size})")


if __name__ == "__main__":
    main()