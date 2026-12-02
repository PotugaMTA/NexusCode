#!/usr/bin/env python3
"""Render ANSI terminal output to a PNG that looks like a real terminal window.

Used to produce the README screenshots from actual NexusCode runs:

    node --experimental-strip-types src/cli/main.ts demo > docs/screens/demo.ansi
    python tools/screenshot/ansi2png.py docs/screens/demo.ansi docs/screens/demo.png

Supports 16/256/24-bit colours, bold, dim, italic and background colours.
"""

from __future__ import annotations

import argparse
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT_PATH = r"C:\Windows\Fonts\CascadiaMono.ttf"
if not Path(FONT_PATH).exists():
    FONT_PATH = r"C:\Windows\Fonts\consola.ttf"

BG = (11, 15, 13, 255)
CHROME = (16, 22, 19, 255)
BORDER = (34, 48, 42, 255)
FG = (220, 231, 223)
MUTED = (126, 150, 137)

ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")

PALETTE16 = [
    (0, 0, 0), (128, 0, 0), (0, 128, 0), (128, 128, 0),
    (0, 0, 128), (128, 0, 128), (0, 128, 128), (192, 192, 192),
    (128, 128, 128), (255, 0, 0), (0, 255, 0), (255, 255, 0),
    (0, 0, 255), (255, 0, 255), (0, 255, 255), (255, 255, 255),
]


def xterm256(n: int) -> tuple[int, int, int]:
    if n < 16:
        return PALETTE16[n]
    if n < 232:
        n -= 16
        return (n // 36) * 51, ((n % 36) // 6) * 51, (n % 6) * 51
    g = 8 + (n - 232) * 10
    return g, g, g


@dataclass
class Style:
    fg: tuple[int, int, int] | None = None
    bg: tuple[int, int, int] | None = None
    bold: bool = False
    dim: bool = False
    italic: bool = False
    underline: bool = False

    def copy(self) -> "Style":
        return Style(self.fg, self.bg, self.bold, self.dim, self.italic, self.underline)


@dataclass
class Cell:
    ch: str
    style: Style
    width: int = 1


def wide(ch: str) -> int:
    if not ch:
        return 0
    if unicodedata.east_asian_width(ch) in ("W", "F"):
        return 2
    if ord(ch) >= 0x1F300:
        return 2
    return 1


def parse_sgr(params: list[int], style: Style) -> Style:
    s = style.copy()
    i = 0
    while i < len(params):
        p = params[i]
        if p == 0:
            s = Style()
            i += 1
        elif p == 1:
            s.bold = True
            i += 1
        elif p == 2:
            s.dim = True
            i += 1
        elif p == 3:
            s.italic = True
            i += 1
        elif p == 4:
            s.underline = True
            i += 1
        elif p == 22:
            s.bold = False
            s.dim = False
            i += 1
        elif p == 23:
            s.italic = False
            i += 1
        elif p == 24:
            s.underline = False
            i += 1
        elif p == 39:
            s.fg = None
            i += 1
        elif p == 49:
            s.bg = None
            i += 1
        elif 30 <= p <= 37:
            s.fg = PALETTE16[p - 30]
            i += 1
        elif 90 <= p <= 97:
            s.fg = PALETTE16[p - 90 + 8]
            i += 1
        elif 40 <= p <= 47:
            s.bg = PALETTE16[p - 40]
            i += 1
        elif 100 <= p <= 107:
            s.bg = PALETTE16[p - 100 + 8]
            i += 1
        elif p in (38, 48):
            target = "fg" if p == 38 else "bg"
            mode = params[i + 1] if i + 1 < len(params) else None
            if mode == 5 and i + 2 < len(params):
                setattr(s, target, xterm256(params[i + 2]))
                i += 3
            elif mode == 2 and i + 4 < len(params):
                setattr(s, target, (params[i + 2], params[i + 3], params[i + 4]))
                i += 5
            else:
                i += 1
        else:
            i += 1
    return s


def parse(text: str) -> list[list[Cell]]:
    lines: list[list[Cell]] = []
    current: list[Cell] = []
    style = Style()
    i = 0
    while i < len(text):
        if text[i] == "\x1b":
            m = ANSI_RE.match(text, i)
            if m:
                seq = m.group(0)
                if seq.endswith("m"):
                    body = seq[2:-1]
                    params = [int(x) for x in body.split(";") if x.isdigit()] if body else [0]
                    try:
                        style = parse_sgr(params, style)
                    except Exception:
                        pass
                i = m.end()
                continue
            i += 1
            continue
        ch = text[i]
        if ch == "\r":
            i += 1
            continue
        if ch == "\n":
            lines.append(current)
            current = []
            i += 1
            continue
        w = wide(ch)
        current.append(Cell(ch, style.copy(), w))
        if w == 2:
            current.append(Cell("", style.copy(), 0))
        i += 1
    lines.append(current)
    while lines and not lines[-1]:
        lines.pop()
    return lines


def load_font(size: int, bold: bool = False):
    f = ImageFont.truetype(FONT_PATH, size)
    try:
        f.set_variation_by_name("Bold" if bold else "Regular")
    except Exception:
        pass
    return f


def render(lines: list[list[Cell]], title: str, font_size: int, chrome: bool, max_cols: int) -> Image.Image:
    font = load_font(font_size)
    bold_font = load_font(font_size, bold=True)
    char_w = round(font.getlength("M"))
    line_h = round(font_size * 1.55)
    pad = 26
    cols = min(max((len(line) for line in lines), default=40), max_cols)
    rows = len(lines)

    chrome_h = 34 if chrome else 0
    width = pad * 2 + cols * char_w
    height = pad * 2 + chrome_h + rows * line_h
    img = Image.new("RGBA", (width, height), BG)
    draw = ImageDraw.Draw(img)

    if chrome:
        draw.rounded_rectangle([0, 0, width, chrome_h + 10], radius=12, fill=CHROME)
        draw.rectangle([0, chrome_h - 4, width, chrome_h], fill=BG)
        dots = [(26, 17), (46, 17), (66, 17)]
        for idx, (x, y) in enumerate(dots):
            color = [(255, 95, 86), (255, 189, 46), (39, 201, 63)][idx]
            draw.ellipse([x - 6, y - 6, x + 6, y + 6], fill=color + (255,))
        try:
            title_font = ImageFont.truetype(r"C:\Windows\Fonts\segoeui.ttf", 13)
        except OSError:
            title_font = font
        draw.text((width / 2, chrome_h / 2 + 1), title, font=title_font, fill=MUTED + (255,), anchor="mm")

    y0 = pad + chrome_h
    for row_idx, line in enumerate(lines):
        y = y0 + row_idx * line_h
        x = pad
        for cell in line:
            if cell.width == 0:
                continue
            fg = cell.style.fg or FG
            if cell.style.dim:
                fg = tuple(round(f * 0.55 + b * 0.45) for f, b in zip(fg, BG[:3]))
            if cell.style.bg:
                draw.rectangle([x, y, x + char_w - 1, y + line_h - 1], fill=cell.style.bg + (255,))
            if cell.ch.strip():
                use_font = bold_font if cell.style.bold else font
                draw.text((x, y - 2), cell.ch, font=use_font, fill=fg + (255,))
            x += char_w * cell.width

    # Window border + rounded corners.
    mask = Image.new("L", (width, height), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, width - 1, height - 1], radius=12, fill=255)
    img.putalpha(mask)
    frame = img.copy()
    d2 = ImageDraw.Draw(frame)
    d2.rounded_rectangle([0, 0, width - 1, height - 1], radius=12, outline=BORDER, width=1)
    return frame


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("input", help="ANSI text file, or - for stdin")
    ap.add_argument("output")
    ap.add_argument("--title", default="NexusCode")
    ap.add_argument("--size", type=int, default=15)
    ap.add_argument("--max-cols", type=int, default=150)
    ap.add_argument("--no-chrome", action="store_true")
    args = ap.parse_args()

    text = sys.stdin.read() if args.input == "-" else Path(args.input).read_text(encoding="utf-8")
    text = ANSI_RE.sub(lambda m: m.group(0), text)
    text = text.replace("\x1b[?2004h", "").replace("\x1b[?2004l", "").replace("\x1b[2K", "")
    lines = parse(text)
    if not lines:
        raise SystemExit("no output to render")
    img = render(lines, args.title, args.size, not args.no_chrome, args.max_cols)
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    img.save(args.output)
    print(f"wrote {args.output} ({img.width}x{img.height})")


if __name__ == "__main__":
    main()
