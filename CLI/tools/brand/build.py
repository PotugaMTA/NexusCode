#!/usr/bin/env python3
"""Build the NexusCode logo assets (SVG + PNG) from one geometry spec.

The same geometry lives in src/ui/brand.ts and is rasterised by the CLI into
ANSI half blocks, so the terminal art and the vector logo are the same mark.

    python tools/brand/build.py
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"

# --- Brand -------------------------------------------------------------------
STOPS = ["#22D3EE", "#3DE8B4", "#8CFF6B"]
TILE_BG = "#080D0A"
TEXT = "#E6F2EA"
MUTED = "#7E9689"
DIM = "#3D5147"

# --- Geometry (mirrors src/ui/brand.ts) --------------------------------------
TILE_INSET = 0.018
TILE_RADIUS = 0.235
RING_WIDTH = 0.021
STROKE = 0.118
LEFT = (0.315, 0.265, 0.735)
RIGHT = (0.685, 0.265, 0.735)
LINK = (0.315, 0.265, 0.685, 0.735)
SPARKS = [(0.762, 0.238, 0.046)]

FONT_SANS = r"C:\Windows\Fonts\bahnschrift.ttf"
FONT_SANS_FALLBACK = r"C:\Windows\Fonts\seguisb.ttf"
FONT_MONO = r"C:\Windows\Fonts\CascadiaMono.ttf"


def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def gradient_image(w: int, h: int, stops: list[str], diagonal: bool = True) -> Image.Image:
    """Linear gradient across the canvas, top-left -> bottom-right."""
    ys, xs = np.mgrid[0:h, 0:w]
    if diagonal:
        t = (xs / max(1, w - 1) * 0.42 + ys / max(1, h - 1) * 0.58) * 1.16 - 0.08
    else:
        t = xs / max(1, w - 1)
    t = np.clip(t, 0.0, 1.0)
    stops_rgb = np.array([hex_rgb(s) for s in stops], dtype=np.float32)
    pos = np.linspace(0, 1, len(stops_rgb))
    out = np.zeros((h, w, 3), dtype=np.float32)
    for i in range(len(stops_rgb) - 1):
        mask = (t >= pos[i]) & (t <= pos[i + 1] + 1e-6)
        local = np.clip((t - pos[i]) / (pos[i + 1] - pos[i]), 0, 1)
        for c in range(3):
            out[..., c] = np.where(
                mask,
                stops_rgb[i, c] + (stops_rgb[i + 1, c] - stops_rgb[i, c]) * local,
                out[..., c],
            )
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")


def radial_glow(
    size: int,
    color: tuple[int, int, int],
    strength: float,
    center: tuple[float, float] = (0.72, 0.78),
    height: int | None = None,
    radius: float = 0.75,
) -> Image.Image:
    h = height or size
    ys, xs = np.mgrid[0:h, 0:size]
    cx, cy = size * center[0], h * center[1]
    dist = np.hypot(xs - cx, ys - cy) / (max(size, h) * radius)
    alpha = np.clip(1 - dist, 0, 1) ** 1.6 * strength
    img = np.zeros((h, size, 4), dtype=np.uint8)
    img[..., 0], img[..., 1], img[..., 2] = color
    img[..., 3] = (alpha * 255).astype(np.uint8)
    return Image.fromarray(img, "RGBA")


def star_points(cx: float, cy: float, r: float) -> list[tuple[float, float]]:
    """Four-point spark: concave star with thin waist."""
    inner = r * 0.30
    pts: list[tuple[float, float]] = []
    for i in range(8):
        angle = math.pi / 4 * i - math.pi / 2
        radius = r if i % 2 == 0 else inner
        pts.append((cx + math.cos(angle) * radius, cy + math.sin(angle) * radius))
    return pts


def rounded_rect_mask(size: int, scale: float, inset: float, radius: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    pad = inset * size
    half = RING_WIDTH * size / 2 if inset == TILE_INSET else 0
    d.rounded_rectangle(
        [pad - half * 0, pad - half * 0, size - pad, size - pad],
        radius=radius * size,
        fill=255,
    )
    return mask


def ring_mask(size: int, inset: float, radius: float, width: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    pad = inset * size
    half = width / 2
    d.rounded_rectangle(
        [pad - half, pad - half, size - pad + half, size - pad + half],
        radius=radius * size + half,
        outline=255,
        width=int(round(width)),
    )
    return mask


def n_mask(size: int, stroke: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    w = int(round(stroke * size))
    r = w / 2
    lx, ly1, ly2 = LEFT[0] * size, LEFT[1] * size, LEFT[2] * size
    rx = RIGHT[0] * size
    x1, y1, x2, y2 = (v * size for v in LINK)
    d.line([(lx, ly1), (lx, ly2)], fill=255, width=w)
    d.line([(rx, ly1), (rx, ly2)], fill=255, width=w)
    d.line([(x1, y1), (x2, y2)], fill=255, width=w)
    for cx, cy in [(lx, ly1), (lx, ly2), (rx, ly1), (rx, ly2), (x1, y1), (x2, y2)]:
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    return mask


def spark_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    for cx, cy, r in SPARKS:
        d.polygon(star_points(cx * size, cy * size, r * size), fill=255)
    return mask


def compose_mark(size: int = 2048, with_tile: bool = True, glow: bool = True) -> Image.Image:
    """Render the mark at `size` px with 1x supersampling already applied."""
    grad = gradient_image(size, size, STOPS).convert("RGBA")
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    if with_tile:
        tile = rounded_rect_mask(size, 1.0, TILE_INSET, TILE_RADIUS)
        tile_layer = Image.new("RGBA", (size, size), TILE_BG + "FF")
        if glow:
            tile_layer.alpha_composite(radial_glow(size, hex_rgb(STOPS[2]), 0.38, center=(0.78, 0.86)))
        canvas.paste(tile_layer, (0, 0), tile)

    # N mark.
    n = n_mask(size, STROKE)
    canvas.paste(grad, (0, 0), n)

    # Sparks.
    canvas.paste(grad, (0, 0), spark_mask(size))

    if with_tile:
        ring = ring_mask(size, TILE_INSET, TILE_RADIUS, RING_WIDTH * size)
        canvas.paste(grad, (0, 0), ring)

    return canvas


def downsample(img: Image.Image, target: int) -> Image.Image:
    return img.resize((target, target), Image.LANCZOS)


def svg_mark(size: int = 512, with_tile: bool = True) -> str:
    s = size
    pad = TILE_INSET * s
    half = RING_WIDTH * s / 2
    w = STROKE * s
    lx, ly1, ly2 = LEFT[0] * s, LEFT[1] * s, LEFT[2] * s
    rx = RIGHT[0] * s
    x1, y1, x2, y2 = (v * s for v in LINK)
    sparks = "\n".join(
        '  <path d="{}" fill="url(#g)"/>'.format(
            "M " + " L ".join(f"{px:.1f} {py:.1f}" for px, py in star_points(cx * s, cy * s, r * s)) + " Z"
        )
        for cx, cy, r in SPARKS
    )
    tile = ""
    if with_tile:
        tile = f'''  <rect x="{pad}" y="{pad}" width="{s - 2 * pad}" height="{s - 2 * pad}" rx="{TILE_RADIUS * (s - 2 * pad):.1f}" fill="{TILE_BG}"/>
  <rect x="{pad}" y="{pad}" width="{s - 2 * pad}" height="{s - 2 * pad}" rx="{TILE_RADIUS * (s - 2 * pad):.1f}" fill="none" stroke="url(#g)" stroke-width="{RING_WIDTH * s:.1f}" stroke-opacity="0.92"/>'''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{s}" height="{s}" viewBox="0 0 {s} {s}" role="img" aria-label="NexusCode">
  <defs>
    <linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="{s}" y2="{s}">
      <stop offset="0" stop-color="{STOPS[0]}"/>
      <stop offset="0.5" stop-color="{STOPS[1]}"/>
      <stop offset="1" stop-color="{STOPS[2]}"/>
    </linearGradient>
  </defs>
{tile}
  <g stroke="url(#g)" stroke-width="{w:.1f}" stroke-linecap="round" fill="none">
    <line x1="{lx:.1f}" y1="{ly1:.1f}" x2="{lx:.1f}" y2="{ly2:.1f}"/>
    <line x1="{rx:.1f}" y1="{ly1:.1f}" x2="{rx:.1f}" y2="{ly2:.1f}"/>
    <line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}"/>
  </g>
{sparks}
</svg>
'''


def font(path: str, size: int, weight: str | None = None) -> ImageFont.FreeTypeFont:
    try:
        f = ImageFont.truetype(path, size)
    except OSError:
        f = ImageFont.truetype(FONT_SANS_FALLBACK, size)
    if weight:
        try:
            f.set_variation_by_name(weight)
        except Exception:
            pass
    return f


def gradient_fill_text(
    img: Image.Image, text: str, xy: tuple[int, int], f, stops: list[str], anchor: str = "la"
) -> None:
    """Draw text with a vertical gradient fill (mask -> gradient)."""
    mask = Image.new("L", img.size, 0)
    d = ImageDraw.Draw(mask)
    d.text(xy, text, font=f, fill=255, anchor=anchor)
    grad = gradient_image(img.width, img.height, stops, diagonal=True).convert("RGBA")
    img.paste(grad, (0, 0), mask)


def build_logo() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    big = compose_mark(2048)
    for size in (1024, 512, 256, 64):
        out = downsample(big, size)
        out.save(ASSETS / f"logo-{size}.png")
    downsample(big, 1024).save(ASSETS / "logo.png")

    # Mark without the tile (for favicons on dark surfaces / inline use).
    mark = downsample(compose_mark(2048, with_tile=False), 1024)
    mark.save(ASSETS / "logo-mark.png")

    (ASSETS / "logo.svg").write_text(svg_mark(512, True), encoding="utf-8")
    (ASSETS / "logo-mark.svg").write_text(svg_mark(512, False), encoding="utf-8")
    print("logo: png (1024/512/256/64) + svg")


def build_banner() -> None:
    W, H = 1280, 400
    img = Image.new("RGBA", (W, H), "#070A08")
    img.alpha_composite(radial_glow(W, hex_rgb(STOPS[1]), 0.22, center=(0.62, 0.85), height=H))
    # Subtle dot grid, like the brand's circuit motifs.
    grid_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid_layer)
    for y in range(24, H, 32):
        for x in range(24, W, 32):
            gd.ellipse([x - 1, y - 1, x + 1, y + 1], fill=(28, 46, 38, 255))
    img.alpha_composite(grid_layer)

    mark = downsample(compose_mark(1024), 232)
    img.alpha_composite(mark, (96, (H - 232) // 2))

    title_font = font(FONT_SANS, 108, "SemiBold")
    gradient_fill_text(img, "NexusCode", (376, 150), title_font, ["#FFFFFF", "#D9FFE9", "#9BFFC4"], anchor="lm")

    tag_font = font(FONT_SANS, 34, "Light")
    d = ImageDraw.Draw(img)
    d.text((382, 226), "Code at the speed of thought.", font=tag_font, fill=MUTED, anchor="lm")
    mono = font(FONT_MONO, 26)
    d.text((382, 282), "agentic coding in your terminal", font=mono, fill=hex_rgb(DIM) + (255,), anchor="lm")

    rule_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rule_layer)
    rd.rectangle([382, 252, 382 + 118, 254], fill=hex_rgb(STOPS[1]) + (255,))
    img.alpha_composite(rule_layer)

    img.convert("RGB").save(ROOT / "docs" / "banner.png")
    (ROOT / "docs" / "banner.svg").write_text(banner_svg(W, H), encoding="utf-8")
    print("banner: docs/banner.png + docs/banner.svg")


def banner_svg(W: int, H: int) -> str:
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{STOPS[0]}"/><stop offset="0.5" stop-color="{STOPS[1]}"/><stop offset="1" stop-color="{STOPS[2]}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.55" cy="0.7" r="0.8">
      <stop offset="0" stop-color="{STOPS[1]}" stop-opacity="0.22"/><stop offset="1" stop-color="{STOPS[1]}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="{W}" height="{H}" fill="#070A08"/>
  <rect width="{W}" height="{H}" fill="url(#glow)"/>
  <g transform="translate(96 { (H - 232) // 2 }) scale({232 / 512})">
    <rect x="9.2" y="9.2" width="493.6" height="493.6" rx="116" fill="{TILE_BG}"/>
    <rect x="9.2" y="9.2" width="493.6" height="493.6" rx="116" fill="none" stroke="url(#g)" stroke-width="10.75"/>
    <g stroke="url(#g)" stroke-width="60" stroke-linecap="round">
      <line x1="161" y1="136" x2="161" y2="376"/><line x1="351" y1="136" x2="351" y2="376"/><line x1="161" y1="136" x2="351" y2="376"/>
    </g>
  </g>
  <text x="376" y="150" dominant-baseline="middle" font-family="Segoe UI Variable Display, Bahnschrift, Inter, sans-serif" font-size="108" font-weight="600" fill="#EAF7EF">NexusCode</text>
  <rect x="382" y="252" width="118" height="3" fill="url(#g)"/>
  <text x="382" y="226" dominant-baseline="middle" font-family="Segoe UI, Inter, sans-serif" font-size="34" font-weight="300" fill="{MUTED}">Code at the speed of thought.</text>
  <text x="382" y="282" dominant-baseline="middle" font-family="Cascadia Mono, Consolas, monospace" font-size="26" fill="{DIM}">agentic coding in your terminal</text>
</svg>
'''


def main() -> None:
    build_logo()
    build_banner()


if __name__ == "__main__":
    main()
