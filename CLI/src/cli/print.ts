/** Non-interactive mode: `nexuscode -p "…"`. Text or JSON on stdout. */
import { createToolExecutor } from '../core/tool-runner.ts';
import { runHooks } from '../core/hooks.ts';
import { findAgentFile, loadAgentFiles, restrictToolSchemas } from '../core/agent-files.ts';
import { runAgent } from '../core/agent.ts';
import { runSubagent, subagentToolResult } from '../core/subagent.ts';
import { buildSystemPrompt } from '../core/prompt.ts';
import { projectSnapshot } from '../core/project.ts';
import { createSession, saveSession, type SessionData } from '../core/sessions.ts';
import { estimateCost, resolveModel } from '../core/models.ts';
import { userMessage } from '../core/messages.ts';
import { toolSchemas } from '../tools/index.ts';
import { paths } from '../core/paths.ts';
import type { Config } from '../core/config.ts';
import type { LlmProvider } from '../llm/types.ts';
import type { SubagentRequest } from '../tools/types.ts';

export type OutputFormat = 'text' | 'json' | 'stream-json';

export interface PrintOptions {
  config: Config;
  configPath: string;
  provider: LlmProvider;
  providerId: string;
  model: string;
  cwd: string;
  home: string;
  prompt: string;
  format: OutputFormat;
  session?: SessionData | null;
  includePartials?: boolean;
}

export interface PrintResult {
  session: SessionData;
  text: string;
  isError: boolean;
}

export async function runPrint(options: PrintOptions): Promise<PrintResult> {
  const session = options.session ?? createSession({ cwd: options.cwd, provider: options.providerId, model: options.model });
  Object.assign(session, { cwd: options.cwd, provider: options.providerId, model: options.model });
  const promptHook = await runHooks(
    'UserPromptSubmit',
    { event: 'UserPromptSubmit', prompt: options.prompt, cwd: options.cwd, sessionId: session.id },
    options.config.hooks,
  );
  if (promptHook.blocked) {
    process.stderr.write(`  ✕ A UserPromptSubmit hook blocked this prompt: ${promptHook.reason}\n`);
    saveSession(session);
    return { session, text: '', isError: true };
  }
  const prompt = promptHook.output.trim()
    ? `${options.prompt}\n\n<hook_output>\n${promptHook.output}\n</hook_output>`
    : options.prompt;
  session.messages.push(userMessage(prompt));
  session.turns += 1;

  const controller = new AbortController();
  const onSignal = () => controller.abort();
  process.once('SIGINT', onSignal);

  const emit = (event: Record<string, unknown>) => {
    if (options.format === 'stream-json') process.stdout.write(`${JSON.stringify(event)}\n`);
  };

  const makeExecutor = (depth: number, permissionModeOverride?: Config['permissions']['mode']) =>
    createToolExecutor({
      cwd: options.cwd,
      home: options.home,
      sessionId: session.id,
      config: options.config,
      hooks: options.config.hooks,
      signal: controller.signal,
      sessionAllow: [],
      ask: async () => 'deny',
      recordEdit: () => {},
      setTodos: (items) => {
        session.todos = items;
      },
      getTodos: () => session.todos,
      onProgress: (message) => {
        if (process.stderr.isTTY) process.stderr.write(`\r\x1b[2K  · ${message}`);
      },
      subagentDepth: depth,
      ...(permissionModeOverride ? { permissionModeOverride } : {}),
      ...(depth < 2
        ? {
            runSubagent: async (request: SubagentRequest) => {
              const kind = request.kind ?? 'general';
              const agent = request.agent ? findAgentFile(options.cwd, request.agent) : undefined;
              if (request.agent && !agent) {
                const available = loadAgentFiles(options.cwd).map((item) => item.name);
                return {
                  isError: true,
                  output: `Unknown subagent "${request.agent}".` +
                    (available.length ? ` Available: ${available.join(', ')}.` : ''),
                  summary: 'unknown agent',
                };
              }
              const base = buildSystemPrompt({
                cwd: options.cwd,
                model: options.model,
                provider: options.providerId,
                snapshot: projectSnapshot(options.cwd),
                mode: options.config.permissions.mode,
                tools: [],
                memory: projectSnapshot(options.cwd).memory,
                agents: loadAgentFiles(options.cwd),
              });
              const allTools = toolSchemas();
              const restricted = restrictToolSchemas(allTools, agent);
              const result = await runSubagent(
                {
                  provider: options.provider,
                  model: agent?.model ?? options.model,
                  system: agent ? `${base}\n\n# Agent: ${agent.name}\n${agent.body}` : base,
                  tools: restricted,
                  executeTool: makeExecutor(depth + 1, kind === 'explore' ? 'plan' : undefined),
                  signal: controller.signal,
                  maxTurns: options.config.agent.subagentMaxTurns,
                  maxTokens: options.config.agent.maxTokens,
                  temperature: options.config.agent.temperature,
                },
                request,
              );
              return subagentToolResult(request, result);
            },
          }
        : {}),
    });

  const executor = makeExecutor(0);

  let text = '';
  let isError = false;
  const started = Date.now();

  try {
    for await (const event of runAgent({
      provider: options.provider,
      model: options.model,
      system: buildSystemPrompt({
        cwd: options.cwd,
        model: options.model,
        provider: options.providerId,
        snapshot: projectSnapshot(options.cwd),
        mode: options.config.permissions.mode,
        tools: [],
        memory: projectSnapshot(options.cwd).memory,
        agents: loadAgentFiles(options.cwd),
      }),
      messages: session.messages,
      tools: toolSchemas(),
      maxTurns: options.config.agent.maxTurns,
      maxTokens: options.config.agent.maxTokens,
      temperature: options.config.agent.temperature,
      signal: controller.signal,
      executeTool: executor,
      parallel: options.config.agent.parallel,
      maxConcurrency: options.config.agent.maxConcurrency,
    })) {
      switch (event.type) {
        case 'text':
          text += event.delta;
          if (options.format === 'text') process.stdout.write(event.delta);
          else if (options.format === 'stream-json') emit({ type: 'text', text: event.delta });
          break;
        case 'tool_use':
          if (process.stderr.isTTY) {
            process.stderr.write(`\n  ⏺ ${event.call.name} ${summarizeInput(event.call.input)}\n`);
          }
          emit({ type: 'tool_use', name: event.call.name, input: event.call.input });
          break;
        case 'tool_result':
          if (process.stderr.isTTY) {
            process.stderr.write(`    ⎿ ${event.result.summary ?? (event.result.isError ? 'error' : 'done')}\n`);
          }
          emit({
            type: 'tool_result',
            name: event.call.name,
            ok: !event.result.isError,
            summary: event.result.summary ?? '',
            ...(event.call.name === 'TodoWrite' && !event.result.isError ? { todos: session.todos } : {}),
          });
          break;
        case 'usage':
          session.usage.inputTokens += event.usage.inputTokens;
          session.usage.outputTokens += event.usage.outputTokens;
          break;
        case 'warning':
          process.stderr.write(`  ▲ ${event.message}\n`);
          break;
        case 'error':
          isError = true;
          process.stderr.write(`  ✕ ${event.message}\n`);
          emit({ type: 'error', message: event.message });
          break;
        case 'max_turns':
          process.stderr.write(`  ▲ stopped after ${options.config.agent.maxTurns} turns\n`);
          break;
        default:
          break;
      }
    }
  } finally {
    process.off('SIGINT', onSignal);
    session.usage.cost = estimateCost(options.providerId, options.model, session.usage);
    saveSession(session);
  }

  if (options.format === 'text') {
    if (!text.endsWith('\n')) process.stdout.write('\n');
  } else if (options.format === 'json') {
    const payload = {
      result: text,
      session_id: session.id,
      model: options.model,
      provider: options.providerId,
      usage: {
        input_tokens: session.usage.inputTokens,
        output_tokens: session.usage.outputTokens,
      },
      total_cost_usd: Number(session.usage.cost.toFixed(6)),
      num_turns: session.turns,
      duration_ms: Date.now() - started,
      is_error: isError,
      cwd: options.cwd,
      config_path: options.configPath,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    emit({
      type: 'result',
      result: text,
      session_id: session.id,
      model: options.model,
      provider: options.providerId,
      input_tokens: session.usage.inputTokens,
      output_tokens: session.usage.outputTokens,
      cost_usd: Number(session.usage.cost.toFixed(6)),
      is_error: isError,
      duration_ms: Date.now() - started,
    });
  }

  return { session, text, isError };
}

function summarizeInput(input: Record<string, unknown>): string {
  if (typeof input.file_path === 'string') return input.file_path;
  if (typeof input.command === 'string') return input.command;
  if (typeof input.pattern === 'string') return String(input.pattern);
  if (typeof input.url === 'string') return String(input.url);
  return '';
}

export { paths, resolveModel };
