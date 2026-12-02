/**
 * NexusCode palette + ANSI painter.
 *
 * The brand: near-black surfaces with a cyan -> mint -> lime gradient.
 * Every colour used by the UI is named here so themes stay coherent.
 */

export type Rgb = [number, number, number];

export type ColorSupport = 'truecolor' | 'ansi256' | 'ansi16' | 'none';

export type ThemeName = 'nexus' | 'ember' | 'ocean' | 'mono';

export interface ThemeColors {
  /** Brand primary: the green everything hangs off. */
  primary: string;
  /** Darker primary for borders and quiet accents. */
  primaryDim: string;
  /** Highlight: used for selection, active state, spark. */
  accent: string;
  /** Gradient stops, left to right. */
  gradient: [string, string, string];
  text: string;
  muted: string;
  dim: string;
  border: string;
  success: string;
  warn: string;
  error: string;
  info: string;
  /** Syntax tokens. */
  keyword: string;
  string: string;
  comment: string;
  number: string;
  fn: string;
  type: string;
}

export interface Theme {
  name: ThemeName;
  label: string;
  description: string;
  colors: ThemeColors;
}

export const THEMES: Record<ThemeName, Theme> = {
  nexus: {
    name: 'nexus',
    label: 'Nexus',
    description: 'Black glass, cyan-to-lime gradient. The house style.',
    colors: {
      primary: '#4ADE80',
      primaryDim: '#1F7A4C',
      accent: '#A3FF6A',
      gradient: ['#22D3EE', '#3DE8B4', '#8CFF6B'],
      text: '#DCE7DF',
      muted: '#7E9689',
      dim: '#55685E',
      border: '#23342C',
      success: '#4ADE80',
      warn: '#F5C451',
      error: '#FF6B6B',
      info: '#67E8F9',
      keyword: '#8CFF6B',
      string: '#F5C451',
      comment: '#5C7266',
      number: '#67E8F9',
      fn: '#3DE8B4',
      type: '#A3E635',
    },
  },
  ember: {
    name: 'ember',
    label: 'Ember',
    description: 'Warm clay and amber. A nod to the classics.',
    colors: {
      primary: '#F08A5D',
      primaryDim: '#8A4A2F',
      accent: '#FFC46B',
      gradient: ['#FF9A62', '#FFB57A', '#FFD08A'],
      text: '#EDE4DC',
      muted: '#A08D80',
      dim: '#6B5C52',
      border: '#3A2C24',
      success: '#8FD694',
      warn: '#F5C451',
      error: '#FF7A7A',
      info: '#7FD1E8',
      keyword: '#FF9A62',
      string: '#FFD08A',
      comment: '#7A685C',
      number: '#7FD1E8',
      fn: '#FFB57A',
      type: '#E8C07D',
    },
  },
  ocean: {
    name: 'ocean',
    label: 'Ocean',
    description: 'Cold cyan and deep water.',
    colors: {
      primary: '#38BDF8',
      primaryDim: '#1D5C7A',
      accent: '#67E8F9',
      gradient: ['#0EA5E9', '#38BDF8', '#7DD3FC'],
      text: '#DCE9F2',
      muted: '#7E97A8',
      dim: '#526876',
      border: '#1E303D',
      success: '#4ADE80',
      warn: '#F5C451',
      error: '#FF6B6B',
      info: '#67E8F9',
      keyword: '#7DD3FC',
      string: '#F5C451',
      comment: '#55707F',
      number: '#67E8F9',
      fn: '#38BDF8',
      type: '#93C5FD',
    },
  },
  mono: {
    name: 'mono',
    label: 'Mono',
    description: 'No colour at all. For pipes, logs and stubborn terminals.',
    colors: {
      primary: '#E5E7EB',
      primaryDim: '#6B7280',
      accent: '#FFFFFF',
      gradient: ['#9CA3AF', '#D1D5DB', '#F9FAFB'],
      text: '#E5E7EB',
      muted: '#9CA3AF',
      dim: '#6B7280',
      border: '#374151',
      success: '#D1D5DB',
      warn: '#D1D5DB',
      error: '#9CA3AF',
      info: '#D1D5DB',
      keyword: '#F9FAFB',
      string: '#D1D5DB',
      comment: '#6B7280',
      number: '#E5E7EB',
      fn: '#F9FAFB',
      type: '#D1D5DB',
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'nexus';

// ---------------------------------------------------------------------------
// Colour math
// ---------------------------------------------------------------------------

export function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6);
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const p = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`;
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Sample a multi-stop gradient at 0..1. */
export function sampleGradient(stops: string[], t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  const local = scaled - i;
  const a = hexToRgb(stops[i] ?? stops[0]!);
  const b = hexToRgb(stops[i + 1] ?? stops[stops.length - 1]!);
  return mixRgb(a, b, local);
}

const ANSI16_RGB: Rgb[] = [
  [0, 0, 0], [128, 0, 0], [0, 128, 0], [128, 128, 0],
  [0, 0, 128], [128, 0, 128], [0, 128, 128], [192, 192, 192],
  [128, 128, 128], [255, 0, 0], [0, 255, 0], [255, 255, 0],
  [0, 0, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255],
];

/** Nearest xterm-256 index for an RGB colour (6x6x6 cube, better of cube/grey). */
export function toAnsi256([r, g, b]: Rgb): number {
  const q = (v: number) => Math.round((v / 255) * 5);
  const [qr, qg, qb] = [q(r), q(g), q(b)];
  const cubeIndex = 16 + 36 * qr + 6 * qg + qb;
  const cubeRgb: Rgb = [qr * 51, qg * 51, qb * 51];
  const greyAvg = Math.round((r + g + b) / 3);
  const greyIndex = greyAvg > 238 ? 23 : Math.max(0, Math.round((greyAvg - 8) / 10));
  const greyRgb: Rgb = [8 + greyIndex * 10, 8 + greyIndex * 10, 8 + greyIndex * 10];
  const dist = (x: Rgb, y: Rgb) =>
    (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
  return dist(cubeRgb, [r, g, b]) <= dist(greyRgb, [r, g, b]) ? cubeIndex : 16 + 232 + greyIndex;
}

export function nearestAnsi16([r, g, b]: Rgb): number {
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  ANSI16_RGB.forEach((c, i) => {
    const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

// ---------------------------------------------------------------------------
// Support detection
// ---------------------------------------------------------------------------

let cachedMode: ColorSupport | null = null;

export function detectColorSupport(
  env: NodeJS.ProcessEnv = process.env,
  isTTY: boolean = Boolean(process.stdout.isTTY),
): ColorSupport {
  if ('NO_COLOR' in env && env.NO_COLOR !== '') return 'none';
  const force = env.FORCE_COLOR;
  if (force === '0' || force === 'false') return 'none';
  if (!isTTY && force !== '1' && force !== '2' && force !== '3' && force !== 'true') {
    return 'none';
  }
  if (env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit') return 'truecolor';
  if (force === '3') return 'truecolor';
  if (force === '2') return 'ansi256';
  if (force === '1' || force === 'true') return 'ansi16';
  if (env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'iTerm.app' || env.WT_SESSION) {
    return 'truecolor';
  }
  if (env.TERM === 'xterm-256color' || env.TERM === 'screen-256color') return 'ansi256';
  if (env.TERM === 'dumb') return 'none';
  if (env.TERM?.includes('256')) return 'ansi256';
  return isTTY ? 'ansi256' : 'none';
}

export function getColorSupport(): ColorSupport {
  cachedMode ??= detectColorSupport();
  return cachedMode;
}

/** Test seam: force a colour mode (null restores auto-detection). */
export function setColorSupport(mode: ColorSupport | null): void {
  cachedMode = mode;
}

// ---------------------------------------------------------------------------
// Painter
// ---------------------------------------------------------------------------

export const RESET = '\x1b[0m';

function sgrFg(mode: ColorSupport, rgb: Rgb): string {
  const [r, g, b] = rgb.map((v) => Math.round(v)) as Rgb;
  if (mode === 'truecolor') return `\x1b[38;2;${r};${g};${b}m`;
  if (mode === 'ansi256') return `\x1b[38;5;${toAnsi256([r, g, b])}m`;
  if (mode === 'ansi16') {
    const i = nearestAnsi16([r, g, b]);
    return `\x1b[${i < 8 ? 30 + i : 90 + (i - 8)}m`;
  }
  return '';
}

function sgrBg(mode: ColorSupport, rgb: Rgb): string {
  const [r, g, b] = rgb.map((v) => Math.round(v)) as Rgb;
  if (mode === 'truecolor') return `\x1b[48;2;${r};${g};${b}m`;
  if (mode === 'ansi256') return `\x1b[48;5;${toAnsi256([r, g, b])}m`;
  if (mode === 'ansi16') {
    const i = nearestAnsi16([r, g, b]);
    return `\x1b[${i < 8 ? 40 + i : 100 + (i - 8)}m`;
  }
  return '';
}

export interface Painter {
  mode: ColorSupport;
  fg(hex: string): (s: string) => string;
  bg(hex: string): (s: string) => string;
  bold(s: string): string;
  dim(s: string): string;
  italic(s: string): string;
  underline(s: string): string;
  inverse(s: string): string;
  dimify(s: string): string;
  /** Colour each visible character along a gradient. */
  gradient(text: string, stops?: string[]): string;
  /** Gradient that brightens where `highlight` is non-zero (0..1). */
  shimmer(text: string, highlight: number, stops?: string[]): string;
  strip(s: string): string;
  visibleWidth(s: string): number;
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, '');
}

/**
 * Terminal column width of a string. Handles ANSI, combining marks, emoji and
 * wide (CJK) characters without pulling in a dependency.
 */
export function stringWidth(input: string): number {
  const s = stripAnsi(input);
  let width = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f || cp === 0x200d || (cp >= 0x0300 && cp <= 0x036f)) continue;
    if (
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x1f900 && cp <= 0x1f9ff)
    ) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

export function createPainter(mode: ColorSupport = getColorSupport()): Painter {
  const fg = (hex: string) => {
    const open = sgrFg(mode, hexToRgb(hex));
    return (s: string) => (open ? `${open}${s}${RESET}` : s);
  };
  const bg = (hex: string) => {
    const open = sgrBg(mode, hexToRgb(hex));
    return (s: string) => (open ? `${open}${s}${RESET}` : s);
  };

  const painter: Painter = {
    mode,
    fg,
    bg,
    bold: (s) => (mode === 'none' ? s : `\x1b[1m${s}${RESET}`),
    dim: (s) => (mode === 'none' ? s : `\x1b[2m${s}${RESET}`),
    italic: (s) => (mode === 'none' ? s : `\x1b[3m${s}${RESET}`),
    underline: (s) => (mode === 'none' ? s : `\x1b[4m${s}${RESET}`),
    inverse: (s) => (mode === 'none' ? s : `\x1b[7m${s}${RESET}`),
    dimify: (s) => {
      if (mode === 'none') return s;
      // Apply a dim attribute to already-coloured text by wrapping: resets
      // inside the string would cancel it, so dim each visible run instead.
      const parts = s.split(RESET);
      return parts.map((p) => (p ? `\x1b[2m${p}` : p)).join(RESET);
    },
    gradient: (text, stops) => {
      if (mode === 'none') return text;
      const colors = stops ?? THEMES[themeName].colors.gradient;
      const chars = [...text];
      const denominator = Math.max(1, chars.length - 1);
      let out = '';
      let index = 0;
      for (const ch of chars) {
        if (ch === ' ') {
          out += ch;
        } else {
          const open = sgrFg(mode, sampleGradient(colors, index / denominator));
          out += `${open}${ch}${RESET}`;
        }
        index += 1;
      }
      return out;
    },
    shimmer: (text, highlight, stops) => {
      if (mode === 'none') return text;
      const colors = stops ?? THEMES[themeName].colors.gradient;
      const chars = [...text];
      const n = Math.max(1, chars.length - 1);
      let out = '';
      chars.forEach((ch, i) => {
        const base = i / n;
        const distance = Math.abs(base - highlight);
        const boost = Math.max(0, 1 - distance * 3);
        const rgb = sampleGradient(colors, base);
        const brighter = mixRgb(rgb, [255, 255, 255], boost * 0.55);
        out += ch === ' ' ? ch : `${sgrFg(mode, brighter)}${ch}${RESET}`;
      });
      return out;
    },
    strip: stripAnsi,
    visibleWidth: stringWidth,
  };
  return painter;
}

let themeName: ThemeName = DEFAULT_THEME;

export function setTheme(name: ThemeName): void {
  themeName = name;
}

export function getThemeName(): ThemeName {
  return themeName;
}

export function theme(): Theme {
  return THEMES[themeName];
}

/** Foreground 256-colour escape for arbitrary RGB (logo / half blocks). */
export function fgEscape(rgb: Rgb, mode: ColorSupport = getColorSupport()): string {
  return sgrFg(mode, rgb);
}

export function bgEscape(rgb: Rgb, mode: ColorSupport = getColorSupport()): string {
  return sgrBg(mode, rgb);
}
