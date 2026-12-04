import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  clearAgentFileCache,
  findAgentFile,
  loadAgentFiles,
  normalizeAgentName,
  restrictToolSchemas,
} from '../src/core/agent-files.ts';
import { listValue, parseFrontmatter } from '../src/core/frontmatter.ts';
import {
  MAX_CHECKPOINTS,
  addCheckpoint,
  checkpointsBefore,
  planRewind,
  truncateAt,
  type Checkpoint,
} from '../src/core/checkpoints.ts';
import { buildSystemPrompt } from '../src/core/prompt.ts';
import { createSession, loadSession, saveSession } from '../src/core/sessions.ts';
import { paths } from '../src/core/paths.ts';
import { clearProjectSnapshotCache, projectSnapshot } from '../src/core/project.ts';
import { rewindCommand } from '../src/commands/rewind.ts';
import { taskTool } from '../src/tools/subagent.ts';
import { DEFAULT_CONFIG } from '../src/core/config.ts';
import type { CommandHost } from '../src/cli/host.ts';
import type { SubagentRequest } from '../src/tools/types.ts';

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

test('frontmatter and list values are parsed once for commands and agents', () => {
  const { meta, body } = parseFrontmatter('---\nname: reviewer\ntools: [Read, Grep]\n---\nReview it.\n');
  assert.equal(meta['name'], 'reviewer');
  assert.equal(body, 'Review it.\n');
  assert.deepEqual(listValue('[Read, Grep]'), ['Read', 'Grep']);
  assert.deepEqual(listValue('Read, Grep,Glob'), ['Read', 'Grep', 'Glob']);
  assert.deepEqual(listValue(undefined), []);
});

test('agent files load from project and user dirs with their tools and model', () => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-home-'));
  const cwd = mkdtempSync(join(tmpdir(), 'nexus-project-'));
  mkdirSync(join(cwd, '.nexuscode', 'agents'), { recursive: true });
  mkdirSync(join(home, 'agents'), { recursive: true });
  writeFileSync(
    join(cwd, '.nexuscode', 'agents', 'reviewer.md'),
    '---\ndescription: Reviews diffs\ntools: Read, Grep\nmodel: cheap-model\n---\nYou review diffs.\n',
  );
  writeFileSync(join(cwd, '.nexuscode', 'agents', '_draft.md'), '---\n---\nignored\n');
  writeFileSync(join(home, 'agents', 'daily.md'), '---\nname: daily\ndescription: Daily summary\n---\nSummarise.\n');
  writeFileSync(join(home, 'agents', 'reviewer.md'), '---\ndescription: Shadowed\n---\nLate.\n');
  clearAgentFileCache();

  withHome(home, () => {
    const agents = loadAgentFiles(cwd);
    assert.deepEqual(agents.map((agent) => agent.name).sort(), ['daily', 'reviewer']);
    const reviewer = agents.find((agent) => agent.name === 'reviewer')!;
    assert.equal(reviewer.source, 'project');
    assert.equal(reviewer.description, 'Reviews diffs');
    assert.deepEqual(reviewer.tools, ['Read', 'Grep']);
    assert.equal(reviewer.model, 'cheap-model');
    assert.equal(reviewer.body, 'You review diffs.');
    assert.equal(findAgentFile(cwd, 'DAILY')?.source, 'user');
    assert.equal(findAgentFile(cwd, 'missing'), undefined);
  });
  clearAgentFileCache();
  assert.equal(normalizeAgentName('My Agent', 'x'), 'my-agent');
  assert.equal(normalizeAgentName('', 'ok-name'), 'ok-name');
  assert.equal(normalizeAgentName('bad/name', 'x'), null);
});

test("an agent's tool allow-list restrains the subagent without breaking it", () => {
  const tools = [{ name: 'Read' }, { name: 'Grep' }, { name: 'Bash' }];
  const agent = {
    name: 'reviewer', description: 'x', tools: ['read', 'grep'], body: '', path: 'x', source: 'project' as const,
  };
  assert.deepEqual(restrictToolSchemas(tools, agent).map((tool) => tool.name), ['Read', 'Grep']);
  assert.deepEqual(restrictToolSchemas(tools, undefined), tools);
  assert.deepEqual(restrictToolSchemas(tools, { ...agent, tools: [] }), tools, 'no list keeps every tool');
  assert.deepEqual(restrictToolSchemas(tools, { ...agent, tools: ['Nope'] }), [], 'unknown names grant no tools');
});

test('the system prompt lists the file-defined subagents', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-prompt-'));
  clearProjectSnapshotCache();
  const prompt = buildSystemPrompt({
    cwd: dir,
    model: 'test',
    provider: 'anthropic',
    snapshot: projectSnapshot(dir),
    mode: 'ask',
    tools: [],
    agents: [
      { name: 'reviewer', description: 'Reviews diffs', tools: [], body: '', path: 'x', source: 'project' },
    ],
  });
  assert.match(prompt, /# Subagents/);
  assert.match(prompt, /`reviewer` \(project\) — Reviews diffs/);
});

test('Task forwards a named agent to the subagent runner', async () => {
  let captured: SubagentRequest | null = null;
  const result = await taskTool.run(
    {
      cwd: process.cwd(),
      home: process.cwd(),
      signal: new AbortController().signal,
      sessionId: 'test',
      config: DEFAULT_CONFIG,
      approve: async () => 'allow',
      recordEdit: () => {},
      setTodos: () => {},
      getTodos: () => [],
      runSubagent: async (request) => {
        captured = request;
        return { output: 'report', summary: 'done' };
      },
    },
    { description: 'Review the diff', prompt: 'Look for bugs', subagent_type: 'reviewer' },
  );
  assert.equal(result.isError, undefined);
  assert.equal(captured!.agent, 'reviewer');
  assert.equal(captured!.description, 'Review the diff');
});

test('checkpoints accumulate, dedupe and stay bounded', () => {
  let list: Checkpoint[] = [];
  for (let turn = 1; turn <= MAX_CHECKPOINTS + 4; turn += 1) {
    list = addCheckpoint(list, { turn, index: (turn - 1) * 2, label: `turn ${turn}`, at: turn });
  }
  assert.equal(list.length, MAX_CHECKPOINTS);
  assert.equal(list.at(-1)!.turn, MAX_CHECKPOINTS + 4);

  // A new turn at an earlier index drops everything from that point on.
  const short: Checkpoint[] = [0, 2, 4, 6].map((index) => ({ turn: index + 1, index, label: `i${index}`, at: 1 }));
  const trimmed = addCheckpoint(short, { turn: 99, index: 4, label: 'again', at: 99 });
  assert.deepEqual(trimmed.map((item) => item.index), [0, 2, 4]);
});

test('rewind refuses instead of guessing', () => {
  assert.equal(planRewind([], 10, 1).ok, false);
  const list: Checkpoint[] = [
    { turn: 1, index: 0, label: 'first', at: 1 },
    { turn: 2, index: 4, label: 'second', at: 2 },
  ];
  assert.match((planRewind(list, 10, 0) as { reason: string }).reason, /between 1 and 2/);
  assert.match((planRewind(list, 10, 3) as { reason: string }).reason, /between 1 and 2/);
  assert.match((planRewind(list, 10, 1.5) as { reason: string }).reason, /between 1 and 2/);
  assert.equal(planRewind(list, 4, 2).ok, false, 'already at that point');
  assert.equal(planRewind(list, 3, 2).ok, false, 'checkpoint beyond the transcript');

  const plan = planRewind(list, 10, 2);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.removed, 6);
  assert.deepEqual(truncateAt([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], plan.checkpoint), [1, 2, 3, 4]);
  assert.deepEqual(checkpointsBefore(list, plan.checkpoint).map((item) => item.turn), [1]);
});

test('sessions keep checkpoints and tolerate malformed entries', () => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-home-'));
  withHome(home, () => {
    const session = createSession({ cwd: home, provider: 'mock', model: 'test' });
    session.checkpoints = [{ turn: 1, index: 0, label: 'hi', at: Date.now() }];
    saveSession(session);

    const loaded = loadSession(session.id)!;
    assert.equal(loaded.checkpoints.length, 1);
    assert.equal(loaded.checkpoints[0]!.label, 'hi');

    const raw = JSON.parse(readFileSync(paths.session(session.id), 'utf8'));
    raw.checkpoints = [
      { turn: 1, index: 0, label: 'good', at: 1 },
      { turn: 'nope', index: 0, label: 'bad', at: 1 },
      { index: 2 },
    ];
    writeFileSync(paths.session(session.id), JSON.stringify(raw));
    const tolerant = loadSession(session.id)!;
    assert.deepEqual(tolerant.checkpoints.map((item) => item.label), ['good']);

    delete raw.checkpoints;
    writeFileSync(paths.session(session.id), JSON.stringify(raw));
    assert.deepEqual(loadSession(session.id)!.checkpoints, [], 'older sessions still load');
  });
});

test('/rewind lists points, refuses when empty and truncates through the host', async () => {
  const out: string[] = [];
  const host = (points: Checkpoint[], onRewind?: (n: number) => void) =>
    ({
      ui: {
        columns: 90,
        blank() {},
        hint: (line: string) => out.push(line),
        line: (line: string) => out.push(line),
        success: (line: string) => out.push(`OK ${line}`),
        error: (line: string) => out.push(`ERR ${line}`),
      },
      checkpoints: () => points,
      rewindTo: (position: number) => {
        onRewind?.(position);
        return position === 1
          ? { ok: true, message: 'Rewound to before turn 1 · removed 2 messages.' }
          : { ok: false, message: 'Pick a turn between 1 and 1.' };
      },
    }) as unknown as CommandHost;

  out.length = 0;
  await rewindCommand.run(host([]), []);
  assert.match(out.join('\n'), /ERR Nothing to rewind/);

  out.length = 0;
  const points: Checkpoint[] = [{ turn: 1, index: 0, label: 'primeira pergunta', at: Date.now() }];
  await rewindCommand.run(host(points), []);
  assert.match(out.join('\n'), /primeira pergunta/);
  assert.match(out.join('\n'), /\/rewind <n>/);

  out.length = 0;
  let called = 0;
  await rewindCommand.run(host(points, (n) => { called = n; }), ['1']);
  assert.equal(called, 1);
  assert.match(out.join('\n'), /OK Rewound to before turn 1/);

  out.length = 0;
  let refused = 0;
  await rewindCommand.run(host(points, () => { refused += 1; }), ['2']);
  assert.equal(refused, 1);
  assert.match(out.join('\n'), /ERR Pick a turn/);

  out.length = 0;
  let invalid = 0;
  await rewindCommand.run(host(points, () => { invalid += 1; }), ['abc']);
  assert.equal(invalid, 0);
  assert.match(out.join('\n'), /not a turn number/);
});
