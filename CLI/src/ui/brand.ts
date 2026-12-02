/** Shared geometry for the NexusCode mark (used by the CLI and the asset build). */
export const LOGO = {
  /** Tile corner radius, fraction of tile size. */
  tileRadius: 0.235,
  /** Tile inset from the canvas edge, fraction of canvas. */
  tileInset: 0.018,
  /** Stroke width of the gradient ring, fraction of tile size. */
  ringWidth: 0.021,
  /** The N is three capsules: left stem, link, right stem. */
  strokeWidth: 0.118,
  left: { x: 0.315, y1: 0.265, y2: 0.735 },
  right: { x: 0.685, y1: 0.265, y2: 0.735 },
  link: { x1: 0.315, y1: 0.265, x2: 0.685, y2: 0.735 },
  /** Node sparks: small four-point stars in the empty upper/lower triangles. */
  sparks: [{ x: 0.762, y: 0.238, r: 0.046 }],
  gradient: {
    stops: ['#22D3EE', '#3DE8B4', '#8CFF6B'],
    angle: 45,
  },
  tile: {
    background: '#080D0A',
    ring: 0.9,
  },
} as const;

export const BRAND = {
  name: 'NexusCode',
  short: 'Nexus',
  cli: 'nexuscode',
  alias: 'nex',
  tagline: 'Code at the speed of thought.',
  version: '1.2.0',
  home: 'https://github.com/PotugaMTA/NexusCode',
} as const;
