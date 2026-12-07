"""Gera todos os icones verdes do Nexus a partir de um desenho vetorial simples.

Uso:  python branding/make_icons.py
Requer: Pillow (pip install pillow)

Saida: branding/out/ (PNG em varios tamanhos, icon.ico, icon.icns, favicon.ico)
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"

SS = 4  # supersampling
BASE = 1024

BG_TOP = (10, 34, 20)
BG_BOTTOM = (3, 14, 8)
GREEN_A = (134, 239, 172)  # #86efac
GREEN_B = (34, 197, 94)  # #22c55e
GREEN_C = (21, 128, 61)  # #15803d
SPARK = (187, 247, 208)


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(len(a)))


def vertical_gradient(size, top, bottom):
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        c = lerp(top, bottom, y / (size - 1))
        for x in range(size):
            px[x, y] = c
    return img


def diagonal_gradient(size, a, b):
    small = 256
    img = Image.new("RGB", (small, small))
    px = img.load()
    for y in range(small):
        for x in range(small):
            t = (x * 0.35 + y * 0.65) / (small - 1)
            px[x, y] = lerp(a, b, min(1.0, max(0.0, t)))
    return img.resize((size, size), Image.BICUBIC)


def stroke_mask(size, points, width):
    """Desenha uma polilinha com pontas e juncoes arredondadas."""
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    r = width / 2
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        d.line([(x1, y1), (x2, y2)], fill=255, width=int(width))
    for x, y in points:
        d.ellipse([x - r, y - r, x + r, y + r], fill=255)
    return mask


def star_points(cx, cy, outer, inner, n=4, rot=-math.pi / 2):
    pts = []
    for i in range(n * 2):
        rad = outer if i % 2 == 0 else inner
        a = rot + i * math.pi / n
        pts.append((cx + rad * math.cos(a), cy + rad * math.sin(a)))
    return pts


def render(background: bool = True) -> Image.Image:
    S = BASE * SS
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    margin = int(S * 0.055) if background else 0
    radius = int(S * 0.225)

    if background:
        # sombra/brilho externo
        glow = Image.new("L", (S, S), 0)
        ImageDraw.Draw(glow).rounded_rectangle(
            [margin, margin, S - margin, S - margin], radius=radius, fill=255
        )
        glow = glow.filter(ImageFilter.GaussianBlur(S * 0.02))
        glow_layer = Image.new("RGBA", (S, S), GREEN_B + (0,))
        glow_layer.putalpha(glow.point(lambda v: int(v * 0.35)))
        canvas = Image.alpha_composite(canvas, glow_layer)

        bg_mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(bg_mask).rounded_rectangle(
            [margin, margin, S - margin, S - margin], radius=radius, fill=255
        )
        bg = vertical_gradient(S // 8, BG_TOP, BG_BOTTOM).resize((S, S), Image.BICUBIC).convert("RGBA")

        # brilho radial verde no canto inferior direito
        rad = Image.new("L", (S, S), 0)
        ImageDraw.Draw(rad).ellipse([S * 0.45, S * 0.45, S * 1.15, S * 1.15], fill=110)
        rad = rad.filter(ImageFilter.GaussianBlur(S * 0.12))
        tint = Image.new("RGBA", (S, S), GREEN_C + (0,))
        tint.putalpha(rad)
        bg = Image.alpha_composite(bg, tint)
        bg.putalpha(bg_mask)
        canvas = Image.alpha_composite(canvas, bg)

        # borda
        border = Image.new("L", (S, S), 0)
        bw = int(S * 0.012)
        ImageDraw.Draw(border).rounded_rectangle(
            [margin, margin, S - margin, S - margin], radius=radius, outline=255, width=bw
        )
        border_col = diagonal_gradient(S, GREEN_A, GREEN_C).convert("RGBA")
        border_col.putalpha(border.point(lambda v: int(v * 0.85)))
        canvas = Image.alpha_composite(canvas, border_col)

    # Letra N
    scale = 1.0 if background else 1.18
    cx = S / 2
    h = S * 0.44 * scale
    w = S * 0.34 * scale
    top = S / 2 - h / 2 + S * 0.01
    bottom = S / 2 + h / 2 + S * 0.01
    left = cx - w / 2 - S * 0.01
    right = cx + w / 2 - S * 0.01
    width = S * 0.105 * scale
    pts = [(left, bottom), (left, top), (right, bottom), (right, top)]
    n_mask = stroke_mask(S, pts, width)

    # sombra da letra
    shadow = n_mask.filter(ImageFilter.GaussianBlur(S * 0.018))
    sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sh.putalpha(shadow.point(lambda v: int(v * 0.55)))
    sh = sh.transform(sh.size, Image.AFFINE, (1, 0, 0, 0, 1, -S * 0.012))
    canvas = Image.alpha_composite(canvas, sh)

    fill = diagonal_gradient(S, GREEN_A, GREEN_C).convert("RGBA")
    fill.putalpha(n_mask)
    canvas = Image.alpha_composite(canvas, fill)

    # faisca
    sx = right + S * 0.085 * scale
    sy = top - S * 0.005
    star = Image.new("L", (S, S), 0)
    ImageDraw.Draw(star).polygon(star_points(sx, sy, S * 0.052 * scale, S * 0.014 * scale), fill=255)
    star_glow = star.filter(ImageFilter.GaussianBlur(S * 0.012))
    g = Image.new("RGBA", (S, S), GREEN_A + (0,))
    g.putalpha(star_glow.point(lambda v: min(255, int(v * 1.4))))
    canvas = Image.alpha_composite(canvas, g)
    st = Image.new("RGBA", (S, S), SPARK + (0,))
    st.putalpha(star)
    canvas = Image.alpha_composite(canvas, st)

    return canvas.resize((BASE, BASE), Image.LANCZOS)


def save_png(img: Image.Image, size: int, name: str):
    img.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    icon = render(True)
    mark = render(False)
    icon.save(OUT / "icon-1024.png", optimize=True)
    mark.save(OUT / "mark-1024.png", optimize=True)

    sizes = {
        "icon.png": 512,
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "dock.png": 256,
        "StoreLogo.png": 50,
        "Square30x30Logo.png": 30,
        "Square44x44Logo.png": 44,
        "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89,
        "Square107x107Logo.png": 107,
        "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150,
        "Square284x284Logo.png": 284,
        "Square310x310Logo.png": 310,
        "favicon-96x96.png": 96,
        "apple-touch-icon.png": 180,
        "web-app-manifest-192x192.png": 192,
        "web-app-manifest-512x512.png": 512,
        "logo-256.png": 256,
        "logo-64.png": 64,
    }
    for name, size in sizes.items():
        save_png(icon, size, name)

    icon.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    icon.save(OUT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    try:
        icon.save(OUT / "icon.icns")
    except Exception as exc:  # pragma: no cover - icns depende do Pillow
        print("icns nao gerado:", exc)
    print("Icones gerados em", OUT)


if __name__ == "__main__":
    main()
