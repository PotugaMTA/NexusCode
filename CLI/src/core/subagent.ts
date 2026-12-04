/**
 * Subagents: a scoped agent loop with its own context, used by the Task tool.
 * The parent only sees the final report, so exploration stays out of the main
 * conversation.
 */
import { runAgent, type AgentEvent } from './agent.ts';
import { userMessage, type Message } from './messages.ts';
import type { LlmProvider, ToolSchema } from '../llm/types.ts';
import type { ToolExecutor } from './tool-runner.ts';
import type { SubagentRequest, ToolResult } from '../tools/types.ts';

export interface SubagentOptions {
  provider: LlmProvider;
  model: string;
  /** Parent system prompt; the subagent preamble is appended. */
  system: string;
  tools: ToolSchema[];
  executeTool: ToolExecutor;
  signal: AbortSignal;
  maxTurns: number;
  maxTokens?: number;
  temperature?: number | null;
  onEvent?: (event: AgentEvent) => void;
}

export interface SubagentResult {
  output: string;
  turns: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  stopReason: string;
  error?: string;
}

const MAX_OUTPUT = 20_000;

export function buildSubagentSystem(baseSystem: string, kind: 'explore' | 'general'): string {
  const mode =
    kind === 'explore'
      ? 'You are in READ-ONLY exploration mode: use Read, Glob, Grep and LS. Do not edit files or run commands that change state.'
      : 'You may edit files and run commands, but only inside the task you were given.';
  return `${baseSystem}

# Subagent
You are a subagent launched by a parent NexusCode session. ${mode}
Work autonomously: read the code, form conclusions, and answer with a compact report.
Never ask questions, never wait for approval, and do not repeat the parent's work.
Report: what you found, exact file paths and symbols, what you changed (if anything), and what the parent should do next.`;
}

export async function runSubagent(options: SubagentOptions, request: SubagentRequest): Promise<SubagentResult> {
  const kind = request.kind ?? 'general';
  const messages: Message[] = [
    userMessage(`Task: ${request.description}\n\n${request.prompt}`),
  ];
  const usage = { input: 0, output: 0 };
  let lastTurnText = '';
  let allText = '';
  let turns = 0;
  let toolCalls = 0;
  let stopReason = 'end_turn';
  let error: string | undefined;
  const allowedTools = new Set(options.tools.map(tool => tool.name));

  const generator = runAgent({
    provider: options.provider,
    model: options.model,
    system: buildSubagentSystem(options.system, kind),
    messages,
    tools: options.tools,
    maxTurns: options.maxTurns,
    maxTokens: options.maxTokens,
    temperature: options.temperature,
    signal: options.signal,
    executeTool: async call => {
      if (!allowedTools.has(call.name)) return {
        call, durationMs: 0, denied: true,
        result: { isError: true, output: `Tool ${call.name} is not allowed for this subagent.`, summary: 'tool not allowed' },
      };
      return options.executeTool(call);
    },
    retries: 1,
  });

  for await (const event of generator) {
    options.onEvent?.(event);
    switch (event.type) {
      case 'turn_start':
        turns += 1;
        lastTurnText = '';
        break;
      case 'text':
        lastTurnText += event.delta;
        allText += event.delta;
        break;
      case 'tool_result':
        toolCalls += 1;
        break;
      case 'usage':
        usage.input += event.usage.inputTokens;
        usage.output += event.usage.outputTokens;
        break;
      case 'error':
        error = error ?? event.message;
        break;
      case 'stop':
        stopReason = event.reason;
        break;
      case 'max_turns':
        stopReason = 'max_turns';
        break;
      default:
        break;
    }
  }

  let output = (lastTurnText.trim() || allText.trim()).replace(/\n{3,}/g, '\n\n');
  if (output.length > MAX_OUTPUT) output = `${output.slice(0, MAX_OUTPUT)}\n… [subagent report truncated]`;
  if (!output) output = error ? `Subagent failed: ${error}` : '(subagent returned no text)';

  return {
    output,
    turns,
    toolCalls,
    inputTokens: usage.input,
    outputTokens: usage.output,
    stopReason,
    ...(error ? { error } : {}),
  };
}

/** Format a subagent result as the tool result the parent model sees. */
export function subagentToolResult(
  request: SubagentRequest,
  result: SubagentResult,
  maxChars = 20_000,
): ToolResult {
  const header = `[subagent ${request.kind ?? 'general'}] ${request.description}`;
  const output = `${header}\n\n${result.output}`;
  const preview = result.output
    .split('\n')
    .map((line) => line.replace(/[*_#`]/g, '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((line) => (line.length > 120 ? `${line.slice(0, 117)}…` : line));
  return {
    output: output.length > maxChars ? `${output.slice(0, maxChars)}\n… [truncated]` : output,
    isError: Boolean(result.error),
    summary: `${result.turns} turn${result.turns === 1 ? '' : 's'} · ${result.toolCalls} tools`,
    display: {
      kind: 'subagent',
      description: request.description,
      agentKind: request.kind ?? 'general',
      turns: result.turns,
      toolCalls: result.toolCalls,
      tokens: result.inputTokens + result.outputTokens,
      ...(preview.length ? { preview } : {}),
    },
  };
}
