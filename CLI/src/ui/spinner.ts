/** Single-line animated spinner with a gradient shimmer. */
import { createPainter, theme } from './theme.ts';
import { stringWidth, stripAnsi } from './theme.ts';

const P = createPainter();
const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export interface SpinnerOptions {
  /** Called with a fully rendered, cursor-free line. */
  stream?: NodeJS.WriteStream;
  color?: string;
}

export class Spinner {
  private timer: NodeJS.Timeout | null = null;
  private frame = 0;
  private startedAt = 0;
  private label: string;
  private detail = '';
  private active = false;
  private stream: NodeJS.WriteStream;
  private lastWidth = 0;

  constructor(label = 'Thinking', opts: SpinnerOptions = {}) {
    this.label = label;
    this.stream = opts.stream ?? process.stdout;
  }

  get isActive(): boolean {
    return this.active;
  }

  start(label?: string): this {
    if (label) this.label = label;
    if (this.active) return this;
    this.active = true;
    this.startedAt = Date.now();
    this.timer = setInterval(() => this.tick(), 80);
    this.timer.unref?.();
    this.tick();
    return this;
  }

  setLabel(label: string): void {
    this.label = label;
  }

  setDetail(detail: string): void {
    this.detail = detail;
  }

  private render(): string {
    const elapsed = Date.now() - this.startedAt;
    const seconds = elapsed > 1500 ? ` ${P.fg(theme().colors.dim)(`${(elapsed / 1000).toFixed(0)}s`)}` : '';
    const detail = this.detail ? P.fg(theme().colors.muted)(` · ${this.detail}`) : '';
    const label = P.fg(theme().colors.muted)(this.label);
    const frame = P.gradient(FRAMES[this.frame % FRAMES.length]!, [theme().colors.gradient[0], theme().colors.gradient[2]]);
    return `  ${frame} ${label}${detail}${seconds}`;
  }

  private tick(): void {
    if (!this.active) return;
    this.frame += 1;
    const line = this.render();
    const width = stringWidth(line);
    const padding = Math.max(0, this.lastWidth - width);
    this.stream.write(`\r\x1b[2K${line}${' '.repeat(padding)}`);
    this.lastWidth = width;
  }

  /** Clear the spinner line (call before writing real output). */
  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.stream.write('\r\x1b[2K');
    this.lastWidth = 0;
  }

  /** Run something with the spinner paused. */
  async pause<T>(fn: () => Promise<T> | T): Promise<T> {
    const wasActive = this.active;
    if (wasActive) this.stop();
    try {
      return await fn();
    } finally {
      if (wasActive) this.start();
    }
  }

  /** Human-readable elapsed time, e.g. "3.2s". */
  elapsedLabel(): string {
    const ms = Date.now() - this.startedAt;
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
  }
}

export { stripAnsi };
