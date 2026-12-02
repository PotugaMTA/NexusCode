/**
 * The NexusCode mark, drawn in the terminal with half blocks.
 *
 * Same geometry as assets/logo.svg (see tools/brand/build.py): a rounded tile,
 * a gradient ring, an N built from three capsules, and two node sparks.
 * Rendered procedurally so it is crisp at any size and needs no image files.
 */
import { LOGO } from './brand.ts';
import {
  bgEscape,
  fgEscape,
  getColorSupport,
  hexToRgb,
  mixRgb,
  sampleGradient,
  type ColorSupport,
  type Rgb,
} from './theme.ts';

type Pt = { x: number; y: number };

function sdRoundedRect(px: number, py: number, cx: number, cy: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

function sdCapsule(px: number, py: number, a: Pt, b: Pt, r: number): number {
  const pax = px - a.x;
  const pay = py - a.y;
  const bax = b.x - a.x;
  const bay = b.y - a.y;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

function sdStar(px: number, py: number, c: Pt, r: number): number {
  const dx = Math.abs(px - c.x);
  const dy = Math.abs(py - c.y);
  // Four-point star: intersection of two thin diamonds.
  const d1 = (dx + dy - r) / Math.SQRT2;
  const d2 = (Math.max(dx, dy) - r * 0.34) / Math.SQRT2;
  return Math.max(d1, d2);
}

interface Pixel {
  rgb: Rgb;
  inside: boolean;
}

const SAMPLES = 3;

export function createRasterizer(cols: number) {
  const px = Math.max(8, Math.floor(cols));
  const gradientStops = [...LOGO.gradient.stops];
  const tileBg = hexToRgb(LOGO.tile.background);
  const glowColor = hexToRgb(gradientStops[2]!);
  const inset = LOGO.tileInset;
  const tileHalf = 0.5 - inset;
  const strokeR = LOGO.strokeWidth / 2;
  const ringHalf = LOGO.ringWidth / 2;

  function gradientAt(x: number, y: number): Rgb {
    // Diagonal ramp, top-left cyan -> bottom-right lime.
    const t = (x * 0.42 + y * 0.58) * 1.16 - 0.08;
    return sampleGradient(gradientStops, Math.max(0, Math.min(1, t)));
  }

  function sample(x: number, y: number): Pixel {
    const dTile = sdRoundedRect(x, y, 0.5, 0.5, tileHalf, tileHalf, LOGO.tileRadius * (tileHalf * 2));
    const dRing = Math.abs(dTile + LOGO.ringWidth * 0.5) - ringHalf;
    const dLeft = sdCapsule(x, y, { x: LOGO.left.x, y: LOGO.left.y1 }, { x: LOGO.left.x, y: LOGO.left.y2 }, strokeR);
    const dLink = sdCapsule(x, y, { x: LOGO.link.x1, y: LOGO.link.y1 }, { x: LOGO.link.x2, y: LOGO.link.y2 }, strokeR);
    const dRight = sdCapsule(x, y, { x: LOGO.right.x, y: LOGO.right.y1 }, { x: LOGO.right.x, y: LOGO.right.y2 }, strokeR);
    const dN = Math.min(dLeft, dLink, dRight);
    const spark = LOGO.sparks.find((s) => sdStar(x, y, s, s.r) < 0);

    if (dN < 0) {
      const g = gradientAt(x, y);
      // Slight vertical lightening keeps the mark from reading as flat.
      const lift = 1 - Math.min(1, Math.max(0, (y - 0.2) * 0.55));
      return { rgb: mixRgb(g, [255, 255, 255], lift * 0.1), inside: true };
    }
    if (spark && px >= 20) {
      return { rgb: gradientAt(x, y), inside: true };
    }
    // The gradient ring needs ~2px to read; below that draw a clean 1px edge
    // instead of splattering sub-pixel noise around the tile.
    const ringPx = LOGO.ringWidth * px;
    if (ringPx >= 1.6) {
      if (dRing < 0) return { rgb: mixRgb(gradientAt(x, y), tileBg, 0.18), inside: true };
    } else if (Math.abs(dTile) * px <= 0.7) {
      return { rgb: mixRgb(gradientAt(x, y), tileBg, 0.42), inside: true };
    }
    if (dTile < 0) {
      const glow = Math.max(0, 1 - Math.hypot(x - 0.72, y - 0.78) * 1.6);
      return { rgb: mixRgb(tileBg, glowColor, glow * 0.1), inside: true };
    }
    return { rgb: [0, 0, 0], inside: false };
  }

  /** Averaged pixel colours at half-block resolution (cols x rows*2). */
  function rasterize(rows: number): Pixel[][] {
    const height = rows * 2;
    const grid: Pixel[][] = [];
    for (let ry = 0; ry < height; ry += 1) {
      const row: Pixel[] = [];
      for (let rx = 0; rx < px; rx += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        let hits = 0;
        for (let sy = 0; sy < SAMPLES; sy += 1) {
          for (let sx = 0; sx < SAMPLES; sx += 1) {
            const x = (rx + (sx + 0.5) / SAMPLES) / px;
            const y = (ry + (sy + 0.5) / SAMPLES) / height;
            const p = sample(x, y);
            if (p.inside) {
              r += p.rgb[0];
              g += p.rgb[1];
              b += p.rgb[2];
              hits += 1;
            }
          }
        }
        const total = SAMPLES * SAMPLES;
        const coverage = hits / total;
        if (coverage < 0.18) {
          row.push({ rgb: [0, 0, 0], inside: false });
        } else {
          row.push({
            rgb: [r / Math.max(1, hits), g / Math.max(1, hits), b / Math.max(1, hits)],
            inside: true,
          });
        }
      }
      grid.push(row);
    }
    return grid;
  }

  return { px, rasterize };
}

/** Render the mark as ANSI half blocks. Returns one string per terminal row. */
export function renderMark(cols = 24, mode: ColorSupport = getColorSupport()): string[] {
  const { px, rasterize } = createRasterizer(cols);
  const rows = Math.max(4, Math.round(cols / 2));
  const grid = rasterize(rows);
  const lines: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    let line = '';
    for (let x = 0; x < px; x += 1) {
      const top = grid[r * 2]![x]!;
      const bottom = grid[r * 2 + 1]![x]!;
      if (!top.inside && !bottom.inside) {
        line += ' ';
      } else if (top.inside && bottom.inside) {
        line += `${fgEscape(top.rgb, mode)}${bgEscape(bottom.rgb, mode)}▀\x1b[0m`;
      } else if (top.inside) {
        line += `${fgEscape(top.rgb, mode)}▀\x1b[0m`;
      } else {
        line += `${fgEscape(bottom.rgb, mode)}▄\x1b[0m`;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Monochrome fallback for terminals without colour. */
export function renderMarkAscii(cols = 24): string[] {
  const { px, rasterize } = createRasterizer(cols);
  const rows = Math.max(4, Math.round(cols / 2));
  const grid = rasterize(rows);
  const lines: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    let line = '';
    for (let x = 0; x < px; x += 1) {
      const top = grid[r * 2]![x]!;
      const bottom = grid[r * 2 + 1]![x]!;
      const density = (top.inside ? 1 : 0) + (bottom.inside ? 1 : 0);
      line += density === 2 ? '#' : density === 1 ? '.' : ' ';
    }
    lines.push(line);
  }
  return lines;
}

/** Mark tinted for a single-colour theme (used by /about). */
export function renderMarkPlain(cols = 24, hex = '#4ADE80'): string[] {
  const { px, rasterize } = createRasterizer(cols);
  const rows = Math.max(4, Math.round(cols / 2));
  const grid = rasterize(rows);
  const fg = fgEscape(hexToRgb(hex));
  const lines: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    let line = '';
    for (let x = 0; x < px; x += 1) {
      const top = grid[r * 2]![x]!;
      const bottom = grid[r * 2 + 1]![x]!;
      if (!top.inside && !bottom.inside) line += ' ';
      else if (top.inside && bottom.inside) line += `${fg}▀\x1b[0m`;
      else line += `${fg}${top.inside ? '▀' : '▄'}\x1b[0m`;
    }
    lines.push(line);
  }
  return lines;
}
