/** Tool contract shared by the agent loop, permissions and the UI. */
import type { Config } from '../core/config.ts';

export interface TodoItem {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
}

export interface DiffLine {
  type: 'add' | 'del' | 'ctx';
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface DiffHunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface SubagentRequest {
  description: string;
  prompt: string;
  kind?: 'explore' | 'general';
  /** Name of a file-defined agent (`.nexuscode/agents/*.md`). */
  agent?: string;
}

export interface SubagentDisplay {
  kind: 'subagent';
  description: string;
  agentKind: 'explore' | 'general';
  turns: number;
  toolCalls: number;
  tokens: number;
  /** First lines of the subagent report, shown under the summary. */
  preview?: string[];
}

export type ToolDisplay =
  | { kind: 'diff'; file: string; adds: number; dels: number; hunks: DiffHunk[]; created?: boolean }
  | {
      kind: 'command';
      command: string;
      exitCode: number | null;
      durationMs: number;
      timedOut?: boolean;
      /** First lines of output, shown under the tool card. */
      lines?: string[];
      /** Output lines not included in `lines`. */
      more?: number;
    }
  | { kind: 'read'; file: string; lines: number; truncated?: boolean }
  | { kind: 'search'; pattern: string; matches: number; files: number }
  | { kind: 'todo'; items: TodoItem[] }
  | { kind: 'text'; lines: string[] }
  | SubagentDisplay
  | { kind: 'none' };

export interface ToolResult {
  /** Text returned to the model. */
  output: string;
  isError?: boolean;
  display?: ToolDisplay;
  /** Short line shown in the transcript, e.g. "12 lines" or "exit 0". */
  summary?: string;
}

export interface ApprovalRequest {
  tool: string;
  /** What exactly is being approved: a path or a shell command. */
  subject: string;
  /** Rule that "always allow" would add, e.g. `Bash(npm *)`. */
  rule?: string;
  reason?: string;
  danger?: 'low' | 'medium' | 'high';
}

export type Decision = 'allow' | 'always' | 'deny';

export interface EditRecord {
  file: string;
  kind: 'create' | 'edit';
  backupPath?: string;
}

export interface ToolContext {
  cwd: string;
  home: string;
  signal: AbortSignal;
  sessionId: string;
  config: Config;
  approve(request: ApprovalRequest): Promise<Decision>;
  onProgress?(message: string): void;
  recordEdit(edit: EditRecord): void;
  setTodos(items: TodoItem[]): void;
  getTodos(): TodoItem[];
  /** Launch a subagent (injected by the app; absent in bare contexts). */
  runSubagent?(request: SubagentRequest): Promise<ToolResult>;
  /** 0 = main agent, 1 = first-level subagent. */
  subagentDepth?: number;
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface Tool<I extends Record<string, unknown> = Record<string, unknown>> {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  category: 'read' | 'edit' | 'execute' | 'net' | 'meta';
  /** Read-only tools never need approval. */
  readOnly?: boolean;
  /** One-line description of what is about to happen (spinner + logs). */
  title(input: I): string;
  run(ctx: ToolContext, input: I): Promise<ToolResult>;
}

export function resultText(result: ToolResult, max = 30_000): string {
  if (result.output.length <= max) return result.output;
  const head = Math.floor(max * 0.75);
  const tail = max - head;
  return `${result.output.slice(0, head)}\n… [truncated ${result.output.length - max} characters] …\n${result.output.slice(-tail)}`;
}
