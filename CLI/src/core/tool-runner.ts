/** Executes tool calls: permission gate, timing, error normalisation. */
import { dangerousCommand, evaluate, suggestionFor, type PermissionDecision } from './permissions.ts';
import type { Config } from './config.ts';
import type { ApprovalRequest, Decision, EditRecord, SubagentRequest, TodoItem, ToolResult } from '../tools/types.ts';
import type { ToolUseBlock } from './messages.ts';
import { getTool, permissionSubject, ruleSubject } from '../tools/index.ts';
import { displayPath, relativePath, resolvePath } from './fsutil.ts';

export interface ToolRunnerOptions {
  cwd: string;
  home: string;
  sessionId: string;
  config: Config;
  signal: AbortSignal;
  /** Rules granted with "always" during this session (not persisted). */
  sessionAllow?: string[];
  ask(request: ApprovalRequest): Promise<Decision>;
  onAlways?: (rule: string) => void;
  recordEdit(edit: EditRecord): void;
  setTodos(items: TodoItem[]): void;
  getTodos(): TodoItem[];
  onProgress?(message: string): void;
  runSubagent?(request: SubagentRequest): Promise<ToolResult>;
  subagentDepth?: number;
  /** Force a permission mode for this executor (read-only subagents use "plan"). */
  permissionModeOverride?: Config['permissions']['mode'];
}

export interface ExecutedTool {
  call: ToolUseBlock;
  result: ToolResult;
  durationMs: number;
  denied: boolean;
  decision?: PermissionDecision;
}

export type ToolExecutor = (call: ToolUseBlock) => Promise<ExecutedTool>;

export function createToolExecutor(options: ToolRunnerOptions): ToolExecutor {
  return async (call: ToolUseBlock): Promise<ExecutedTool> => {
    const started = Date.now();
    const tool = getTool(call.name);
    if (!tool) {
      return {
        call,
        durationMs: 0,
        denied: false,
        result: {
          isError: true,
          output:
            `Unknown tool "${call.name}". Available tools: ` +
            `Read, Write, Edit, MultiEdit, Bash, Glob, Grep, LS, WebFetch, TodoWrite.`,
          summary: 'unknown tool',
        },
      };
    }

    const input = call.input ?? {};
    const subject = permissionSubject(tool, input, (p) => relativePath(options.cwd, resolvePath(options.cwd, p)));
    const ruleSubjectValue = ruleSubject(tool, input, (p) => relativePath(options.cwd, resolvePath(options.cwd, p)));

    const request: ApprovalRequest = {
      tool: tool.name,
      subject,
      rule: suggestionFor({ tool: tool.name, subject: ruleSubjectValue, category: tool.category }),
      reason: describeRisk(tool.name, input),
      danger: dangerLevel(tool.name, subject),
    };

    const allowRules = [...options.config.permissions.allow, ...(options.sessionAllow ?? [])];
    const decision = evaluate(
      { tool: tool.name, category: tool.category, readOnly: tool.readOnly, subject: ruleSubjectValue },
      options.permissionModeOverride ?? options.config.permissions.mode,
      allowRules,
      options.config.permissions.deny,
    );

    if (decision.action === 'deny') {
      return {
        call,
        denied: true,
        durationMs: Date.now() - started,
        decision,
        result: {
          isError: true,
          output:
            `Permission denied for ${tool.name}${subject ? ` (${subject})` : ''}: ${decision.reason ?? 'blocked'}.\n` +
            'Do not retry the same call. Explain what you need and ask the user how to proceed.',
          summary: 'denied',
        },
      };
    }

    if (decision.action === 'ask') {
      const answer = await options.ask(request);
      if (answer === 'deny') {
        return {
          call,
          denied: true,
          durationMs: Date.now() - started,
          decision,
          result: {
            isError: true,
            output:
              `The user denied ${tool.name}${subject ? ` (${subject})` : ''}.\n` +
              'Do not retry it. Adjust your approach or ask the user what they prefer.',
            summary: 'denied by user',
          },
        };
      }
      if (answer === 'always') {
        const rule = request.rule ?? tool.name;
        options.sessionAllow?.push(rule);
        options.onAlways?.(rule);
      }
    }

    if (options.signal.aborted) {
      return {
        call,
        denied: false,
        durationMs: Date.now() - started,
        result: { isError: true, output: 'Interrupted before the tool ran.', summary: 'interrupted' },
      };
    }

    try {
      const result = await tool.run(
        {
          cwd: options.cwd,
          home: options.home,
          signal: options.signal,
          sessionId: options.sessionId,
          config: options.config,
          approve: async (req) => (await options.ask(req)) === 'deny' ? 'deny' : 'allow',
          onProgress: options.onProgress,
          recordEdit: options.recordEdit,
          setTodos: options.setTodos,
          getTodos: options.getTodos,
          ...(options.runSubagent ? { runSubagent: options.runSubagent } : {}),
          ...(options.subagentDepth !== undefined ? { subagentDepth: options.subagentDepth } : {}),
        },
        input,
      );
      return { call, result, durationMs: Date.now() - started, denied: false, decision };
    } catch (error) {
      const message = (error as Error).message ?? String(error);
      return {
        call,
        denied: false,
        durationMs: Date.now() - started,
        result: {
          isError: true,
          output: `${tool.name} threw an error: ${message}`,
          summary: 'error',
        },
      };
    }
  };
}

function dangerLevel(tool: string, subject: string): 'low' | 'medium' | 'high' {
  if (tool === 'Bash') {
    if (dangerousCommand(subject)) return 'high';
    return 'medium';
  }
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit') return 'low';
  if (tool === 'WebFetch') return 'low';
  return 'low';
}

function describeRisk(tool: string, input: Record<string, unknown>): string {
  if (tool === 'Bash') {
    const command = String(input.command ?? '');
    const danger = dangerousCommand(command);
    return danger ? `This command ${danger}.` : 'Runs a command in your shell.';
  }
  if (tool === 'WebFetch') return 'Sends a request to an external site.';
  if (tool === 'Write') return 'Creates or replaces a file on disk.';
  if (tool === 'Edit' || tool === 'MultiEdit') return 'Changes a file on disk.';
  return '';
}

export { displayPath };
