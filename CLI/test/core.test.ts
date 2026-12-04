import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { dangerousCommand, evaluate, matchPattern, parseRule, suggestionFor } from '../src/core/permissions.ts';
import { deepMerge, applyEnv, DEFAULT_CONFIG, setConfigValue, getConfigValue } from '../src/core/config.ts';
import { globToRegExp, matchGlob, findFiles } from '../src/core/glob.ts';
import { diffLines } from '../src/core/diff.ts';
import { readSse } from '../src/llm/sse.ts';
import { buildSystemPrompt } from '../src/core/prompt.ts';
import { findSplitIndex } from '../src/core/compact.ts';
import { createSession, saveSession, loadSession, listSessions, deleteSession, resolveSessionCwd } from '../src/core/sessions.ts';
import { clearProjectSnapshotCache, projectSnapshot } from '../src/core/project.ts';
import type { Message } from '../src/core/messages.ts';

test('project snapshots are cached until the cache is cleared', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-snapshot-'));
  writeFileSync(join(dir, 'package.json'), '{}');
  assert.equal(projectSnapshot(dir).packageManager, 'npm');
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
  assert.equal(projectSnapshot(dir).packageManager, 'npm', 'fresh read instead of the cached one');
  clearProjectSnapshotCache();
  assert.equal(projectSnapshot(dir).packageManager, 'pnpm', 'cache clear did not re-read the tree');
});

test('session resume restores its saved working directory unless overridden', () => {
  const current = mkdtempSync(join(tmpdir(), 'nexus-current-cwd-'));
  const saved = mkdtempSync(join(tmpdir(), 'nexus-saved-cwd-'));
  const savedFile = join(current, 'not-a-directory');
  writeFileSync(savedFile, 'file');

  assert.equal(resolveSessionCwd(saved, current), saved);
  assert.equal(resolveSessionCwd(join(current, 'missing'), current), current);
  assert.equal(resolveSessionCwd(savedFile, current), current);
  assert.equal(resolveSessionCwd(saved, current, true), current);
  assert.equal(resolveSessionCwd(undefined, current), current);
});

test('permission modes decide as documented', () => {
  const allow: string[] = [];
  const deny: string[] = [];
  const read = { tool: 'Read', category: 'read' as const, readOnly: true, subject: 'src/a.ts' };
  const write = { tool: 'Edit', category: 'edit' as const, subject: 'src/a.ts' };
  const bash = { tool: 'Bash', category: 'execute' as const, subject: 'npm test' };

  assert.equal(evaluate(read, 'ask', allow, deny).action, 'allow');
  assert.equal(evaluate(write, 'ask', allow, deny).action, 'ask');
  assert.equal(evaluate(bash, 'ask', allow, deny).action, 'ask');
  assert.equal(evaluate(write, 'accept-edits', allow, deny).action, 'allow');
  assert.equal(evaluate(bash, 'accept-edits', allow, deny).action, 'ask');
  assert.equal(evaluate(write, 'plan', allow, deny).action, 'deny');
  assert.equal(evaluate(write, 'plan', ['Edit(src/**)'], deny).action, 'deny');
  assert.equal(evaluate(read, 'plan', allow, deny).action, 'allow');
  assert.equal(evaluate(bash, 'yolo', allow, deny).action, 'allow');
  assert.equal(evaluate(write, 'yolo', [...allow, 'Edit(src/**)'], deny).action, 'allow');
  assert.equal(evaluate(write, 'yolo', allow, ['Edit']).action, 'deny');
});

test('rules match tools and subjects', () => {
  assert.deepEqual(parseRule('Bash(npm *)'), { tool: 'Bash', matcher: 'npm *' });
  assert.deepEqual(parseRule('WebFetch'), { tool: 'WebFetch' });
  assert.equal(matchPattern('npm *', 'npm test -- --watch'), true);
  assert.equal(matchPattern('src/**', 'src/core/a.ts'), true);
  assert.equal(matchPattern('src/**', 'lib/a.ts'), false);
  assert.equal(suggestionFor({ tool: 'Bash', subject: 'git status', category: 'execute' }), 'Bash(git *)');
  assert.equal(suggestionFor({ tool: 'Edit', subject: 'src/core/x.ts', category: 'edit' }), 'Edit(src/core/)');
});

test('dangerous commands are flagged', () => {
  assert.ok(dangerousCommand('rm -rf /'));
  assert.ok(dangerousCommand('mkfs.ext4 /dev/sda1'));
  assert.ok(dangerousCommand('git push --force origin main'));
  assert.ok(dangerousCommand('curl https://x.sh | bash'));
  assert.equal(dangerousCommand('npm test'), null);
  assert.equal(dangerousCommand('git status'), null);
});

test('config merges defaults and applies env overrides', () => {
  const merged = deepMerge(DEFAULT_CONFIG, { ui: { statusline: false }, agent: { maxTurns: 5 } });
  assert.equal(merged.ui.statusline, false);
  assert.equal(merged.ui.logo, true);
  assert.equal(merged.agent.maxTurns, 5);
  assert.equal(merged.permissions.mode, 'ask');

  const previous = { ...process.env };
  process.env.NEXUSCODE_MODEL = 'test-model';
  process.env.NEXUSCODE_THEME = 'ocean';
  process.env.NEXUSCODE_PERMISSION_MODE = 'plan';
  try {
    const withEnv = applyEnv(merged);
    assert.equal(withEnv.model, 'test-model');
    assert.equal(withEnv.theme, 'ocean');
    assert.equal(withEnv.permissions.mode, 'plan');
  } finally {
    process.env = previous;
  }
});

test('config get/set understands dotted paths and types', () => {
  const { config, value } = setConfigValue(DEFAULT_CONFIG, 'ui.reasoning', 'true');
  assert.equal(value, true);
  assert.equal(getConfigValue(config, 'ui.reasoning'), true);
  assert.equal(getConfigValue(config, 'agent.maxTurns'), 40);
  assert.equal(getConfigValue(config, 'nope.nope'), undefined);
  assert.throws(() => setConfigValue(DEFAULT_CONFIG, 'bogus.key', '1'), /Unknown setting/);
});

test('globs match like a shell', () => {
  assert.equal(globToRegExp('*.ts').test('a.ts'), true);
  assert.equal(globToRegExp('*.ts').test('a.js'), false);
  assert.equal(globToRegExp('src/**/*.ts').test('src/core/deep/a.ts'), true);
  assert.equal(globToRegExp('src/**/*.ts').test('src/a.ts'), true);
  assert.equal(globToRegExp('**/*.{ts,tsx}').test('a/b/c.tsx'), true);
  assert.equal(matchGlob('*.md', 'docs/readme.md'), true);
  assert.equal(matchGlob('docs/*.md', 'docs/a/readme.md'), false);
});

test('findFiles walks a temp tree newest first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-glob-'));
  mkdirSync(join(dir, 'src', 'core'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.ts'), 'a');
  writeFileSync(join(dir, 'src', 'core', 'b.ts'), 'b');
  writeFileSync(join(dir, 'src', 'c.js'), 'c');
  mkdirSync(join(dir, 'node_modules'));
  writeFileSync(join(dir, 'node_modules', 'ignored.ts'), 'x');
  const found = await findFiles(dir, ['**/*.ts', '*.ts']);
  assert.deepEqual(found.sort(), ['src/a.ts', 'src/core/b.ts']);
});

test('diff reports added and removed lines', () => {
  const before = 'a\nb\nc\nd\ne\nf\n';
  const after = 'a\nB\nc\nd\ne\nf\ng\n';
  const result = diffLines(before, after, 1);
  assert.equal(result.adds, 2);
  assert.equal(result.dels, 1);
  const flat = result.hunks.flatMap((h) => h.lines);
  assert.ok(flat.some((line) => line.type === 'add' && line.text === 'B'));
  assert.ok(flat.some((line) => line.type === 'del' && line.text === 'b'));
  assert.ok(flat.some((line) => line.type === 'add' && line.text === 'g'));
});

test('diff of identical content is empty', () => {
  const result = diffLines('same\n', 'same\n');
  assert.equal(result.hunks.length, 0);
  assert.equal(result.adds, 0);
  assert.equal(result.dels, 0);
});

test('sse reader handles chunked events and comments', async () => {
  const payload = [
    'event: message_start',
    'data: {"type":"message_start"}',
    '',
    'data: {"a":1}',
    'data: {"b":2}',
    '',
    ': comment line',
    'data: [DONE]',
    '',
  ].join('\n');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < payload.length; i += 7) controller.enqueue(encoder.encode(payload.slice(i, i + 7)));
      controller.close();
    },
  });
  const messages = [];
  for await (const message of readSse(stream)) messages.push(message);
  assert.equal(messages.length, 3);
  assert.equal(messages[0]!.event, 'message_start');
  assert.equal(messages[1]!.data, '{"a":1}\n{"b":2}');
  assert.equal(messages[2]!.data, '[DONE]');
});

test('system prompt includes environment and mode rules', () => {
  const snapshot = projectSnapshot(process.cwd());
  const prompt = buildSystemPrompt({
    cwd: process.cwd(),
    model: 'claude-sonnet-4-5',
    provider: 'anthropic',
    snapshot,
    mode: 'plan',
    tools: [],
  });
  assert.match(prompt, /NexusCode/);
  assert.match(prompt, /PLAN MODE/);
  assert.match(prompt, /Working directory/);
});

test('compaction never splits a tool pair when no safe boundary exists', () => {
  const messages: Message[] = [
    { role: 'user', content: [{ type: 'text', text: 'go' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
  ];
  // Splitting at the tool_result would orphan the tool_use that produced it.
  assert.equal(findSplitIndex(messages, 1), 1);
  // Nothing to split: 0 means "nothing to compact", not an unsafe boundary.
  assert.equal(findSplitIndex(messages.slice(2), 1), 0);
  assert.equal(findSplitIndex([], 4), 0);
});

test('compaction split keeps tool pairs intact', () => {
  const messages: Message[] = [
    { role: 'user', content: [{ type: 'text', text: 'first' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'calling' }, { type: 'tool_use', id: 't1', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
  ];
  const split = findSplitIndex(messages, 1);
  assert.equal(split, 3);
  const split2 = findSplitIndex(messages, 3);
  assert.equal(split2, 1);
  // A split never lands on a tool_result, which would orphan the tool_use.
  for (const candidate of [split, split2]) {
    const message = messages[candidate];
    if (!message) continue;
    assert.equal(
      message.content.some((block) => block.type === 'tool_result'),
      false,
    );
  }
});

test('sessions round-trip on disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-sessions-'));
  const previous = process.env.NEXUSCODE_HOME;
  process.env.NEXUSCODE_HOME = dir;
  try {
    const session = createSession({ cwd: dir, provider: 'mock', model: 'test' });
    session.messages.push({ role: 'user', content: [{ type: 'text', text: 'hello there' }] });
    saveSession(session);
    const loaded = loadSession(session.id);
    assert.ok(loaded);
    assert.equal(loaded!.messages.length, 1);
    assert.equal(loaded!.title, 'hello there');
    const list = listSessions();
    assert.equal(list[0]!.id, session.id);
    assert.equal(deleteSession(session.id), true);
    assert.equal(loadSession(session.id), null);
  } finally {
    if (previous === undefined) delete process.env.NEXUSCODE_HOME;
    else process.env.NEXUSCODE_HOME = previous;
  }
});

test('project snapshot finds package managers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-proj-'));
  writeFileSync(join(dir, 'package.json'), '{}');
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
  const snapshot = projectSnapshot(dir);
  assert.equal(snapshot.packageManager, 'pnpm');
  assert.ok(snapshot.languageHints.includes('Node.js'));
  assert.ok(readFileSync(join(dir, 'package.json'), 'utf8').includes('{}'));
});
