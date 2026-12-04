import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  clearCustomCommandCache,
  commandNameFor,
  expandCommand,
  loadCustomCommands,
  parseCommandMarkdown,
  splitCommandArgs,
} from '../src/commands/custom.ts';
import { appendMemoryNote, memoryEntries, projectMemoryPath } from '../src/core/memory.ts';
import { hookMatcherMatches, runHooks } from '../src/core/hooks.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { buildSystemPrompt } from '../src/core/prompt.ts';
import { clearProjectSnapshotCache, projectSnapshot } from '../src/core/project.ts';

function withHome<T>(home: string, run: () => T): T {
  const previous = process.env.NEXUSCODE_HOME;
  process.env.NEXUSCODE_HOME = home;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.NEXUSCODE_HOME;
    else process.env.NEXUSCODE_HOME = previous;
  }
}

test('command files keep frontmatter out of the prompt body', () => {
  const parsed = parseCommandMarkdown('---\ndescription: Review the diff\nargument-hint: [path]\n---\nReview $ARGUMENTS now.\n');
  assert.equal(parsed.meta['description'], 'Review the diff');
  assert.equal(parsed.meta['argument-hint'], '[path]');
  assert.equal(parsed.body, 'Review $ARGUMENTS now.\n');

  const plain = parseCommandMarkdown('Just instructions.');
  assert.deepEqual(plain.meta, {});
  assert.equal(plain.body, 'Just instructions.');
});

test('command names come from the path and stay typeable', () => {
  assert.equal(commandNameFor('review.md'), 'review');
  assert.equal(commandNameFor('git/commit.md'), 'git:commit');
  assert.equal(commandNameFor('My Command.md'), null, 'spaces are not valid in a command name');
  assert.equal(commandNameFor('.hidden.md'), null);
});

test('arguments expand into the body and are appended as a fallback', () => {
  assert.equal(expandCommand('Review $ARGUMENTS', 'src/a.ts'), 'Review src/a.ts');
  assert.equal(expandCommand('Review $ARGUMENTS', 'literal $1'), 'Review literal $1');
  assert.equal(expandCommand('Fix $1 in $2', '"src/a b.ts" src'), 'Fix src/a b.ts in src');
  assert.equal(expandCommand('Run tests', 'only auth'), 'Run tests\n\nonly auth');
  assert.deepEqual(splitCommandArgs(`a "b c" 'd e'`), ['a', 'b c', 'd e']);
});

test('project and user commands are discovered, nearest name winning', () => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-home-'));
  const cwd = mkdtempSync(join(tmpdir(), 'nexus-project-'));
  mkdirSync(join(cwd, '.nexuscode', 'commands', 'git'), { recursive: true });
  mkdirSync(join(home, 'commands'), { recursive: true });
  writeFileSync(join(cwd, '.nexuscode', 'commands', 'review.md'), '---\ndescription: Review\n---\nReview $ARGUMENTS\n');
  writeFileSync(join(cwd, '.nexuscode', 'commands', 'git', 'commit.md'), '---\ndescription: Commit\n---\nWrite a commit\n');
  writeFileSync(join(home, 'commands', 'daily.md'), '---\ndescription: Daily\n---\nSummarise today\n');
  writeFileSync(join(home, 'commands', 'review.md'), '---\ndescription: Shadowed\n---\nLate\n');
  clearCustomCommandCache();

  withHome(home, () => {
    const commands = loadCustomCommands(cwd);
    const names = commands.map((command) => command.name).sort();
    assert.deepEqual(names, ['daily', 'git:commit', 'review']);
    assert.equal(commands.find((command) => command.name === 'review')!.source, 'project');
    assert.equal(commands.find((command) => command.name === 'daily')!.source, 'user');
    assert.equal(commands.find((command) => command.name === 'review')!.description, 'Review');
  });
  clearCustomCommandCache();
});

test('memory notes create and extend NEXUSCODE.md', () => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-home-'));
  const cwd = mkdtempSync(join(tmpdir(), 'nexus-project-'));

  withHome(home, () => {
    const file = appendMemoryNote(cwd, 'Always use pnpm.');
    assert.equal(file, projectMemoryPath(cwd));
    appendMemoryNote(cwd, 'Never force-push.');
    const content = readFileSync(file, 'utf8');
    assert.match(content, /# nexus-project-/);
    assert.match(content, /- Always use pnpm\./);
    assert.match(content, /- Never force-push\./);

    writeFileSync(join(home, 'NEXUSCODE.md'), '# Global\nBe concise.\n');
    clearProjectSnapshotCache();
    const entries = memoryEntries(cwd);
    assert.equal(entries.filter((entry) => entry.global).length, 1);
    assert.ok(entries.some((entry) => entry.path === file && entry.lines >= 3));

    const prompt = buildSystemPrompt({
      cwd,
      model: 'test',
      provider: 'anthropic',
      snapshot: projectSnapshot(cwd),
      mode: 'ask',
      tools: [],
    });
    assert.match(prompt, /Always use pnpm/);
    assert.match(prompt, /Be concise/);
  });
});

test('hook matchers accept regexes and match everything by default', () => {
  assert.equal(hookMatcherMatches(undefined, 'Bash'), true);
  assert.equal(hookMatcherMatches('*', 'Bash'), true);
  assert.equal(hookMatcherMatches('Edit|Write', 'Write'), true);
  assert.equal(hookMatcherMatches('Edit|Write', 'Bash'), false);
  assert.equal(hookMatcherMatches('(', 'Bash'), false);
});

test('hooks receive the tool payload and can block with exit code 2', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-hooks-'));
  const echo = join(dir, 'echo.mjs');
  const block = join(dir, 'block.mjs');
  writeFileSync(
    echo,
    "let body='';process.stdin.on('data',(chunk)=>body+=chunk);process.stdin.on('end',()=>{process.stdout.write('tool='+JSON.parse(body).tool);});\n",
  );
  writeFileSync(block, "process.stderr.write('no writes today');process.exit(2);\n");
  const run = (script: string) => `"${process.execPath}" "${script}"`;

  const payload = { event: 'PreToolUse' as const, tool: 'Bash', cwd: dir, input: { command: 'ls' } };
  const echoed = await runHooks('PreToolUse', payload, { PreToolUse: [{ matcher: 'Bash', command: run(echo) }] });
  assert.equal(echoed.blocked, false);
  assert.equal(echoed.ran, 1);
  assert.match(echoed.output, /tool=Bash/);

  const skipped = await runHooks('PreToolUse', payload, { PreToolUse: [{ matcher: 'Read', command: run(echo) }] });
  assert.equal(skipped.ran, 0);

  const blocked = await runHooks('PostToolUse', { ...payload, event: 'PostToolUse' }, {
    PostToolUse: [{ command: run(block) }],
  });
  assert.equal(blocked.blocked, true);
  assert.match(blocked.reason ?? '', /no writes today/);

  const none = await runHooks('UserPromptSubmit', { event: 'UserPromptSubmit', cwd: dir, prompt: 'hi' }, undefined);
  assert.deepEqual(none, { blocked: false, output: '', ran: 0 });
});

test('cancelling a hook stops its shell child before delayed side effects', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-hook-abort-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(dir, 'slow.mjs');
  const ready = join(dir, 'ready');
  const late = join(dir, 'late');
  writeFileSync(script, `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(ready)},'ready');setTimeout(()=>writeFileSync(${JSON.stringify(late)},'bad'),2000);`);
  const controller = new AbortController();
  const pending = runHooks('PreToolUse', { event: 'PreToolUse', cwd: dir },
    { PreToolUse: [{ command: `"${process.execPath}" "${script}"` }] }, controller.signal);
  try {
    const deadline = Date.now() + 10000;
    while (!existsSync(ready) && Date.now() < deadline) await delay(20);
    assert.ok(existsSync(ready), 'hook child started');
  } finally { controller.abort(); }
  await pending;
  await delay(2300);
  assert.equal(existsSync(late), false);
});
