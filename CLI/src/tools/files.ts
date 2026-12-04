/** Read, Write, Edit and MultiEdit. */
import { promises as fs } from 'node:fs';
import { backupContent } from '../core/backups.ts';
import { diffLines, isSameContent } from '../core/diff.ts';
import {
  countLines,
  displayPath,
  formatBytes,
  readTextFile,
  resolvePath,
  writeTextFile,
} from '../core/fsutil.ts';
import type { Tool, ToolResult } from './types.ts';

const READ_LINE_LIMIT = 2000;
const READ_MAX_LINES = 4000;

/** Editing requires the complete original, including for a reliable undo. */
async function readOriginal(target: string): Promise<string> {
  const file = await readTextFile(target);
  if (file.truncated) throw new Error('Cannot modify a partially read file. The complete original is required for backup.');
  return file.text;
}

function numbered(text: string, startLine: number): string {
  const lines = text.split('\n');
  const width = String(startLine + lines.length - 1).length;
  return lines.map((line, i) => `${String(startLine + i).padStart(width, ' ')}│${line}`).join('\n');
}

export const readTool: Tool<{ file_path: string; offset?: number; limit?: number }> = {
  name: 'Read',
  description:
    'Read a file from the filesystem. Returns the contents with line numbers, so you can reference exact lines. ' +
    'Use offset/limit for very large files. Always read a file before editing it.',
  category: 'read',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'Path to the file (absolute, or relative to the project root).' },
      offset: { type: 'number', description: '1-based line to start at. Defaults to 1.' },
      limit: { type: 'number', description: `Maximum number of lines to read (default ${READ_LINE_LIMIT}).` },
    },
    required: ['file_path'],
  },
  title: (input) => `Read ${input.file_path}`,
  async run(ctx, input): Promise<ToolResult> {
    for (const key of ['offset', 'limit'] as const) {
      const value = input[key];
      if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) {
        return { isError: true, output: `${key} must be a positive integer.`, summary: 'invalid pagination' };
      }
    }
    const target = resolvePath(ctx.cwd, input.file_path);
    const rel = displayPath(ctx.cwd, target);
    let stat;
    try {
      stat = await fs.stat(target);
    } catch {
      return {
        isError: true,
        output: `File not found: ${rel}\nUse Glob to search for the right path.`,
        summary: 'not found',
      };
    }
    if (stat.isDirectory()) {
      return {
        isError: true,
        output: `${rel} is a directory. Use the LS tool to list directories.`,
        summary: 'is a directory',
      };
    }
    if (stat.size === 0) {
      return { output: `(${rel} is empty)`, summary: 'empty file', display: { kind: 'read', file: rel, lines: 0 } };
    }
    if (/\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|exe|dll|woff2?|ttf)$/i.test(target)) {
      return {
        isError: true,
        output: `${rel} is a binary file (${formatBytes(stat.size)}); NexusCode reads text files only.`,
        summary: 'binary file',
      };
    }

    let file;
    try {
      file = await readTextFile(target);
    } catch (error) {
      return { isError: true, output: (error as Error).message, summary: 'read failed' };
    }

    const allLines = file.text.split('\n');
    const total = file.text.endsWith('\n') ? allLines.length - 1 : allLines.length;
    const offset = Math.max(1, Math.floor(input.offset ?? 1));
    const limit = Math.min(READ_MAX_LINES, Math.max(1, Math.floor(input.limit ?? READ_LINE_LIMIT)));
    if (offset > total) {
      return {
        output: file.truncated
          ? `${rel}: offset ${offset} is beyond the ${total} lines in the read window; content was truncated at ${formatBytes(file.bytes)}.`
          : `${rel}: offset ${offset} is beyond the end of the file (${total} lines).`,
        summary: '0 lines',
        display: { kind: 'read', file: rel, lines: 0, truncated: file.truncated },
      };
    }
    const from = offset;
    const sliceEnd = Math.min(total, from + limit - 1);
    const slice = allLines.slice(from - 1, sliceEnd).join('\n');
    const more = sliceEnd < total;

    const header = `${rel} (${countLines(file.text)} lines${file.bytes ? `, ${formatBytes(file.bytes)}` : ''})`;
    let output = `${header}\n${numbered(slice, from)}`;
    if (more) {
      output += `\n\n[showing lines ${from}-${sliceEnd} of ${total}; use offset=${sliceEnd + 1} to continue]`;
    }
    if (file.truncated) output += `\n[file truncated at ${formatBytes(file.bytes)}]`;
    return {
      output,
      summary: `${sliceEnd - from + 1} lines`,
      display: { kind: 'read', file: rel, lines: sliceEnd - from + 1, truncated: more || file.truncated },
    };
  },
};

export const writeTool: Tool<{ file_path: string; content: string }> = {
  name: 'Write',
  description:
    'Create a file or overwrite it completely. Parent directories are created automatically. ' +
    'Prefer Edit for changes to existing files; Write is for new files or full rewrites.',
  category: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'Path to write.' },
      content: { type: 'string', description: 'Full file contents. Include a trailing newline.' },
    },
    required: ['file_path', 'content'],
  },
  title: (input) => `Write ${input.file_path}`,
  async run(ctx, input): Promise<ToolResult> {
    const target = resolvePath(ctx.cwd, input.file_path);
    const rel = displayPath(ctx.cwd, target);
    let previous: string | null = null;
    try {
      previous = await readOriginal(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        return { isError: true, output: `Could not read ${rel}: ${(error as Error).message}`, summary: 'read failed' };
      }
    }
    if (previous !== null && isSameContent(previous, input.content)) {
      return { output: `${rel} already has that content; nothing changed.`, summary: 'no change' };
    }

    const backupPath = backupContent(ctx.sessionId, target, previous);
    try {
      await writeTextFile(target, input.content);
    } catch (error) {
      return { isError: true, output: `Could not write ${rel}: ${(error as Error).message}`, summary: 'write failed' };
    }
    ctx.recordEdit({ file: target, kind: previous === null ? 'create' : 'edit', backupPath });

    if (previous === null) {
      return {
        output: `Created ${rel} (${countLines(input.content)} lines).`,
        summary: `created · ${countLines(input.content)} lines`,
        display: {
          kind: 'diff',
          file: rel,
          adds: countLines(input.content),
          dels: 0,
          hunks: [],
          created: true,
        },
      };
    }

    const diff = diffLines(previous, input.content);
    return {
      output: `Updated ${rel}: +${diff.adds} -${diff.dels} (${countLines(input.content)} lines).`,
      summary: `+${diff.adds} -${diff.dels}`,
      display: { kind: 'diff', file: rel, adds: diff.adds, dels: diff.dels, hunks: diff.hunks },
    };
  },
};

interface EditInput {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

/** The file's dominant line ending, so an edit never rewrites every line. */
function detectEol(text: string): string {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length;
  return crlf > 0 && crlf * 2 >= lf ? '\r\n' : '\n';
}

/** Re-apply `eol` to the LF-normalised output of an edit. */
function withEol(text: string, eol: string): string {
  return eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

function applyEdits(
  original: string,
  edits: EditInput[],
  rel: string,
): { content: string; error?: string } {
  let content = original;
  for (const [index, edit] of edits.entries()) {
    const label = edits.length > 1 ? ` (edit ${index + 1})` : '';
    // Match and apply on LF text; callers restore the file's own line endings.
    const needle = edit.old_string.replace(/\r\n/g, '\n');
    const replacement = edit.new_string.replace(/\r\n/g, '\n');
    if (needle === '') {
      return { content, error: `old_string cannot be empty${label}; use Write to create a file.` };
    }
    if (needle === replacement) {
      return { content, error: `old_string and new_string are identical${label}.` };
    }
    const normalizedContent = content.replace(/\r\n/g, '\n');
    const occurrences = countOccurrences(normalizedContent, needle);
    if (occurrences === 0) {
      return {
        content,
        error:
          `old_string was not found in ${rel}${label}. Re-read the file and copy the exact text, ` +
          'including whitespace. Nothing was changed.',
      };
    }
    if (occurrences > 1 && !edit.replace_all) {
      return {
        content,
        error:
          `old_string matches ${occurrences} places in ${rel}${label}. Add more surrounding context ` +
          'or set replace_all: true. Nothing was changed.',
      };
    }
    content = edit.replace_all
      ? normalizedContent.split(needle).join(replacement)
      : replaceFirst(normalizedContent, needle, replacement);
  }
  return { content };
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

function replaceFirst(haystack: string, needle: string, replacement: string): string {
  const index = haystack.indexOf(needle);
  if (index === -1) return haystack;
  return haystack.slice(0, index) + replacement + haystack.slice(index + needle.length);
}

export const editTool: Tool<{ file_path: string; old_string: string; new_string: string; replace_all?: boolean }> = {
  name: 'Edit',
  description:
    'Replace an exact string in a file. old_string must match the file exactly (including indentation) and must be ' +
    'unique unless replace_all is true. Read the file first. Prefer several small edits over one huge replacement.',
  category: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'File to modify.' },
      old_string: { type: 'string', description: 'Exact text to replace, including whitespace.' },
      new_string: { type: 'string', description: 'Replacement text. Use an empty string to delete.' },
      replace_all: { type: 'boolean', description: 'Replace every occurrence. Default false.' },
    },
    required: ['file_path', 'old_string', 'new_string'],
  },
  title: (input) => `Edit ${input.file_path}`,
  async run(ctx, input): Promise<ToolResult> {
    const target = resolvePath(ctx.cwd, input.file_path);
    const rel = displayPath(ctx.cwd, target);
    let original: string;
    try {
      original = await readOriginal(target);
    } catch (error) {
      return {
        isError: true,
        output: `Could not read ${rel}: ${(error as Error).message}`,
        summary: 'read failed',
      };
    }
    const applied = applyEdits(original, [input], rel);
    if (applied.error) return { isError: true, output: applied.error, summary: 'not applied' };

    const backupPath = backupContent(ctx.sessionId, target, original);
    const next = withEol(applied.content, detectEol(original));
    await writeTextFile(target, next);
    ctx.recordEdit({ file: target, kind: 'edit', backupPath });

    const diff = diffLines(original, next);
    return {
      output: `Edited ${rel}: +${diff.adds} -${diff.dels}.`,
      summary: `+${diff.adds} -${diff.dels}`,
      display: { kind: 'diff', file: rel, adds: diff.adds, dels: diff.dels, hunks: diff.hunks },
    };
  },
};

export const multiEditTool: Tool<{ file_path: string; edits: EditInput[] }> = {
  name: 'MultiEdit',
  description:
    'Apply several exact-string edits to one file atomically. All edits are validated first; if any fails, ' +
    'nothing is written. Edits run in order on the result of the previous one.',
  category: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'File to modify.' },
      edits: {
        type: 'array',
        description: 'Edits to apply in order.',
        items: {
          type: 'object',
          properties: {
            old_string: { type: 'string' },
            new_string: { type: 'string' },
            replace_all: { type: 'boolean' },
          },
          required: ['old_string', 'new_string'],
        },
      },
    },
    required: ['file_path', 'edits'],
  },
  title: (input) => `Edit ${input.file_path} (${input.edits?.length ?? 0} changes)`,
  async run(ctx, input): Promise<ToolResult> {
    const target = resolvePath(ctx.cwd, input.file_path);
    const rel = displayPath(ctx.cwd, target);
    let original: string;
    try {
      original = await readOriginal(target);
    } catch (error) {
      return { isError: true, output: `Could not read ${rel}: ${(error as Error).message}`, summary: 'read failed' };
    }
    const edits = Array.isArray(input.edits) ? input.edits : [];
    if (!edits.length) return { isError: true, output: 'No edits provided.', summary: 'no edits' };

    const applied = applyEdits(original, edits, rel);
    if (applied.error) return { isError: true, output: applied.error, summary: 'not applied' };

    const backupPath = backupContent(ctx.sessionId, target, original);
    const next = withEol(applied.content, detectEol(original));
    await writeTextFile(target, next);
    ctx.recordEdit({ file: target, kind: 'edit', backupPath });

    const diff = diffLines(original, next);
    return {
      output: `Applied ${edits.length} edits to ${rel}: +${diff.adds} -${diff.dels}.`,
      summary: `${edits.length} edits · +${diff.adds} -${diff.dels}`,
      display: { kind: 'diff', file: rel, adds: diff.adds, dels: diff.dels, hunks: diff.hunks },
    };
  },
};
