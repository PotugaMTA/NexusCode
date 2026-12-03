/**
 * Minimal MCP (Model Context Protocol) client over stdio.
 *
 * Speaks JSON-RPC 2.0 line-delimited messages: initialize, tools/list,
 * tools/call. Enough to plug any MCP server into NexusCode.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Config, McpServerConfig } from '../core/config.ts';
import { truncateText } from '../core/messages.ts';
import type { Tool } from '../tools/types.ts';
import { BRAND } from '../ui/brand.ts';

export interface McpToolInfo {
  server: string;
  name: string;
  description: string;
}

export interface McpCallResult {
  output: string;
  isError: boolean;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: any;
  error?: { code: number; message: string; data?: unknown };
}

const PROTOCOL_VERSION = '2024-11-05';
const REQUEST_TIMEOUT = 20_000;

export class McpServer {
  readonly name: string;
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private buffer = '';
  private stderrTail = '';
  private exited = false;
  tools: McpToolInfo[] = [];

  private config: McpServerConfig;

  constructor(name: string, config: McpServerConfig) {
    this.name = name;
    this.config = config;
  }

  async connect(): Promise<void> {
    this.exited = false;
    const command = this.config.command;
    const args = this.config.args ?? [];
    this.child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(this.config.env ?? {}), NEXUSCODE: '1' },
      windowsHide: true,
      shell: process.platform === 'win32',
    }) as ChildProcessWithoutNullStreams;

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    // A server that dies mid-write would otherwise raise an unhandled stream
    // error; treat it as a failed connection and release pending calls.
    this.child.stdin.on('error', (error) => {
      this.failAll(new Error(`MCP ${this.name}: ${error.message}`));
    });
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    this.child.on('error', (error) => this.failAll(new Error(`MCP ${this.name}: ${error.message}`)));
    this.child.on('exit', (code, signal) => {
      // Fail in-flight calls immediately: waiting for the 20s request timeout
      // on a process that is already gone only hangs the turn.
      const how = signal ? `signal ${signal}` : `code ${code}`;
      this.exited = true;
      this.failAll(new Error(`MCP ${this.name} exited with ${how}. ${this.stderrTail.slice(-400)}`.trim()));
    });

    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { roots: {}, sampling: {} },
      clientInfo: { name: 'nexuscode', version: BRAND.version },
    });
    this.notify('notifications/initialized', {});

    const listed = await this.request('tools/list', {});
    const tools: any[] = listed?.tools ?? [];
    this.tools = tools.map((tool) => ({
      server: this.name,
      name: sanitizeToolName(this.name, tool.name),
      description: String(tool.description ?? ''),
    }));
    this.rawSchemas = new Map(tools.map((tool) => [sanitizeToolName(this.name, tool.name), tool]));
  }

  rawSchemas = new Map<string, any>();

  async callTool(tool: string, args: Record<string, unknown>): Promise<McpCallResult> {
    const result = await this.request('tools/call', { name: tool, arguments: args });
    const content: any[] = result?.content ?? [];
    const text = content
      .map((item) => (item.type === 'text' ? item.text : item.type === 'resource' ? `[resource ${item.resource?.uri ?? ''}]` : `[${item.type}]`))
      .join('\n');
    return {
      output: truncateText(text || '(no output)', 30_000),
      isError: Boolean(result?.isError),
    };
  }

  close(): void {
    this.failAll(new Error('MCP connection closed'));
    try {
      this.child?.kill();
    } catch {
      /* ignore */
    }
    this.child = null;
  }

  private request(method: string, params: unknown): Promise<any> {
    if (!this.child) return Promise.reject(new Error(`MCP ${this.name} is not running`));
    // Writing to the stdin of a dead child neither throws nor emits 'error', so
    // without this check the call would sit until the request timeout.
    if (this.exited || this.child.stdin.destroyed || !this.child.stdin.writable) {
      return Promise.reject(new Error(`MCP ${this.name} is not running`));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP ${this.name} timed out on ${method}`));
      }, REQUEST_TIMEOUT);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.child!.stdin.write(`${payload}\n`);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error as Error);
      }
    });
  }

  private notify(method: string, params: unknown): void {
    if (!this.child) return;
    try {
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    } catch {
      /* ignore */
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      const index = this.buffer.indexOf('\n');
      if (index === -1) break;
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message: JsonRpcResponse;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.id === undefined) continue;
      const entry = this.pending.get(Number(message.id));
      if (!entry) continue;
      this.pending.delete(Number(message.id));
      if (message.error) entry.reject(new Error(`MCP ${this.name}: ${message.error.message}`));
      else entry.resolve(message.result);
    }
  }

  private failAll(error: Error): void {
    for (const [id, entry] of this.pending) {
      this.pending.delete(id);
      entry.reject(error);
    }
  }
}

function sanitizeToolName(server: string, tool: string): string {
  const clean = (value: string) => value.replace(/[^A-Za-z0-9_]/g, '_');
  return `mcp__${clean(server)}__${clean(tool)}`;
}

export interface McpBundle {
  tools: Tool<any>[];
  infos: McpToolInfo[];
  servers: Array<{ name: string; toolCount: number }>;
  close(): void;
}

/** Connect every enabled server in config. Failures are reported, not fatal. */
export async function loadMcpServers(
  config: Config,
  onWarning?: (message: string) => void,
): Promise<McpBundle> {
  const tools: Tool<any>[] = [];
  const infos: McpToolInfo[] = [];
  const servers: Array<{ name: string; toolCount: number }> = [];
  const clients: McpServer[] = [];

  for (const [name, serverConfig] of Object.entries(config.mcpServers ?? {})) {
    if (serverConfig.enabled === false) continue;
    const client = new McpServer(name, serverConfig);
    try {
      await client.connect();
      clients.push(client);
      servers.push({ name, toolCount: client.tools.length });
      for (const info of client.tools) {
        infos.push(info);
        const original = client.rawSchemas.get(info.name)?.name ?? info.name;
        const schema = client.rawSchemas.get(info.name)?.inputSchema ?? { type: 'object', properties: {} };
        tools.push({
          name: info.name,
          description: `[${name}] ${info.description || original}`,
          inputSchema: {
            type: 'object',
            properties: (schema.properties ?? {}) as Record<string, unknown>,
            ...(schema.required ? { required: schema.required as string[] } : {}),
          },
          category: 'execute',
          title: (input: Record<string, unknown>) => `${name}:${original} ${JSON.stringify(input).slice(0, 40)}`,
          run: async (_ctx, input) => {
            const result = await client.callTool(original, input);
            return {
              output: result.output,
              isError: result.isError,
              summary: `${name}:${original}`,
            };
          },
        });
      }
    } catch (error) {
      onWarning?.(`MCP server "${name}" unavailable: ${(error as Error).message}`);
      client.close();
    }
  }

  return {
    tools,
    infos,
    servers,
    close: () => clients.forEach((client) => client.close()),
  };
}
