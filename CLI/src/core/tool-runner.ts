/** Executes tool calls: permission gate, timing, error normalisation. */
import { dangerousCommand, evaluate, isSimpleShellCommand, suggestionFor, type PermissionDecision } from './permissions.ts';
import { runHooks } from './hooks.ts';
import type { Config, HookConfig } from './config.ts';
import type { ApprovalRequest, Decision, EditRecord, SubagentRequest, TodoItem, ToolResult } from '../tools/types.ts';
import type { ToolUseBlock } from './messages.ts';
import { getTool, permissionSubject, ruleSubject } from '../tools/index.ts';
import { canonicalPath, displayPath, relativePath, resolvePath } from './fsutil.ts';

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
  /** User-configured shell hooks run before and after the tool executes. */
  hooks?: HookConfig;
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

    const input = { ...(call.input ?? {}) };
    const subject = permissionSubject(tool, input, (p) => relativePath(options.cwd, resolvePath(options.cwd, p)));
    const ruleSubjectValue = ruleSubject(tool, input, (p) => relativePath(options.cwd, resolvePath(options.cwd, p)));
    const pathKey = ['Read', 'Write', 'Edit', 'MultiEdit'].includes(tool.name) ? 'file_path'
      : ['Glob', 'Grep', 'LS'].includes(tool.name) ? 'path' : undefined;
    let realSubject = ruleSubjectValue;
    let realTarget: string | undefined;
    if (pathKey) {
      try {
        const supplied = input[pathKey] ?? (pathKey === 'path' ? '.' : undefined);
        if (typeof supplied !== 'string') throw new Error('A file path is required.');
        realTarget = await canonicalPath(resolvePath(options.cwd, supplied));
        realSubject = relativePath(await canonicalPath(options.cwd), realTarget);
        input[pathKey] = realTarget;
      } catch (error) {
        return { call, denied: true, durationMs: Date.now() - started,
          result: { isError: true, output: `Cannot authorize path: ${(error as Error).message}`, summary: 'path denied' } };
      }
    }

    const request: ApprovalRequest = {
      tool: tool.name,
      subject: realSubject !== ruleSubjectValue ? `${subject} → ${realSubject}` : subject,
      rule: suggestionFor({ tool: tool.name, subject: ruleSubjectValue, category: tool.category }),
      reason: describeRisk(tool.name, input),
      danger: dangerLevel(tool.name, subject),
    };

    const allowRules = [...options.config.permissions.allow, ...(options.sessionAllow ?? [])];
    let decision = evaluate(
      { tool: tool.name, category: tool.category, readOnly: tool.readOnly, subject: ruleSubjectValue },
      options.permissionModeOverride ?? options.config.permissions.mode,
      allowRules,
      options.config.permissions.deny,
    );
    if (pathKey) {
      const realDecision = evaluate(
        { tool: tool.name, category: tool.category, readOnly: tool.readOnly, subject: realSubject },
        options.permissionModeOverride ?? options.config.permissions.mode,
        allowRules, options.config.permissions.deny,
      );
      // Both names must be authorized. Deny rules on either name always win.
      if (realDecision.action === 'deny' || (decision.action === 'allow' && realDecision.action === 'ask')) {
        decision = realDecision;
      }
    }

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
      if (answer === 'always' && (tool.name !== 'Bash' || isSimpleShellCommand(ruleSubjectValue))) {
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

    if (options.hooks?.PreToolUse?.length) {
      const pre = await runHooks(
        'PreToolUse',
        { event: 'PreToolUse', tool: tool.name, input, cwd: options.cwd, sessionId: options.sessionId },
        options.hooks,
        options.signal,
      );
      if (pre.blocked || options.signal.aborted) {
        return {
          call,
          denied: true,
          durationMs: Date.now() - started,
          result: {
            isError: true,
            output: options.signal.aborted ? 'Interrupted before the tool ran.' : `A PreToolUse hook blocked ${tool.name}: ${pre.reason}\nChange the call or ask the user how to proceed.`,
            summary: 'blocked by hook',
          },
        };
      }
    }

    try {
      if (realTarget && await canonicalPath(realTarget) !== realTarget) {
        return { call, denied: true, durationMs: Date.now() - started,
          result: { isError: true, output: 'The file destination changed after authorization. Retry for a new check.', summary: 'path changed' } };
      }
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
      if (options.hooks?.PostToolUse?.length) {
        const post = await runHooks(
          'PostToolUse',
          { event: 'PostToolUse', tool: tool.name, input, cwd: options.cwd, sessionId: options.sessionId, result: result.summary ?? '' },
          options.hooks,
          options.signal,
        );
        if (post.output.trim()) {
          result.output = `${result.output}\n\n<hook_output>\n${post.output}\n</hook_output>`;
        }
      }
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
    if (!isSimpleShellCommand(command)) {
      return `${danger ? `This command ${danger}. ` : ''}Shell syntax requires approval each time; "always" approves only this invocation.`;
    }
    return danger ? `This command ${danger}.` : 'Runs a command in your shell.';
  }
  if (tool === 'WebFetch') return 'Sends a request to an external site.';
  if (tool === 'Write') return 'Creates or replaces a file on disk.';
  if (tool === 'Edit' || tool === 'MultiEdit') return 'Changes a file on disk.';
  return '';
}

export { displayPath };
