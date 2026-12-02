import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DEFAULT_CONFIG, type PermissionMode } from '../src/core/config.ts';
import { evaluate } from '../src/core/permissions.ts';
import { createToolExecutor } from '../src/core/tool-runner.ts';

process.env.NEXUSCODE_HOME = mkdtempSync(join(tmpdir(), 'nexus-security-state-'));

for (const command of [
  'echo SAFE && echo SECOND', 'echo SAFE; echo SECOND', 'echo SAFE | echo SECOND',
  'echo SAFE\necho SECOND', 'echo SAFE\recho SECOND', 'echo SAFE > output.txt',
  'echo $(echo SECOND)', 'echo `echo SECOND`', 'echo %AUDIT_COMMAND%',
  'echo !AUDIT_COMMAND!', 'echo SAFE & echo SECOND', 'echo "$(echo SECOND)"',
  'echo SAFE^&echo SECOND', 'echo SAFE\\\necho SECOND',
]) {
  test(`shell syntax cannot inherit an allow rule: ${JSON.stringify(command)}`, () => {
    for (const mode of ['ask', 'accept-edits'] as const) {
      assert.equal(evaluate({ tool: 'Bash', category: 'execute', subject: command }, mode, ['Bash(echo *)'], []).action, 'ask');
    }
  });
}

test('simple shell rules still work and plan/deny retain precedence', () => {
  const command = { tool: 'Bash', category: 'execute' as const, subject: 'git status --short' };
  assert.equal(evaluate(command, 'ask', ['Bash(git *)'], []).action, 'allow');
  assert.equal(evaluate(command, 'plan', ['Bash'], []).action, 'deny');
  assert.equal(evaluate(command, 'yolo', [], ['Bash']).action, 'deny');
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-security-'));
  mkdirSync(join(dir, 'protected'));
  writeFileSync(join(dir, 'protected', 'example.txt'), 'original');
  symlinkSync(join(dir, 'protected'), join(dir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  return dir;
}

function executor(dir: string, deny: string[], allow: string[] = [], mode: PermissionMode = 'ask') {
  const config = structuredClone(DEFAULT_CONFIG);
  config.permissions = { mode, allow, deny };
  let prompts = 0;
  const run = createToolExecutor({
    cwd: dir, home: dir, sessionId: 'security-test', config,
    signal: new AbortController().signal,
    ask: async () => { prompts++; return 'deny'; },
    recordEdit: () => {}, setTodos: () => {}, getTodos: () => [],
  });
  return { run, prompts: () => prompts };
}

test('a compound shell command asks before executing despite a simple allow rule', async () => {
  const dir = fixture();
  const { run, prompts } = executor(dir, [], ['Bash(echo SAFE)']);
  const result = await run({ type: 'tool_use', id: 'shell', name: 'Bash', input: { command: 'echo SAFE && echo SECOND' } });
  assert.equal(prompts(), 1);
  assert.equal(result.denied, true);
  assert.equal(result.result.summary, 'denied by user');
});

for (const name of ['Read', 'Write', 'Edit', 'MultiEdit', 'Grep', 'Glob', 'LS']) {
  test(`${name} applies deny rules to the real destination of directory links`, async () => {
    const dir = fixture();
    const { run, prompts } = executor(dir, [`${name}(protected)`, `${name}(protected/**)`], [name]);
    const input = ['Read', 'Write', 'Edit', 'MultiEdit'].includes(name)
      ? { file_path: 'alias/example.txt', content: 'changed', old_string: 'original', new_string: 'changed', edits: [{ old_string: 'original', new_string: 'changed' }] }
      : { path: 'alias', pattern: '*' };
    const result = await run({ type: 'tool_use', id: name, name, input });
    assert.equal(result.denied, true);
    assert.equal(prompts(), 0);
    assert.equal(readFileSync(join(dir, 'protected', 'example.txt'), 'utf8'), 'original');
  });
}

test('Write checks the real ancestor of a file that does not exist yet', async () => {
  const dir = fixture();
  const { run } = executor(dir, ['Write(protected/**)'], ['Write']);
  const result = await run({ type: 'tool_use', id: 'new', name: 'Write', input: { file_path: 'alias/nested/new.txt', content: 'changed' } });
  assert.equal(result.denied, true);
  assert.equal(existsSync(join(dir, 'protected', 'nested', 'new.txt')), false);
});

test('an allowed alias cannot silently authorize edits outside the allowed destination', async () => {
  const dir = fixture();
  const { run, prompts } = executor(dir, [], ['Write(alias/**)']);
  const result = await run({ type: 'tool_use', id: 'alias', name: 'Write', input: { file_path: 'alias/example.txt', content: 'changed' } });
  assert.equal(prompts(), 1);
  assert.equal(result.denied, true);
  assert.equal(readFileSync(join(dir, 'protected', 'example.txt'), 'utf8'), 'original');
});

test('deny rules on the supplied alias are preserved', async () => {
  const dir = fixture();
  const { run } = executor(dir, ['Read(alias/**)']);
  assert.equal((await run({ type: 'tool_use', id: 'alias', name: 'Read', input: { file_path: 'alias/example.txt' } })).denied, true);
});

test('ordinary reads through links and new files still work when authorized', async () => {
  const dir = fixture();
  const { run } = executor(dir, [], ['Write(new/**)']);
  const read = await run({ type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'alias/example.txt' } });
  assert.equal(read.denied, false);
  assert.match(read.result.output, /original/);
  const write = await run({ type: 'tool_use', id: 'write', name: 'Write', input: { file_path: 'new/nested/file.txt', content: 'new content' } });
  assert.equal(write.denied, false);
  assert.equal(readFileSync(join(dir, 'new', 'nested', 'file.txt'), 'utf8'), 'new content');
});

test('dangling directory links fail closed before creating files', async () => {
  const dir = fixture();
  symlinkSync(join(dir, 'missing'), join(dir, 'dangling'), process.platform === 'win32' ? 'junction' : 'dir');
  const { run } = executor(dir, [], ['Write']);
  const result = await run({ type: 'tool_use', id: 'dangling', name: 'Write', input: { file_path: 'dangling/new.txt', content: 'new content' } });
  assert.equal(result.denied, true);
  assert.equal(existsSync(join(dir, 'missing', 'new.txt')), false);
});

test('a destination replaced with a link during approval is not written', async () => {
  const dir = fixture();
  mkdirSync(join(dir, 'other'));
  writeFileSync(join(dir, 'other', 'example.txt'), 'do not change');
  const run = createToolExecutor({
    cwd: dir, home: dir, sessionId: 'changed-target', config: structuredClone(DEFAULT_CONFIG),
    signal: new AbortController().signal,
    ask: async () => {
      renameSync(join(dir, 'protected'), join(dir, 'original-directory'));
      symlinkSync(join(dir, 'other'), join(dir, 'protected'), process.platform === 'win32' ? 'junction' : 'dir');
      return 'allow';
    },
    recordEdit: () => {}, setTodos: () => {}, getTodos: () => [],
  });
  const result = await run({ type: 'tool_use', id: 'changed', name: 'Write', input: { file_path: 'protected/example.txt', content: 'changed' } });
  assert.equal(result.denied, true);
  assert.equal(readFileSync(join(dir, 'other', 'example.txt'), 'utf8'), 'do not change');
});

test('always approval for shell syntax applies once and never creates a broad rule', async () => {
  const dir = fixture();
  const sessionAllow: string[] = [];
  let prompts = 0;
  const run = createToolExecutor({
    cwd: dir, home: dir, sessionId: 'compound', config: structuredClone(DEFAULT_CONFIG), sessionAllow,
    signal: new AbortController().signal,
    ask: async () => { prompts++; return 'always'; },
    recordEdit: () => {}, setTodos: () => {}, getTodos: () => [],
  });
  for (let i = 0; i < 2; i++) {
    const result = await run({ type: 'tool_use', id: String(i), name: 'Bash', input: { command: 'echo SAFE && echo SECOND' } });
    assert.equal(result.denied, false);
    assert.equal(result.result.isError, false);
  }
  assert.equal(prompts, 2);
  assert.deepEqual(sessionAllow, []);
});
