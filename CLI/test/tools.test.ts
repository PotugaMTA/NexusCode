import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readTool, writeTool, editTool, multiEditTool } from '../src/tools/files.ts';
import { bashTool, runCommand, detectShell, commandPreview } from '../src/tools/bash.ts';
import { globTool, grepTool, lsTool } from '../src/tools/search.ts';
import { todoWriteTool } from '../src/tools/todo.ts';
import { DEFAULT_CONFIG, type Config } from '../src/core/config.ts';
import { backupContent, listBackups, undoLast } from '../src/core/backups.ts';
import { MAX_READ_BYTES } from '../src/core/fsutil.ts';
import type { EditRecord, TodoItem, ToolContext } from '../src/tools/types.ts';

// Keep test backups out of the developer's real ~/.nexuscode directory.
process.env.NEXUSCODE_HOME = mkdtempSync(join(tmpdir(), 'nexus-home-'));

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-tools-'));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.ts'), 'export const a = 1;\nexport const b = 2;\n');
  writeFileSync(join(dir, 'README.md'), '# demo\n');
  return dir;
}

function context(cwd: string, overrides: Partial<ToolContext> = {}): ToolContext {
  const todos: TodoItem[] = [];
  const edits: EditRecord[] = [];
  const config: Config = { ...DEFAULT_CONFIG, permissions: { mode: 'yolo', allow: [], deny: [] } };
  return {
    cwd,
    home: tmpdir(),
    signal: new AbortController().signal,
    sessionId: 'test-session',
    config,
    approve: async () => 'allow',
    recordEdit: (edit) => edits.push(edit),
    setTodos: (items) => {
      todos.splice(0, todos.length, ...items);
    },
    getTodos: () => todos,
    ...overrides,
  };
}

test('editing a CRLF file keeps its line endings', async () => {
  const dir = workspace();
  const file = join(dir, 'crlf.txt');
  writeFileSync(file, 'alpha\r\nbeta\r\ngamma\r\n');
  const result = await editTool.run(context(dir), { file_path: 'crlf.txt', old_string: 'beta', new_string: 'BETA' });
  assert.equal(result.isError, undefined);
  assert.equal(readFileSync(file, 'utf8'), 'alpha\r\nBETA\r\ngamma\r\n');
  // One line changed: the whole file was not rewritten by the edit.
  assert.equal(result.summary, '+1 -1');
});

test('multi-edit matches and inserts CRLF without rewriting the file', async () => {
  const dir = workspace();
  const file = join(dir, 'crlf.ts');
  writeFileSync(file, 'one\r\ntwo\r\n');
  const result = await multiEditTool.run(context(dir), {
    file_path: 'crlf.ts',
    edits: [
      { old_string: 'one\r\n', new_string: 'ONE\r\n' },
      { old_string: 'two', new_string: 'TWO' },
    ],
  });
  assert.equal(result.isError, undefined, result.output);
  assert.equal(readFileSync(file, 'utf8'), 'ONE\r\nTWO\r\n');
});

test('a timeout below the minimum is reported with the enforced limit', async () => {
  const dir = workspace();
  const result = await bashTool.run(context(dir), { command: 'node -e "setTimeout(() => {}, 4000)"', timeout: 150 });
  assert.equal(result.isError, true);
  assert.match(result.output, /timed out after 1\.0s/);
});

test('read returns line numbers and honours offset', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await readTool.run(ctx, { file_path: 'src/a.ts' });
  assert.equal(result.isError, undefined);
  assert.match(result.output, /export const a = 1;/);
  assert.match(result.output, /1│/);
  assert.equal(result.summary, '2 lines');

  const offset = await readTool.run(ctx, { file_path: 'src/a.ts', offset: 2, limit: 1 });
  assert.match(offset.output, /2│export const b = 2;/);
  assert.doesNotMatch(offset.output, /1│/);
});

test('read reports missing files and directories', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const missing = await readTool.run(ctx, { file_path: 'nope.ts' });
  assert.equal(missing.isError, true);
  assert.match(missing.output, /not found/i);
  const directory = await readTool.run(ctx, { file_path: 'src' });
  assert.equal(directory.isError, true);
  assert.match(directory.output, /directory/i);
});

test('Read reports the end of a file without repeating its last line', async () => {
  const dir = workspace();
  const result = await readTool.run(context(dir), { file_path: 'src/a.ts', offset: 3 });
  assert.equal(result.summary, '0 lines');
  assert.match(result.output, /beyond.*2 lines/i);
  assert.doesNotMatch(result.output, /export const b/);
});

test('Read rejects invalid pagination instead of producing misleading line numbers', async () => {
  const dir = workspace();
  for (const value of [0, -1, 1.5, NaN, Infinity]) {
    for (const key of ['offset', 'limit']) {
      const result = await readTool.run(context(dir), { file_path: 'src/a.ts', [key]: value });
      assert.equal(result.isError, true, `${key}=${value}`);
      assert.match(result.output, /positive integer/);
    }
  }
});

test('write creates a file and backs up nothing', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await writeTool.run(ctx, { file_path: 'src/new.ts', content: 'hello\n' });
  assert.match(result.summary ?? '', /created/);
  assert.equal(readFileSync(join(dir, 'src', 'new.ts'), 'utf8'), 'hello\n');
});

test('write of identical content is a no-op', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const first = await writeTool.run(ctx, { file_path: 'src/x.ts', content: 'same\n' });
  assert.match(first.summary ?? '', /created/);
  const second = await writeTool.run(ctx, { file_path: 'src/x.ts', content: 'same\n' });
  assert.match(second.summary ?? '', /no change/);
});

for (const name of ['Write', 'Edit', 'MultiEdit'] as const) {
  test(`${name} refuses a partial read without changing the file or creating a backup`, async () => {
    const dir = workspace();
    const file = join(dir, 'large.txt');
    const original = 'start\n' + 'x'.repeat(MAX_READ_BYTES) + '\nimportant tail';
    writeFileSync(file, original);
    const ctx = context(dir, { sessionId: `large-${name}` });
    const result = name === 'Write'
      ? await writeTool.run(ctx, { file_path: file, content: 'replacement' })
      : name === 'Edit'
        ? await editTool.run(ctx, { file_path: file, old_string: 'start', new_string: 'changed' })
        : await multiEditTool.run(ctx, { file_path: file, edits: [{ old_string: 'start', new_string: 'changed' }] });
    assert.equal(result.isError, true);
    assert.match(result.output, /complete|partial|truncat/i);
    assert.equal(readFileSync(file, 'utf8'), original);
    assert.deepEqual(listBackups(ctx.sessionId), []);
  });
}

test('Write preserves binary files when it cannot read them as text', async () => {
  const dir = workspace();
  const file = join(dir, 'binary.dat');
  const original = Buffer.from([1, 0, 255, 2]);
  writeFileSync(file, original);
  const ctx = context(dir, { sessionId: 'binary-write' });
  const result = await writeTool.run(ctx, { file_path: file, content: 'replacement' });
  assert.equal(result.isError, true);
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(listBackups(ctx.sessionId), []);
});

test('edit replaces a unique string and produces a diff', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await editTool.run(ctx, {
    file_path: 'src/a.ts',
    old_string: 'export const b = 2;',
    new_string: 'export const b = 3;',
  });
  assert.equal(result.isError, undefined);
  assert.equal(readFileSync(join(dir, 'src', 'a.ts'), 'utf8').includes('b = 3'), true);
  assert.equal(result.display?.kind, 'diff');
});

test('edit refuses ambiguous matches', async () => {
  const dir = workspace();
  writeFileSync(join(dir, 'dup.txt'), 'value\nvalue\n');
  const ctx = context(dir);
  const result = await editTool.run(ctx, { file_path: 'dup.txt', old_string: 'value', new_string: 'other' });
  assert.equal(result.isError, true);
  assert.match(result.output, /matches 2 places/);
  assert.equal(readFileSync(join(dir, 'dup.txt'), 'utf8'), 'value\nvalue\n');

  const all = await editTool.run(ctx, {
    file_path: 'dup.txt',
    old_string: 'value',
    new_string: 'other',
    replace_all: true,
  });
  assert.equal(all.isError, undefined);
  assert.equal(readFileSync(join(dir, 'dup.txt'), 'utf8'), 'other\nother\n');
});

test('edit reports a missing match without writing', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const before = readFileSync(join(dir, 'src', 'a.ts'), 'utf8');
  const result = await editTool.run(ctx, { file_path: 'src/a.ts', old_string: 'not there', new_string: 'x' });
  assert.equal(result.isError, true);
  assert.match(result.output, /not found/i);
  assert.equal(readFileSync(join(dir, 'src', 'a.ts'), 'utf8'), before);
});

test('multiedit applies several changes atomically', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await multiEditTool.run(ctx, {
    file_path: 'src/a.ts',
    edits: [
      { old_string: 'a = 1', new_string: 'a = 10' },
      { old_string: 'b = 2', new_string: 'b = 20' },
    ],
  });
  assert.equal(result.isError, undefined);
  const text = readFileSync(join(dir, 'src', 'a.ts'), 'utf8');
  assert.match(text, /a = 10/);
  assert.match(text, /b = 20/);
});

test('multiedit rejects a batch when one edit fails', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const before = readFileSync(join(dir, 'src', 'a.ts'), 'utf8');
  const result = await multiEditTool.run(ctx, {
    file_path: 'src/a.ts',
    edits: [
      { old_string: 'a = 1', new_string: 'a = 10' },
      { old_string: 'missing', new_string: 'x' },
    ],
  });
  assert.equal(result.isError, true);
  assert.equal(readFileSync(join(dir, 'src', 'a.ts'), 'utf8'), before);
});

test('backups can undo the last edit', async () => {
  const dir = workspace();
  const file = join(dir, 'src', 'a.ts');
  const original = readFileSync(file, 'utf8');
  backupContent('undo-session', file, original);
  writeFileSync(file, 'changed\n');
  const undo = undoLast('undo-session');
  assert.ok(undo);
  assert.equal(undo!.restored, true);
  assert.equal(readFileSync(file, 'utf8'), original);
});

test('shell detection returns a usable spec', () => {
  const shell = detectShell();
  assert.ok(shell.file.length > 0);
  assert.ok(Array.isArray(shell.args));
});

test('bash runs a command and captures stdout', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await bashTool.run(ctx, { command: 'node -e "console.log(1 + 1)"' });
  assert.equal(result.isError, false);
  assert.match(result.output, /stdout:\n2/);
  assert.match(result.summary ?? '', /exit 0/);
});

test('bash results carry output lines for the transcript card', async () => {
  const dir = workspace();
  const result = await bashTool.run(context(dir), { command: 'node -e "console.log(\'visible-in-card\')"' });
  const display = result.display;
  assert.equal(display?.kind, 'command');
  assert.ok(display && display.kind === 'command');
  assert.ok(display.kind === 'command' && display.lines?.includes('visible-in-card'));
});

test('command output preview keeps the head and counts the rest', () => {
  const preview = commandPreview('one\ntwo\nthree\n', '', 2);
  assert.deepEqual(preview.lines, ['one', 'two']);
  assert.equal(preview.more, 1);
  assert.deepEqual(commandPreview('', '', 8), { lines: [], more: 0 });
});

test('bash reports a non-zero exit code', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await bashTool.run(ctx, { command: 'node -e "process.exit(3)"' });
  assert.equal(result.isError, true);
  assert.match(result.output, /exit code: 3/);
});

test('bash times out long commands', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await bashTool.run(ctx, {
    command: 'node -e "setTimeout(() => {}, 4000)"',
    timeout: 600,
  });
  assert.equal(result.isError, true);
  assert.match(result.output, /timed out/i);
});

test('runCommand respects the abort signal', async () => {
  const dir = workspace();
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const result = await runCommand('node -e "setTimeout(() => {}, 4000)"', {
    cwd: dir,
    signal: controller.signal,
  });
  assert.equal(result.aborted, true);
});

test('glob and grep find code', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const globbed = await globTool.run(ctx, { pattern: '**/*.ts' });
  assert.match(globbed.output, /src\/a\.ts/);

  const grepped = await grepTool.run(ctx, { pattern: 'export const b', glob: '*.ts' });
  assert.equal(grepped.isError, undefined);
  assert.match(grepped.output, /src\/a\.ts:2/);
  assert.match(grepped.summary ?? '', /1 match/);

  const none = await grepTool.run(ctx, { pattern: 'zzz-not-here' });
  assert.match(none.summary ?? '', /no matches/);
});

test('grep rejects invalid regular expressions', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await grepTool.run(ctx, { pattern: '[' });
  assert.equal(result.isError, true);
  assert.match(result.output, /Invalid regular expression/);
});

test('ls lists a tree', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await lsTool.run(ctx, { path: '.', depth: 2 });
  assert.match(result.output, /src\//);
  assert.match(result.output, /README\.md/);
});

test('todowrite stores the plan', async () => {
  const dir = workspace();
  const ctx = context(dir);
  const result = await todoWriteTool.run(ctx, {
    todos: [
      { content: 'read code', status: 'completed' },
      { content: 'write test', status: 'in_progress' },
      { content: 'ship', status: 'pending' },
    ],
  });
  assert.match(result.summary ?? '', /1\/3/);
  assert.equal(ctx.getTodos().length, 3);
});
