/**
 * The welcome screen: logo, greeting, and a small dashboard of tips and
 * recent sessions — the NexusCode equivalent of a start box.
 */
import { createPainter, theme, stringWidth } from './theme.ts';
import { box, padEnd, truncate, center, timeAgo } from './layout.ts';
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

export function renderBanner(info: BannerInfo): string[] {
  const c = theme().colors;
  const width = Math.max(12, Math.min(info.width, 140));
  const title = `${BRAND.name} v${info.version}`;
  if (width < 44 || (info.height ?? 40) < 16) return [
    P.fg(c.primary)(truncate(title, width)),
    P.fg(c.muted)(truncate(`${info.model} · ${info.provider}`, width)),
  ];
  const inner = width - 4;
  const split = width >= 84;
  const leftWidth = split ? Math.floor(inner * 0.49) : inner;
  const rightWidth = split ? inner - leftWidth - 3 : inner;
  const centered = (text: string) => center(truncate(text, leftWidth), leftWidth);
  const greeting = info.user ? `Welcome back, ${info.user}!` : 'Welcome to NexusCode';
  const left = [centered(P.bold(greeting)), ''];
  if (info.showLogo !== false) {
    for (const line of ['██  ██', '███ ██', '██ ███', '██  ██']) left.push(centered(P.fg(c.primary)(line)));
    left.push('');
  }
  left.push(centered(P.fg(c.text)(`${info.model} · ${info.provider}`)));
  left.push(centered(P.fg(c.dim)(tildePath(info.cwd, info.home))));
  if (info.permissionMode && info.permissionMode !== 'ask') left.push(centered(P.fg(c.warn)(`${info.permissionMode} mode`)));
  const right = [P.bold(P.fg(c.primary)('Getting started')),
    ...pickTips(info.tips, 2).map(tip => P.fg(c.muted)(truncate(tip, rightWidth))),
    '', P.fg(c.border)('─'.repeat(Math.max(0, rightWidth))),
    P.bold(P.fg(c.primary)('Recent conversations')),
    ...(info.recent.length ? info.recent.slice(0, 3).map(session =>
      P.fg(c.muted)(truncate(`${session.title} · ${timeAgo(session.updatedAt)}`, rightWidth)))
      : [P.fg(c.dim)('No recent conversations')]),
  ];
  const content = split ? Array.from({ length: Math.max(left.length, right.length) }, (_, index) =>
    `${padEnd(left[index] ?? '', leftWidth)} ${P.fg(c.border)('│')} ${truncate(right[index] ?? '', rightWidth)}`) : left;
  return box(content, { title: P.fg(c.primary)(title), borderColor: P.fg(c.border), width });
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
