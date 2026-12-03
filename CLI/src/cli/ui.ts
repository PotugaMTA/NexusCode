/**
 * Terminal rendering for NexusCode: banner, transcript, tool cards, diff
 * previews and permission dialogs.
 */
import { box, padEnd, rule, truncate, wrap, timeAgo } from '../ui/layout.ts';
import { MarkdownStream, renderMarkdown } from '../ui/markdown.ts';
import { renderBanner, type BannerInfo } from '../ui/banner.ts';
import { createPainter, stringWidth, theme, type ColorSupport } from '../ui/theme.ts';
import { renderMark } from '../ui/logo.ts';
import { Spinner } from '../ui/spinner.ts';
import { readKey } from '../ui/input.ts';
import { formatTokens, renderStatusline, type StatusInfo } from '../ui/statusline.ts';
import type { ApprovalRequest, Decision, DiffHunk, ToolDisplay, ToolResult } from '../tools/types.ts';
import { BRAND } from '../ui/brand.ts';
import { ChatScreen } from '../ui/screen.ts';

const P = createPainter();

export interface UIOptions {
  stdout?: NodeJS.WriteStream;
  stdin?: NodeJS.ReadStream;
  color?: ColorSupport;
}

export class TerminalUI {
  readonly stdout: NodeJS.WriteStream;
  readonly stdin: NodeJS.ReadStream;
  private spinner: Spinner | null = null;
  screen: ChatScreen | null = null;

  startScreen(): void {
    if (!this.stdout.isTTY || !this.stdin.isTTY || process.env.TERM === 'dumb' || process.env.NEXUSCODE_INLINE === '1') return;
    this.screen = new ChatScreen(this.stdout);
    this.screen.start();
  }

  /** Legacy interactive dialogs own the real terminal until they finish. */
  async inlineDialog<T>(run: () => Promise<T>): Promise<T> {
    const saved = this.screen;
    this.stopSpinner();
    saved?.dispose();
    this.screen = null;
    try { return await run(); }
    finally { this.screen = saved; saved?.start(); }
  }

  constructor(opts: UIOptions = {}) {
    this.stdout = opts.stdout ?? process.stdout;
    this.stdin = opts.stdin ?? process.stdin;
    if (opts.color) {
      // Painter is module-level; colour mode is set once at startup.
    }
  }

  get columns(): number {
    return Math.max(40, Math.min(this.stdout.columns ?? 90, 140));
  }

  get rows(): number {
    return this.stdout.rows ?? 40;
  }

  write(text: string): void {
    if (this.screen) this.screen.write(text);
    else this.stdout.write(text);
  }

  line(text = ''): void {
    this.write(`${text}\n`);
  }

  lines(items: string[]): void {
    this.write(`${items.join('\n')}\n`);
  }

  blank(): void {
    this.write('\n');
  }

  clear(): void {
    if (this.screen) { this.screen.clear(); return; }
    this.stdout.write('\x1b[2J\x1b[H');
  }

  // -- branded pieces -------------------------------------------------------

  banner(info: Omit<BannerInfo, 'width'>): void {
    const lines = renderBanner({ ...info, width: this.columns - 2 });
    this.lines(lines.map((l) => ` ${l}`));
    this.blank();
  }

  logo(cols = 26): void {
    this.lines(renderMark(cols));
  }

  markdown(text: string, prefix = '  '): void {
    this.lines(renderMarkdown(text, this.columns - prefix.length, prefix).split('\n'));
  }

  userLine(text: string): void {
    const prefix = P.fg(theme().colors.primary)('❯ ');
    const available = this.columns - 2;
    const lines = wrap(text, available, '  ');
    this.line(`${prefix}${P.bold(P.fg(theme().colors.text)(lines[0] ?? ''))}`);
    for (const extra of lines.slice(1)) this.line(`  ${extra}`);
  }

  assistant(): MarkdownStream {
    return new MarkdownStream((chunk) => this.write(chunk), {
      width: this.columns - 2,
      firstPrefix: `${P.gradient('●', [theme().colors.gradient[1], theme().colors.gradient[2]])} `,
      prefix: '  ',
    });
  }

  status(info: StatusInfo): void {
    const line = renderStatusline({ ...info, width: this.columns - 2 });
    if (line) this.line(` ${line}`);
  }

  // -- small notices --------------------------------------------------------

  info(text: string): void {
    this.line(`  ${P.fg(theme().colors.info)('›')} ${text}`);
  }

  success(text: string): void {
    this.line(`  ${P.fg(theme().colors.success)('✓')} ${text}`);
  }

  warn(text: string): void {
    this.line(`  ${P.fg(theme().colors.warn)('▲')} ${text}`);
  }

  error(text: string): void {
    const lines = wrap(text, this.columns - 4);
    this.line(`  ${P.fg(theme().colors.error)('×')} ${P.fg(theme().colors.text)(lines[0] ?? '')}`);
    for (const extra of lines.slice(1)) this.line(`    ${P.fg(theme().colors.text)(extra)}`);
  }

  hint(text: string): void {
    this.line(`  ${P.fg(theme().colors.dim)(text)}`);
  }

  divider(): void {
    this.line(`  ${P.fg(theme().colors.border)(rule(Math.min(this.columns - 4, 64)))}`);
  }

  // -- spinner --------------------------------------------------------------

  startSpinner(label: string, detail = ''): void {
    if (!this.stdout.isTTY) return;
    if (!this.spinner) this.spinner = new Spinner(label, { stream: this.screen
      ? { isTTY: true, write: (text: string) => { this.write(text); return true; } } as NodeJS.WriteStream
      : this.stdout });
    this.spinner.setLabel(label);
    this.spinner.setDetail(detail);
    this.spinner.start();
  }

  updateSpinner(label?: string, detail?: string): void {
    if (!this.stdout.isTTY) return;
    if (!this.spinner) {
      this.startSpinner(label ?? 'Working', detail ?? '');
      return;
    }
    if (label) this.spinner.setLabel(label);
    this.spinner.setDetail(detail ?? '');
  }

  stopSpinner(): void {
    this.spinner?.stop();
  }

  spinnerActive(): boolean {
    return this.spinner?.isActive ?? false;
  }

  // -- tool transcript ------------------------------------------------------

  toolStart(name: string, title: string): void {
    this.startSpinner(`Running ${name}`, truncate(title.replace(/^\w+\s*·?\s*/, ''), Math.max(10, this.columns - 30)));
  }

  renderToolResult(call: { name: string; input: Record<string, unknown> }, result: ToolResult, durationMs: number): void {
    const c = theme().colors;
    const detail = truncate(subjectOf(call.name, call.input), Math.max(16, this.columns - 34), '…');
    const timing = result.isError ? '' : P.fg(c.dim)(` · ${formatDuration(durationMs)}`);    const summary = result.summary ? P.fg(result.isError ? c.error : c.dim)(` · ${result.summary}`) : '';
    this.line(
      `  ${P.fg(c.primaryDim)('⏺')} ${P.fg(c.primary)(call.name)} ${P.fg(c.muted)(detail)}${summary}${timing}`,
    );
    if (result.display) this.renderDisplay(result.display, call.name);
    if (result.isError && !result.display) {
      const first = result.output.split('\n').slice(0, 2).join(' ');
      if (first.trim()) this.line(`    ${P.fg(c.error)(truncate(first, this.columns - 6))}`);
    }
  }

  private renderDisplay(display: ToolDisplay, toolName = ''): void {
    const c = theme().colors;
    const indent = '  ';
    switch (display.kind) {
      case 'diff': {
        if (!display.hunks.length) return;
        const width = Math.min(this.columns - 4, 100);
        const title = display.created
          ? `Create ${P.fg(c.muted)(display.file)}`
          : `${toolName || 'Edit'} ${P.fg(c.muted)(display.file)}`;
        const meta = `${P.fg(c.success)(`+${display.adds}`)} ${P.fg(c.error)(`-${display.dels}`)}`;
        const content: string[] = [];
        let shown = 0;
        const MAX = 14;
        for (const hunk of display.hunks) {
          if (shown >= MAX) break;
          content.push(P.fg(c.dim)(`@@ ${hunk.oldStart} → ${hunk.newStart} @@`));
          for (const line of hunk.lines) {
            if (shown >= MAX) break;
            const no = line.type === 'add' ? line.newNo : line.oldNo;
            const gutter = String(no ?? '').padStart(4, ' ');
            const text = truncate(line.text, width - 12);
            if (line.type === 'add') {
              content.push(`${P.fg(c.dim)(gutter)} ${P.fg(c.success)('+ ')}${P.fg(c.text)(text)}`);
            } else if (line.type === 'del') {
              content.push(`${P.fg(c.dim)(gutter)} ${P.fg(c.error)('- ')}${P.fg(c.muted)(text)}`);
            } else {
              content.push(`${P.fg(c.dim)(gutter)}   ${P.fg(c.dim)(text)}`);
            }
            shown += 1;
          }
        }
        const totalLines = display.hunks.reduce((n, h) => n + h.lines.length, 0);
        if (totalLines > shown) content.push(P.fg(c.dim)(`… ${totalLines - shown} more lines`));
        this.lines(
          box(content, {
            title,
            titleRight: meta,
            width,
            borderColor: P.fg(c.border),
            titleColor: P.fg(c.border),
            margin: 2,
          }),
        );
        return;
      }
      case 'command': {
        // The line above already names the command, its exit code and timing.
        for (const line of display.lines ?? []) {
          const painted = display.exitCode ? P.fg(c.error)(line) : P.fg(c.dim)(line);
          this.line(`${indent}  ${truncate(painted, this.columns - 6)}`);
        }
        if (display.more) {
          this.line(`${indent}  ${P.fg(c.dim)(`… ${display.more} more line${display.more === 1 ? '' : 's'}`)}`);
        }
        return;
      }
      case 'read':
      case 'search':
      case 'none':
        return;
      case 'subagent': {
        const tag = display.agentKind === 'explore' ? 'read-only' : 'general';
        this.line(
          `${indent}${P.fg(c.dim)('⎿')} ${P.fg(c.info)(truncate(display.description, Math.max(20, this.columns - 44)))} ` +
            `${P.fg(c.dim)(`· ${tag} · ${display.toolCalls} tools · ${display.turns} turn${display.turns === 1 ? '' : 's'} · ${formatTokens(display.tokens)}`)}`,
        );
        for (const line of display.preview ?? []) {
          this.line(`${indent}   ${P.fg(c.dim)(truncate(line, this.columns - 8))}`);
        }
        return;
      }
      case 'todo': {
        const content = display.items.map((item) => {
          const mark =
            item.status === 'completed' ? P.fg(c.success)('✓') : item.status === 'in_progress' ? P.fg(c.accent)('◐') : P.fg(c.dim)('○');
          const text =
            item.status === 'completed'
              ? P.fg(c.dim)(truncate(item.content, this.columns - 10))
              : P.fg(c.text)(truncate(item.content, this.columns - 10));
          return `${mark} ${text}`;
        });
        this.lines(
          box(content, {
            title: P.fg(c.primary)('Plan'),
            width: Math.min(this.columns - 4, 80),
            borderColor: P.fg(c.border),
            margin: 2,
          }),
        );
        return;
      }
      case 'text': {
        if (!display.lines.length) return;
        for (const line of display.lines.slice(0, 3)) {
          this.line(`${indent}  ${P.fg(c.dim)(truncate(line, this.columns - 6))}`);
        }
        return;
      }
      default:
        return;
    }
  }

  // -- permission dialog ----------------------------------------------------

  async askPermission(request: ApprovalRequest): Promise<Decision> {
    this.screen?.scroll(-Infinity);
    const c = theme().colors;
    const width = Math.min(this.columns - 4, 84);
    const rule = request.rule ?? request.tool;
    const dangerColor = request.danger === 'high' ? c.error : request.danger === 'medium' ? c.warn : c.info;

    const content: string[] = [
      `${P.bold(P.fg(c.text)(request.tool))} ${P.fg(c.accent)(truncate(request.subject, width - 12))}`,
    ];
    if (request.reason) {
      content.push('');
      content.push(`${P.fg(dangerColor)('⚠')} ${P.fg(c.muted)(truncate(request.reason, width - 8))}`);
    }
    content.push('');
    content.push(
      [
        `${P.fg(c.accent)('y')} ${P.fg(c.muted)('allow once')}`,
        `${P.fg(c.accent)('a')} ${P.fg(c.muted)('always allow')} ${P.fg(c.dim)(rule)}`,
        `${P.fg(c.accent)('n')} ${P.fg(c.muted)('deny')}`,
        `${P.fg(c.accent)('esc')} ${P.fg(c.muted)('stop')}`,
      ].join(P.fg(c.border)('   ')),
    );

    this.stopSpinner();
    if (!this.stdin.isTTY) {
      this.line(`  ${P.fg(c.warn)('▲')} ${P.fg(c.muted)(`Permission required for ${request.tool} ${request.subject}`)}`);
      this.line(`    ${P.fg(c.dim)('non-interactive session → denied')}`);
      return 'deny';
    }

    this.lines(
      box(content, {
        title: P.fg(c.warn)('Permission required'),
        width,
        borderColor: P.fg(c.border),
        titleColor: P.fg(c.border),
        margin: 2,
      }),
    );
    this.write(`  ${P.fg(c.dim)('choice ›')} `);
    for (;;) {
      const key = await readKey({ stdin: this.stdin, stdout: this.stdout });
      const first = key.replace(/\x1b/g, 'esc')[0]?.toLowerCase() ?? '';
      if (first === 'y' || key === '\r') return 'allow';
      if (first === 'a') return 'always';
      if (first === 'n') return 'deny';
      if (key === '\x1b' || first === 'q' || key === '\x03') return 'deny';
      if (key === '\x1b[C' || key === '\x1b[D') {
        // Arrow keys: keep waiting rather than guessing.
        continue;
      }
    }
  }

  // -- misc -----------------------------------------------------------------

  about(info: { version: string; model: string; provider: string; cwd: string; mode: string }): void {
    const c = theme().colors;
    const mark = renderMark(18);
    const right = [
      P.bold(P.gradient(BRAND.name)),
      P.fg(c.muted)('agentic coding in your terminal'),
      '',
      `${P.fg(c.dim)('version')} ${P.fg(c.text)(info.version)}`,
      `${P.fg(c.dim)('model')}   ${P.fg(c.text)(info.model)} ${P.fg(c.dim)(`via ${info.provider}`)}`,
      `${P.fg(c.dim)('mode')}    ${P.fg(c.text)(info.mode)}`,
      `${P.fg(c.dim)('cwd')}     ${P.fg(c.text)(truncate(info.cwd, this.columns - 20))}`,
    ];
    const rows = Math.max(mark.length, right.length);
    const body: string[] = [];
    for (let i = 0; i < rows; i += 1) {
      body.push(`${padEnd(mark[i] ?? ' '.repeat(18), 18)}  ${right[i] ?? ''}`);
    }
    this.lines(
      box(body, {
        title: P.fg(c.dim)('about'),
        width: Math.min(this.columns - 4, 76),
        borderColor: P.fg(c.border),
        margin: 2,
      }),
    );
  }

  recentSessions(items: BannerInfo['recent']): void {
    if (!items.length) {
      this.hint('No recent sessions yet.');
      return;
    }
    for (const item of items) {
      this.line(`  ${P.fg(theme().colors.dim)('·')} ${P.fg(theme().colors.text)(item.title)} ${P.fg(theme().colors.dim)(timeAgo(item.updatedAt))}`);
    }
  }

  dispose(): void {
    this.stopSpinner();
    this.screen?.dispose();
    this.screen = null;
    this.stdout.write('\x1b[?25h\x1b[?2004l');
  }
}

function subjectOf(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'Bash':
      return String(input.command ?? '');
    case 'WebFetch':
      return String(input.url ?? '');
    case 'Glob':
    case 'Grep':
      return String(input.pattern ?? '');
    case 'TodoWrite':
      return `${Array.isArray(input.todos) ? input.todos.length : 0} items`;
    case 'Task':
      return String(input.description ?? '');
    default:
      return String(input.file_path ?? input.path ?? '');
  }
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export { stringWidth, timeAgo };
