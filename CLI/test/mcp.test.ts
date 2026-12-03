import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { McpServer, loadMcpServers } from '../src/mcp/client.ts';
import { DEFAULT_CONFIG } from '../src/core/config.ts';

/**
 * A fake MCP server speaking line-delimited JSON-RPC over stdio.
 * mode=crash exits when a tool is called; mode=slow never answers.
 */
const SERVER_SOURCE = `
import { createInterface } from 'node:readline';

const mode = process.argv[2] ?? 'normal';
const readline = createInterface({ input: process.stdin });

readline.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return;
  const send = (payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...payload }) + '\\n');
  if (message.method === 'initialize') {
    send({ result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } } });
  } else if (message.method === 'tools/list') {
    send({ result: { tools: [
      { name: 'search-docs', description: 'Search the docs', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } },
      { name: 'echo text!', description: '', inputSchema: { type: 'object', properties: {} } },
    ] } });
  } else if (message.method === 'tools/call') {
    if (mode === 'crash') process.exit(3);
    if (mode === 'slow') return;
    send({ result: { content: [
      { type: 'text', text: 'first line' },
      { type: 'resource', resource: { uri: 'file:///docs/a.md' } },
      { type: 'image', data: 'abc' },
    ] } });
  } else {
    send({ error: { code: -32601, message: 'method not found' } });
  }
});
`;

function writeServer(mode = 'normal'): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-mcp-'));
  const file = join(dir, 'server.mjs');
  writeFileSync(file, SERVER_SOURCE, 'utf8');
  return `${file} ${mode}`;
}

/**
 * The client spawns through a shell on Windows and joins command+args without
 * quoting, so the executable must be a bare PATH name (process.execPath may
 * contain spaces). The script path and mode travel as arguments.
 */
function serverCommand(mode = 'normal'): { command: string; args: string[] } {
  const spec = writeServer(mode).split(' ');
  const script = spec.slice(0, -1).join(' ');
  return { command: 'node', args: [script, spec[spec.length - 1]!] };
}

test('connect initializes the session and lists tools with safe names', async () => {
  const client = new McpServer('fake-server', serverCommand());
  try {
    await client.connect();
    assert.deepEqual(client.tools.map((tool) => tool.name), [
      'mcp__fake_server__search_docs',
      'mcp__fake_server__echo_text_',
    ]);
    assert.equal(client.tools[0]!.server, 'fake-server');
    assert.equal(client.tools[0]!.description, 'Search the docs');
    const schema = client.rawSchemas.get('mcp__fake_server__search_docs');
    assert.deepEqual(schema.inputSchema.required, ['q']);
  } finally {
    client.close();
  }
});

test('callTool renders text and non-text content items', async () => {
  const client = new McpServer('fake', serverCommand());
  try {
    await client.connect();
    const result = await client.callTool('search-docs', { q: 'x' });
    assert.equal(result.isError, false);
    assert.equal(result.output, 'first line\n[resource file:///docs/a.md]\n[image]');
  } finally {
    client.close();
  }
});

test('a server that exits fails pending calls instead of waiting for the timeout', async () => {
  const client = new McpServer('fake', serverCommand('crash'));
  try {
    await client.connect();
    const started = Date.now();
    await assert.rejects(client.callTool('search-docs', { q: 'x' }), /exited with code 3/);
    assert.ok(Date.now() - started < 5000, 'the call should fail fast, not after the 20s timeout');
  } finally {
    client.close();
  }
});

test('writing after the server died reports an error instead of crashing', async () => {
  const client = new McpServer('fake', serverCommand('crash'));
  try {
    await client.connect();
    await assert.rejects(client.callTool('search-docs', { q: 'x' }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const started = Date.now();
    await assert.rejects(client.callTool('echo text!', {}), /MCP fake|EPIPE|not running/);
    assert.ok(Date.now() - started < 5000, 'a dead server must be detected without waiting for the timeout');
  } finally {
    client.close();
  }
});

test('close rejects a pending request and stops the child', async () => {
  const client = new McpServer('fake', serverCommand('slow'));
  await client.connect();
  const pending = client.callTool('search-docs', { q: 'x' });
  client.close();
  await assert.rejects(pending, /closed|not running/);
});

test('loadMcpServers exposes only enabled servers and warns instead of throwing', async () => {
  const warnings: string[] = [];
  const bundle = await loadMcpServers(
    {
      ...DEFAULT_CONFIG,
      mcpServers: {
        docs: serverCommand(),
        disabled: { ...serverCommand(), enabled: false },
        broken: { command: 'node', args: ['--this-flag-does-not-exist'] },
      },
    },
    (message) => warnings.push(message),
  );
  try {
    assert.deepEqual(bundle.servers, [{ name: 'docs', toolCount: 2 }]);
    assert.equal(bundle.infos.length, 2);
    assert.equal(bundle.tools.length, 2);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /MCP server "broken" unavailable/);

    const tool = bundle.tools[0]!;
    assert.equal(tool.category, 'execute');
    assert.equal(tool.inputSchema.type, 'object');
    assert.deepEqual(tool.inputSchema.required, ['q']);
    const result = await tool.run({} as any, { q: 'x' });
    assert.equal(result.isError, false);
    assert.equal(result.summary, 'docs:search-docs');
    assert.match(result.output, /first line/);
  } finally {
    bundle.close();
  }
});
