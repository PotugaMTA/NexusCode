/** Line diff used to show edits in the transcript. */
import type { DiffHunk, DiffLine } from '../tools/types.ts';

export interface DiffResult {
  hunks: DiffHunk[];
  adds: number;
  dels: number;
}

const MAX_CELLS = 4_000_000;

/** LCS-based diff with `context` lines around each change. */
export function diffLines(oldText: string, newText: string, context = 3): DiffResult {
  const a = splitLines(oldText);
  const b = splitLines(newText);

  // Trim the common head and tail: edits are usually local.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail += 1;
  }

  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const raw = lcsDiff(midA, midB, head + 1, head + 1);

  const lines: DiffLine[] = [];
  for (let i = 0; i < head; i += 1) lines.push({ type: 'ctx', text: a[i]!, oldNo: i + 1, newNo: i + 1 });
  lines.push(...raw);
  for (let i = 0; i < tail; i += 1) {
    const oldNo = a.length - tail + i + 1;
    const newNo = b.length - tail + i + 1;
    lines.push({ type: 'ctx', text: a[oldNo - 1]!, oldNo, newNo });
  }

  const adds = lines.filter((l) => l.type === 'add').length;
  const dels = lines.filter((l) => l.type === 'del').length;
  return { hunks: toHunks(lines, context), adds, dels };
}

function splitLines(text: string): string[] {
  if (text === '') return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n');
  if (normalized.endsWith('\n')) parts.pop();
  return parts;
}

function lcsDiff(a: string[], b: string[], oldStart: number, newStart: number): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) {
    return b.map((text, i) => ({ type: 'add' as const, text, newNo: newStart + i }));
  }
  if (m === 0) {
    return a.map((text, i) => ({ type: 'del' as const, text, oldNo: oldStart + i }));
  }
  if (n * m > MAX_CELLS) {
    // Very large change: show it as a block replacement.
    return [
      ...a.map((text, i) => ({ type: 'del' as const, text, oldNo: oldStart + i })),
      ...b.map((text, i) => ({ type: 'add' as const, text, newNo: newStart + i })),
    ];
  }

  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        a[i] === b[j]
          ? dp[(i + 1) * width + j + 1]! + 1
          : Math.max(dp[(i + 1) * width + j]!, dp[i * width + j + 1]!);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'ctx', text: a[i]!, oldNo: oldStart + i, newNo: newStart + j });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + j + 1]!) {
      out.push({ type: 'del', text: a[i]!, oldNo: oldStart + i });
      i += 1;
    } else {
      out.push({ type: 'add', text: b[j]!, newNo: newStart + j });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ type: 'del', text: a[i]!, oldNo: oldStart + i });
    i += 1;
  }
  while (j < m) {
    out.push({ type: 'add', text: b[j]!, newNo: newStart + j });
    j += 1;
  }
  return out;
}

function toHunks(lines: DiffLine[], context: number): DiffHunk[] {
  const changed = lines.map((line, index) => (line.type === 'ctx' ? -1 : index)).filter((i) => i >= 0);
  if (!changed.length) return [];

  const ranges: Array<[number, number]> = [];
  let start = Math.max(0, changed[0]! - context);
  let end = Math.min(lines.length - 1, changed[0]! + context);
  for (const index of changed.slice(1)) {
    if (index - context <= end + 1) {
      end = Math.min(lines.length - 1, index + context);
    } else {
      ranges.push([start, end]);
      start = Math.max(0, index - context);
      end = Math.min(lines.length - 1, index + context);
    }
  }
  ranges.push([start, end]);

  return ranges.map(([from, to]) => {
    const slice = lines.slice(from, to + 1);
    const firstCtx = slice.find((l) => l.oldNo !== undefined);
    const firstNew = slice.find((l) => l.newNo !== undefined);
    return {
      oldStart: firstCtx?.oldNo ?? 1,
      newStart: firstNew?.newNo ?? 1,
      lines: slice,
    };
  });
}

/** Number of lines that differ, without building hunks (cheap pre-check). */
export function isSameContent(a: string, b: string): boolean {
  return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
}
