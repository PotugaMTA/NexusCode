/**
 * The welcome screen: logo, greeting, and a small dashboard of tips and
 * recent sessions — the NexusCode equivalent of a start box.
 */
import { createPainter, theme, stringWidth } from './theme.ts';
import { renderMark, renderMarkAscii } from './logo.ts';
import { box, padEnd, truncate, wrap, timeAgo, rule } from './layout.ts';
import { BRAND } from './brand.ts';

const P = createPainter();

export interface BannerSession {
  title: string;
  updatedAt: number;
}

export interface BannerInfo {
  version: string;
  model: string;
  provider: string;
  cwd: string;
  home: string;
  user?: string;
  tips: string[];
  recent: BannerSession[];
  width: number;
  /** Terminal height, used to pick the compact layout. */
  height?: number;
  showLogo?: boolean;
  permissionMode?: string;
}

const KEY_HINTS: Array<[string, string]> = [
  ['/help', 'commands'],
  ['@', 'attach file'],
  ['esc', 'interrupt'],
  ['/theme', 'palette'],
];

export function renderBanner(info: BannerInfo): string[] {
  const c = theme().colors;
  const width = Math.max(64, Math.min(info.width, 98));
  const inner = width - 4;
  const compact = (info.height ?? 40) < 34;

  const logoCols = compact ? 18 : width >= 84 ? 26 : 20;
  const logo =
    info.showLogo === false
      ? []
      : P.mode === 'none'
        ? renderMarkAscii(logoCols)
        : renderMark(logoCols);
  const rightWidth = inner - logoCols - 3;

  const name = info.user ? `Welcome back, ${info.user}` : 'Welcome to NexusCode';
  const right: string[] = [
    P.bold(P.fg(c.text)(name)),
    '',
    P.fg(c.muted)(truncate(tildePath(info.cwd, info.home), rightWidth)),
    P.fg(c.info)(info.model) + P.fg(c.dim)(`  ·  ${info.provider}`),
  ];

  if (info.permissionMode && info.permissionMode !== 'ask') {
    right.push(P.fg(c.warn)(`◈ ${info.permissionMode} mode`));
  }

  right.push('');
  // Fit as many key hints as the column allows, never wrapping mid-hint.
  const hints: string[] = [];
  for (const [key, label] of KEY_HINTS) {
    const piece = `${P.fg(c.accent)(key)} ${P.fg(c.dim)(label)}`;
    const trial = [...hints, piece].join(P.fg(c.dim)('   '));
    if (stringWidth(trial) > Math.max(20, rightWidth)) break;
    hints.push(piece);
  }
  if (hints.length) right.push(hints.join(P.fg(c.dim)('   ')));
  right.push('');

  const tryLine = `${P.fg(c.dim)('Try')} ${P.fg(c.muted)('“explain this project” or “fix the failing test”')}`;
  for (const line of wrap(tryLine, rightWidth)) right.push(line);

  const tips = pickTips(info.tips, compact ? 1 : 2);
  if (compact && tips.length) {
    right.push('');
    for (const tip of tips) {
      for (const line of tipLines(tip, rightWidth)) right.push(line);
    }
  }

  const bodyRows = Math.max(logo.length, right.length);
  const body: string[] = [];
  for (let i = 0; i < bodyRows; i += 1) {
    const left = logo[i] ? padEnd(logo[i]!, logoCols) : ' '.repeat(logoCols);
    body.push(left + '   ' + (right[i] ?? ''));
  }

  const content: string[] = [...body, '', P.fg(c.border)(rule(inner))];

  if (!compact) {
    const recent = info.recent.slice(0, 3);
    const panelWidth = inner;
    const tipsWidth = Math.floor(panelWidth * 0.52);
    const recentWidth = panelWidth - tipsWidth - 1;

    const tipsBox = box(
      tips.flatMap((tip) => tipLines(tip, Math.max(12, tipsWidth - 6))),
      {
        title: P.fg(c.primary)('Tips'),
        titleColor: P.fg(c.dim),
        borderColor: P.fg(c.border),
        width: tipsWidth,
        padding: 1,
      },
    );

    const recentBox = box(
      recent.length
        ? recent.map((session) =>
            truncate(
              `${P.fg(c.dim)('·')} ${P.fg(c.text)(session.title)} ${P.fg(c.dim)(timeAgo(session.updatedAt))}`,
              recentWidth - 4,
            ),
          )
        : [P.fg(c.dim)('No recent sessions')],
      {
        title: P.fg(c.primary)('Recent'),
        titleColor: P.fg(c.dim),
        borderColor: P.fg(c.border),
        width: recentWidth,
        padding: 1,
      },
    );

    const panelHeight = Math.max(tipsBox.length, recentBox.length);
    const padBox = (lines: string[], target: number) => {
      const out = [...lines];
      const fill = ' '.repeat(stringWidth(lines[0] ?? ''));
      while (out.length < target) out.splice(out.length - 1, 0, fill);
      return out;
    };
    const tipsLines = padBox(tipsBox, panelHeight);
    const recentLines = padBox(recentBox, panelHeight);
    for (let i = 0; i < panelHeight; i += 1) {
      content.push(`${padEnd(tipsLines[i] ?? '', tipsWidth)} ${recentLines[i] ?? ''}`);
    }
  }

  const title = `${P.gradient(BRAND.name)} ${P.fg(c.dim)(`v${info.version}`)}`;
  return box(content, {
    title,
    titleColor: P.fg(c.border),
    borderColor: P.fg(c.border),
    width,
  });
}

/** Tip with a hanging indent so wrapped lines stay inside the bullet. */
function tipLines(tip: string, width: number): string[] {
  const parts = wrap(tip, Math.max(10, width - 2));
  const c = theme().colors;
  return parts.map((part, index) =>
    index === 0
      ? `${P.fg(c.accent)('▸ ')}${P.fg(c.muted)(part)}`
      : `  ${P.fg(c.muted)(part)}`,
  );
}

function tildePath(path: string, home: string): string {  const normalized = path.split('\\').join('/');
  if (home && (path.startsWith(home + '/') || path.startsWith(home + '\\'))) {
    return `~${path.slice(home.length).split('\\').join('/')}`;
  }
  return normalized;
}

function pickTips(tips: string[], count: number): string[] {
  if (!tips.length) return [];
  const day = Math.floor(Date.now() / 86_400_000);
  const out: string[] = [];
  for (let i = 0; i < count && i < tips.length; i += 1) {
    out.push(tips[(day + i) % tips.length]!);
  }
  return out;
}

export const DEFAULT_TIPS = [
  '/init reads the project and writes NEXUSCODE.md',
  'Type @path to attach a file to your message',
  '/compact summarizes the conversation when context fills up',
  '/theme switches palettes — nexus, ember, ocean, mono',
  '/permissions sets how much NexusCode can do without asking',
  'Esc interrupts a turn; Ctrl+C twice exits',
  '/resume reopens an earlier session',
  'Use /model to switch models without restarting',
];
