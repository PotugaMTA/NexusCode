/** Interactive session: prompt, stream, tools, commands. */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acquireRawInput, parseKeys, LineEditor, type CompletionResult } from '../ui/input.ts';
import { createPainter, setTheme, theme, THEMES, type ThemeName } from '../ui/theme.ts';
import { MarkdownStream } from '../ui/markdown.ts';
import { DEFAULT_TIPS } from '../ui/banner.ts';
import { BRAND } from '../ui/brand.ts';
import { listSessions, loadSession, createSession, saveSession, resolveSessionCwd, type SessionData } from '../core/sessions.ts';
import { createToolExecutor } from '../core/tool-runner.ts';
import { runAgent } from '../core/agent.ts';
import { runSubagent, subagentToolResult } from '../core/subagent.ts';
import { compactConversation } from '../core/compact.ts';
import { estimateMessagesTokens, renderMessageText, userMessage } from '../core/messages.ts';
import { estimateCost, resolveModel } from '../core/models.ts';
import { saveConfig, type Config, type PermissionMode } from '../core/config.ts';
import { credentialFor, isKeyless, removeCredential } from '../core/auth.ts';
import { gitInfo } from '../core/project.ts';
import { permissionModeLabel } from '../core/permissions.ts';
import { undoLast } from '../core/backups.ts';
import { paths } from '../core/paths.ts';
import { displayPath, resolvePath } from '../core/fsutil.ts';
import { COMMANDS, commandNames, parseCommandLine } from '../commands/index.ts';
import { runHooks } from '../core/hooks.ts';
import { appendMemoryNote } from '../core/memory.ts';
import { addCheckpoint, checkpointsBefore, planRewind, truncateAt } from '../core/checkpoints.ts';
import { findAgentFile, loadAgentFiles, restrictToolSchemas } from '../core/agent-files.ts';
import { authStatus, printDoctor, runChecks } from './doctor.ts';
import { runLogin } from './onboarding.ts';
import type { CommandHost } from './host.ts';
import type { LlmProvider } from '../llm/types.ts';
import type { McpToolInfo } from '../mcp/client.ts';
import type { Decision, SubagentRequest, ToolResult, TodoItem } from '../tools/types.ts';

const P = createPainter();

export interface AppOptions {
  ui: import('./ui.ts').TerminalUI;
  config: Config;
  configPath: string;
  session: SessionData;
  providerId: string;
  model: string;
  cwd: string;
  home: string;
  /** Build a provider for an id (uses stored credentials). */
  createProvider: (providerId: string) => LlmProvider;
  history?: string[];
  onHistory?: (entry: string) => void;
  demo?: boolean;
  mcpTools?: McpToolInfo[];
  /** Run a single turn then exit (demo mode). */
  once?: boolean;
  /** Suppress the welcome banner (e.g. resumed session). */
  quiet?: boolean;
}

export class App implements CommandHost {
  ui: AppOptions['ui'];
  config: Config;
  configPath: string;
  session: SessionData;
  providerId: string;
  model: string;
  cwd: string;
  home: string;
  demo: boolean;
  todos: TodoItem[] = [];

  private provider: LlmProvider;
  private createProvider: (providerId: string) => LlmProvider;
  private history: string[];
  private onHistory?: (entry: string) => void;
  private quitting = false;
  private controller: AbortController | null = null;
  private watchHandler: ((chunk: string) => void) | null = null;
  private watchErrorHandler: ((error: Error) => void) | null = null;
  private nextDraft = '';
  private interrupts = 0;
  private gitCache: { at: number; value: Awaited<ReturnType<typeof gitInfo>> } | null = null;
  private mcpToolList: McpToolInfo[];
  private once: boolean;
  private quiet: boolean;
  /** "Always allow" rules granted in this session. */
  private sessionAllow: string[] = [];
  /** Permission dialogs are serialised so parallel subagents cannot interleave. */
  private approvalQueue: Promise<unknown> = Promise.resolve();
  private activeSubagents = 0;
  private subagentWaiters: Array<() => void> = [];

  constructor(options: AppOptions) {
    this.ui = options.ui;
    this.config = options.config;
    this.configPath = options.configPath;
    this.session = options.session;
    this.providerId = options.providerId;
    this.model = options.model;
    this.cwd = options.cwd;
    this.home = options.home;
    this.demo = options.demo ?? false;
    this.provider = options.createProvider(options.providerId);
    this.createProvider = options.createProvider;
    this.history = options.history ?? [];
    this.onHistory = options.onHistory;
    this.mcpToolList = options.mcpTools ?? [];
    this.once = options.once ?? false;
    this.quiet = options.quiet ?? false;
    this.todos = options.session.todos ?? [];
    if (options.quiet) {
      // Banner suppressed; nothing else to do.
    }
  }

  get mode(): PermissionMode {
    return this.config.permissions.mode;
  }

  // -- main loop ------------------------------------------------------------

  async run(initialPrompt?: string): Promise<void> {
    if (!this.once) this.ui.startScreen();
    const releaseRaw = acquireRawInput(this.ui.stdin);
    let completed = false;
    try {
      await this.promptLoop(initialPrompt);
      completed = true;
    } finally {
      this.stopWatch();
      releaseRaw();
      const fixed = !!this.ui.screen;
      this.ui.dispose();
      if (fixed && completed) this.ui.hint(`Session saved · resume with nexuscode resume ${this.session.id}`);
    }
  }

  private async promptLoop(initialPrompt?: string): Promise<void> {
    if (!this.quiet) {
      this.printWelcome();
    }
    let pending: string | undefined = initialPrompt;
    while (!this.quitting) {
      await this.printStatus();
      if (pending !== undefined) {
        const text = pending;
        pending = undefined;
        this.ui.userLine(text);
        await this.submit(text);
        if (this.once) this.quitting = true;
        continue;
      }
      const editor = new LineEditor({
        prompt: `${P.fg(theme().colors.primary)('❯')} `,
        history: this.history,
        stdin: this.ui.stdin,
        stdout: this.ui.stdout,
        initialText: this.nextDraft,
        completer: (text, cursor) => this.complete(text, cursor),
        width: this.ui.screen ? Math.max(4, (this.ui.stdout.columns ?? 80) - 1) : this.ui.columns,
        onRender: this.ui.screen ? (lines, row, col) => this.ui.screen?.setComposer(lines, row, col) : undefined,
        onScroll: (rows) => this.ui.screen?.scroll(rows),
        onHistory: (entry) => this.recordHistory(entry),
      });
      this.nextDraft = '';
      const result = await editor.read();
      if (result.type === 'eof') break;
      if (result.type === 'abort') {
        this.interrupts += 1;
        if (this.interrupts >= 2 || this.ui.stdin.isTTY === false) {
          break;
        }
        this.ui.hint('Press Ctrl+C again to exit, or type /quit.');
        continue;
      }
      this.interrupts = 0;
      if (this.ui.screen) {
        this.ui.screen.scroll(-Infinity);
        this.ui.userLine(result.text);
        this.ui.screen.setComposer(['❯ '], 0, 2);
      }
      await this.submit(result.text);
    }
    this.shutdown();
  }

  private shutdown(): void {
    saveSession(this.session);
    this.ui.blank();
    this.ui.hint(`Session saved · resume with nexuscode resume ${this.session.id}`);
  }

  private async submit(text: string): Promise<void> {
    const input = text.trim();
    if (!input) return;
    if (input === '?' || input === 'help') {
      const help = COMMANDS.find((cmd) => cmd.name === 'help');
      if (help) await help.run(this, []);
      return;
    }
    if (input.startsWith('#') && input.slice(1).trim() !== '') {
      this.addMemoryNote(input.replace(/^#+\s*/, '').trim());
      return;
    }
    if (input.startsWith('!')) {
      await this.runShellShortcut(input.slice(1).trim());
      return;
    }
    if (input.startsWith('/')) {
      const parsed = parseCommandLine(input, this.cwd);
      if (!parsed) {
        this.ui.error(`Unknown command ${input.split(/\s+/)[0]}. Type /help for the list.`);
        return;
      }
      const outcome = await parsed.command.run(this, parsed.args);
      if (outcome === 'exit') this.quitting = true;
      return;
    }
    await this.runTurn(input);
  }

  private printWelcome(): void {
    if (this.config.ui.logo !== false) {
      const sessions = listSessions(3).map((session) => ({ title: session.title, updatedAt: session.updatedAt }));
      this.ui.banner({
        version: BRAND.version,
        model: this.model,
        provider: this.providerId,
        cwd: this.cwd,
        home: this.home,
        user: this.username(),
        tips: this.config.ui.tips === false ? [] : DEFAULT_TIPS,
        recent: sessions,
        permissionMode: this.mode,
        height: this.ui.rows,
      });
    }
    this.ui.hint(`Type /help for commands · @file to attach · #note to remember · ctrl+j for a new line`);
    this.ui.blank();
  }

  private username(): string {
    try {
      const raw = process.env.USERNAME || process.env.USER || process.env.LOGNAME || '';
      if (!raw) return '';
      return raw.charAt(0).toUpperCase() + raw.slice(1);
    } catch {
      return '';
    }
  }

  private async printStatus(): Promise<void> {
    if (this.config.ui.statusline === false) return;
    const git = await this.refreshGit();
    this.ui.status({
      model: this.model,
      provider: this.providerId,
      cwd: this.cwd,
      home: this.home,
      ...(git ? { branch: git.branch, dirty: git.dirty } : {}),
      tokens: estimateMessagesTokens(this.session.messages),
      cost: estimateCost(this.providerId, this.model, this.session.usage),
      mode: this.mode,
      width: this.ui.columns - 2,
    });
  }

  private async refreshGit() {
    if (this.gitCache && Date.now() - this.gitCache.at < 4000) return this.gitCache.value;
    const value = this.demo ? null : await gitInfo(this.cwd);
    this.gitCache = { at: Date.now(), value };
    return value;
  }

  // -- the agent turn -------------------------------------------------------

  private async runTurn(input: string): Promise<void> {
    const expanded = await this.expandMentions(input);
    const promptHook = await this.runPromptHooks(expanded.text);
    if (promptHook.blocked) {
      this.ui.blank();
      return;
    }
    const turnPrompt = promptHook.output.trim()
      ? `${expanded.text}\n\n<hook_output>\n${promptHook.output}\n</hook_output>`
      : expanded.text;
    this.session.checkpoints = addCheckpoint(this.session.checkpoints ?? [], {
      turn: this.session.turns + 1,
      index: this.session.messages.length,
      label: turnPrompt.split('\n')[0]?.replace(/\s+/g, ' ').trim().slice(0, 72) || 'turn',
      at: Date.now(),
    });
    this.session.messages.push(userMessage(turnPrompt));
    this.session.turns += 1;

    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.startWatch();

    const executeTool = this.createExecutor(signal, 0);

    const contextWindow = resolveModel(this.providerId, this.model).contextWindow;
    let stream: MarkdownStream | null = null;
    let firstText = true;
    let failures = 0;

    const endStream = () => {
      if (stream) {
        stream.end();
        stream = null;
      }
    };

    this.ui.startSpinner('Thinking', 'Esc interrompe');
    try {
      for await (const event of runAgent({
        provider: this.provider,
        model: this.model,
        system: this.buildSystem(),
        messages: this.session.messages,
        tools: this.toolsForTurn(),
        maxTurns: this.config.agent.maxTurns,
        maxTokens: this.config.agent.maxTokens,
        temperature: this.config.agent.temperature,
        signal,
        executeTool,
        parallel: this.config.agent.parallel,
        maxConcurrency: this.config.agent.maxConcurrency,
        beforeTurn: async (turn, messages) => {
          if (turn === 1 || !this.config.context.autoCompact) return;
          const used = estimateMessagesTokens(messages);
          if (used < contextWindow * this.config.context.compactAt) return;
          this.ui.updateSpinner('Compacting context');
          const result = await compactConversation({
            messages,
            provider: this.provider,
            model: this.model,
            keepRecent: this.config.context.keepRecentMessages,
            signal,
          });
          if (result.ok) {
            messages.splice(0, messages.length, ...result.messages);
            this.session.checkpoints = [];
            this.ui.stopSpinner();
            this.ui.info(`Context compacted: ${result.before.toLocaleString()} → ${result.after.toLocaleString()} tokens`);
          } else {
            this.ui.stopSpinner();
            this.ui.warn(result.error ?? 'Compaction failed');
          }
        },
      })) {
        switch (event.type) {
          case 'turn_start':
            if (event.turn > 1) this.ui.startSpinner('Thinking', 'Esc interrompe');
            break;
          case 'text': {
            if (!stream) {
              this.ui.stopSpinner();
              const prefix = firstText ? `${P.gradient('●', [theme().colors.gradient[1], theme().colors.gradient[2]])} ` : '';
              stream = new MarkdownStream((chunk) => this.ui.write(chunk), {
                width: this.ui.columns - 2,
                firstPrefix: prefix,
                prefix: '  ',
              });
              firstText = false;
            }
            stream.push(event.delta);
            break;
          }
          case 'reasoning':
            break;
          case 'tool_use': {
            endStream();
            this.ui.toolStart(event.call.name, this.toolTitle(event.call.name, event.call.input));
            break;
          }
          case 'tool_result': {
            this.ui.stopSpinner();
            endStream();
            this.ui.renderToolResult(
              { name: event.call.name, input: event.call.input },
              event.result,
              event.durationMs,
            );
            if (event.result.isError) failures += 1;
            break;
          }
          case 'usage':
            this.session.usage.inputTokens += event.usage.inputTokens;
            this.session.usage.outputTokens += event.usage.outputTokens;
            break;
          case 'warning':
            this.ui.stopSpinner();
            this.ui.warn(event.message);
            break;
          case 'error':
            this.ui.stopSpinner();
            endStream();
            this.ui.error(event.message);
            break;
          case 'max_turns':
            this.ui.warn(`Stopped after ${this.config.agent.maxTurns} turns. Ask me to continue.`);
            break;
          case 'stop':
            break;
          default:
            break;
        }
      }
    } finally {
      this.ui.stopSpinner();
      endStream();
      this.stopWatch();
      this.controller = null;
    }

    this.session.usage.cost = estimateCost(this.providerId, this.model, this.session.usage);
    saveSession(this.session);
    this.ui.blank();
    if (failures > 0 && !this.demo) {
      this.ui.hint(`${failures} tool call${failures === 1 ? '' : 's'} reported a problem — check the output above.`);
    }
  }

  private toolsForTurn() {
    // Imported lazily to avoid a cycle with MCP registration.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return toolSchemas();
  }

  private toolTitle(name: string, input: Record<string, unknown>): string {
    switch (name) {
      case 'Bash':
        return String(input.command ?? '');
      case 'WebFetch':
        return String(input.url ?? '');
      case 'Glob':
      case 'Grep':
        return String(input.pattern ?? '');
      case 'TodoWrite':
        return `${Array.isArray(input.todos) ? input.todos.length : 0} items`;
      default:
        return String(input.file_path ?? input.path ?? '');
    }
  }

  /** `!command` runs in the project shell through the normal permission gate. */
  private async runShellShortcut(command: string): Promise<void> {
    if (!command) {
      this.ui.hint('Usage: !<command> — runs in the project shell without asking the model.');
      return;
    }
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.startWatch();
    try {
      const execute = this.createExecutor(signal, 0);
      this.ui.toolStart('Bash', command);
      const executed = await execute({
        type: 'tool_use',
        id: `shell-${Date.now()}`,
        name: 'Bash',
        input: { command },
      });
      this.ui.stopSpinner();
      this.ui.renderToolResult({ name: 'Bash', input: { command } }, executed.result, executed.durationMs);
    } finally {
      this.ui.stopSpinner();
      this.stopWatch();
      this.controller = null;
    }
    this.ui.blank();
  }

  private buildSystem(): string {
    const snapshot = projectSnapshot(this.cwd);
    return buildSystemPrompt({
      cwd: this.cwd,
      model: this.model,
      provider: this.providerId,
      snapshot,
      mode: this.mode,
      tools: [],
      memory: snapshot.memory,
      agents: loadAgentFiles(this.cwd),
      isDemo: this.demo,
    });
  }

  // -- tools and subagents --------------------------------------------------

  private createExecutor(signal: AbortSignal, depth: number, permissionModeOverride?: PermissionMode) {
    return createToolExecutor({
      cwd: this.cwd,
      home: this.home,
      sessionId: this.session.id,
      hooks: this.config.hooks,
      config: this.config,
      signal,
      sessionAllow: this.sessionAllow,
      ask: (request) => this.queueApproval(signal, request),
      onAlways: (rule) => {
        if (!this.config.permissions.allow.includes(rule)) {
          this.config.permissions.allow.push(rule);
          saveConfig(this.config);
        }
      },
      recordEdit: () => {},
      setTodos: (items) => {
        this.todos = items;
        this.session.todos = items;
      },
      getTodos: () => this.todos,
      onProgress: (message) => this.ui.updateSpinner(undefined, message),
      runSubagent: depth >= 2 ? undefined : (request) => this.spawnSubagent(depth, request),
      subagentDepth: depth,
      ...(permissionModeOverride ? { permissionModeOverride } : {}),
    });
  }

  /** One dialog at a time, even when several subagents ask at once. */
  private queueApproval(signal: AbortSignal, request: Parameters<typeof this.ui.askPermission>[0]): Promise<Decision> {
    const run = async (): Promise<Decision> => {
      this.stopWatch();
      try {
        if (signal.aborted) return 'deny';
        return await this.ui.askPermission(request);
      } finally {
        if (!signal.aborted) this.startWatch();
      }
    };
    const next = this.approvalQueue.then(run, run);
    this.approvalQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async spawnSubagent(depth: number, request: SubagentRequest): Promise<ToolResult> {
    if (depth >= 2) {
      return { isError: true, output: 'Subagents cannot spawn further subagents.', summary: 'depth limit' };
    }
    const signal = this.controller?.signal;
    if (!signal) {
      return { isError: true, output: 'No active turn to attach a subagent to.', summary: 'inactive' };
    }
    const kind = request.kind ?? 'general';
    let system = this.buildSystem();
    let model = this.model;
    let tools = this.toolsForTurn();
    if (request.agent) {
      const agent = findAgentFile(this.cwd, request.agent);
      if (!agent) {
        const available = loadAgentFiles(this.cwd).map((item) => item.name);
        return {
          isError: true,
          output:
            `Unknown subagent "${request.agent}". ` +
            (available.length
              ? `Available: ${available.join(', ')}.`
              : 'No .nexuscode/agents or ~/.nexuscode/agents file matches it.'),
          summary: 'unknown agent',
        };
      }
      system = `${system}\n\n# Agent: ${agent.name}\n${agent.body}`;
      if (agent.model) model = agent.model;
      tools = restrictToolSchemas(tools, agent);
    }
    await this.acquireSubagentSlot(Math.max(1, this.config.agent.maxConcurrentSubagents));
    this.ui.updateSpinner(
      'Subagent',
      `${request.agent ?? request.description}${kind === 'explore' ? ' · read-only' : ''}`,
    );
    try {
      const result = await runSubagent(
        {
          provider: this.provider,
          model,
          system,
          tools,
          executeTool: this.createExecutor(signal, depth + 1, kind === 'explore' ? 'plan' : undefined),
          signal,
          maxTurns: this.config.agent.subagentMaxTurns,
          maxTokens: this.config.agent.maxTokens,
          temperature: this.config.agent.temperature,
          onEvent: (event) => this.onSubagentEvent(event, request),
        },
        request,
      );
      return subagentToolResult(request, result);
    } catch (error) {
      return {
        isError: true,
        output: `Subagent failed: ${(error as Error).message}`,
        summary: 'subagent error',
      };
    } finally {
      this.releaseSubagentSlot();
    }
  }

  private onSubagentEvent(event: { type: string; call?: { name: string } }, request: SubagentRequest): void {
    if (!this.ui.spinnerActive()) return;
    if (event.type === 'tool_use' && event.call) {
      this.ui.updateSpinner('Subagent', `${request.description} · ${event.call.name}`);
    }
  }

  private async acquireSubagentSlot(max: number): Promise<void> {
    if (this.activeSubagents < max) {
      this.activeSubagents += 1;
      return;
    }
    await new Promise<void>((resolve) => this.subagentWaiters.push(resolve));
    this.activeSubagents += 1;
  }

  private releaseSubagentSlot(): void {
    this.activeSubagents = Math.max(0, this.activeSubagents - 1);
    const next = this.subagentWaiters.shift();
    if (next) next();
  }

  // -- interrupts -----------------------------------------------------------

  private startWatch(): void {
    if (this.watchHandler) return;
    const stdin = this.ui.stdin;
    if (!stdin.isTTY) return;
    stdin.setEncoding('utf8');
    const handler = (chunk: string) => {
      if (chunk === '\x03') {
        this.interrupts += 1;
        if (this.interrupts >= 2) {
          this.quitting = true;
        }
        this.controller?.abort();
      } else if (chunk === '\x1b') {
        this.controller?.abort();
      } else {
        // Enter while the model is busy cannot submit the next draft.
        for (const key of parseKeys(chunk)) {
          if (key.name === 'page-up') this.ui.screen?.scroll(10);
          if (key.name === 'page-down') this.ui.screen?.scroll(-10);
          if (key.name === 'backspace') this.nextDraft = this.nextDraft.slice(0, -1);
          if (key.name === 'unknown' && key.raw && this.nextDraft.length < 32768) {
            this.nextDraft += key.raw.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 32768 - this.nextDraft.length);
          }
        }
        this.ui.screen?.setDraft(this.nextDraft);
      }
    };
    this.watchHandler = handler;
    stdin.on('data', handler);
    const onError = () => {
      /* PTY closed while a turn was running */
    };
    this.watchErrorHandler = onError;
    stdin.on('error', onError);
    stdin.resume();
  }

  private stopWatch(): void {
    if (!this.watchHandler) return;
    const stdin = this.ui.stdin;
    stdin.off('data', this.watchHandler);
    if (this.watchErrorHandler) stdin.off('error', this.watchErrorHandler);
    this.watchHandler = null;
    this.watchErrorHandler = null;
    stdin.pause();
  }

  // -- mentions and completion ---------------------------------------------

  private async expandMentions(text: string): Promise<{ text: string }> {
    const mentions = [...text.matchAll(/(^|\s)@([^\s@]+)/g)].slice(0, 4);
    if (!mentions.length) return { text };
    const attached: string[] = [];
    for (const match of mentions) {
      const raw = match[2]!;
      const target = resolvePath(this.cwd, raw);
      if (!existsSync(target)) continue;
      try {
        const stat = statSync(target);
        if (!stat.isFile() || stat.size > 200_000) continue;
        const content = readFileSync(target, 'utf8');
        if (content.includes('\u0000')) continue;
        attached.push(`<file path="${displayPath(this.cwd, target)}">\n${content}\n</file>`);
      } catch {
        /* unreadable */
      }
    }
    if (!attached.length) return { text };
    return { text: `${text}\n\n<attached_files>\n${attached.join('\n\n')}\n</attached_files>` };
  }

  private complete(text: string, cursor: number): CompletionResult | null {
    const before = text.slice(0, cursor);
    const token = before.split(/\s/).pop() ?? '';
    const start = before.length - token.length;

    if (token.startsWith('/') && before.trim().split(/\s+/).length === 1) {
      const options = commandNames(this.cwd).filter((name) => name.startsWith(token));
      return options.length ? { start, end: cursor, options } : null;
    }

    const at = token.startsWith('@');
    const raw = at ? token.slice(1) : token;
    if (raw.includes(' ') && !raw.endsWith('/')) return null;
    const dirPart = raw.includes('/') || raw.includes('\\') ? raw.slice(0, raw.lastIndexOf('/') + 1) : '';
    const basePart = raw.slice(dirPart.length);
    const dir = resolvePath(this.cwd, dirPart || '.');

    try {
      const entries = readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.name.startsWith(basePart) && !entry.name.startsWith('.git'))
        .slice(0, 40);
      const options = entries.map((entry) => {
        const name = `${at ? '@' : ''}${dirPart}${entry.name}${entry.isDirectory() ? '/' : ''}`;
        return name;
      });
      if (!options.length) return null;
      return { start, end: cursor, options };
    } catch {
      return null;
    }
  }

  private recordHistory(entry: string): void {
    this.history = this.history.filter((item) => item !== entry);
    this.history.push(entry);
    if (this.history.length > 300) this.history = this.history.slice(-300);
    this.onHistory?.(entry);
  }

  // -- CommandHost ----------------------------------------------------------

  saveConfig(): void {
    saveConfig(this.config);
  }

  async setModel(model: string, provider?: string): Promise<void> {
    const nextProvider = provider ?? this.providerId;
    if (nextProvider !== this.providerId) {
      if (!isKeyless(nextProvider) && !credentialFor(nextProvider)) {
        this.ui.error(`No key for ${nextProvider}. Run /login ${nextProvider}.`);
        return;
      }
      try {
        this.provider = this.createProvider(nextProvider);
      } catch (error) {
        this.ui.error((error as Error).message);
        return;
      }
      this.providerId = nextProvider;
      this.config.provider = nextProvider;
      this.session.provider = nextProvider;
    }
    const resolved = resolveModel(this.providerId, model);
    this.model = model;
    this.config.model = model;
    this.session.model = model;
    saveConfig(this.config);
    this.ui.success(
      `Model: ${P.fg(theme().colors.text)(resolved.label)} ${P.fg(theme().colors.dim)(`via ${this.providerId}`)}`,
    );
  }

  setMode(mode: PermissionMode): void {
    this.config.permissions.mode = mode;
    saveConfig(this.config);
    this.ui.success(`Permission mode: ${P.fg(theme().colors.text)(permissionModeLabel(mode))}`);
  }

  setTheme(name: string): void {
    const themeName = name as ThemeName;
    if (!(themeName in THEMES)) {
      this.ui.error(`Unknown theme "${name}".`);
      return;
    }
    setTheme(themeName);
    this.config.theme = themeName;
    saveConfig(this.config);
    this.ui.success(`Theme: ${P.bold(themeName)}`);
  }

  async compact(): Promise<void> {
    this.ui.startSpinner('Compacting context');
    const result = await compactConversation({
      messages: this.session.messages,
      provider: this.provider,
      model: this.model,
      keepRecent: this.config.context.keepRecentMessages,
    });
    this.ui.stopSpinner();
    if (!result.ok) {
      this.ui.error(result.error ?? 'Compaction failed.');
      return;
    }
    this.session.messages = result.messages;
    this.session.checkpoints = [];
    saveSession(this.session);
    this.ui.success(`Compacted ${result.before.toLocaleString()} → ${result.after.toLocaleString()} tokens`);
    this.ui.blank();
    this.ui.markdown(result.summary ? `**Summary**\n\n${result.summary}` : '');
    this.ui.blank();
  }

  resetSession(): void {
    this.session = createSession({ cwd: this.cwd, provider: this.providerId, model: this.model });
    this.todos = [];
  }

  async resume(id: string): Promise<boolean> {
    const loaded = loadSession(id);
    if (!loaded) {
      this.ui.error(`Session ${id} not found.`);
      return false;
    }
    const providerId = loaded.provider || this.providerId;
    try {
      this.provider = this.createProvider(providerId);
    } catch (error) {
      this.ui.error((error as Error).message);
      return false;
    }
    this.session = loaded;
    this.todos = loaded.todos ?? [];
    const resumedCwd = resolveSessionCwd(loaded.cwd, this.cwd);
    if (loaded.cwd && resumedCwd !== loaded.cwd) {
      this.ui.warn(`Saved project directory not found: ${loaded.cwd}. Keeping ${this.cwd}.`);
    }
    this.cwd = resumedCwd;
    this.gitCache = null;
    this.sessionAllow = [];
    this.providerId = providerId;
    if (loaded.model) this.model = loaded.model;
    this.config.provider = this.providerId;
    this.config.model = this.model;
    this.ui.hint(`${loaded.messages.length} messages · ${this.todos.length} plan items · ${this.cwd}`);
    return true;
  }

  async runDoctor(): Promise<void> {
    const checks = await runChecks({
      config: this.config,
      configPath: this.configPath,
      providerId: this.providerId,
      model: this.model,
      cwd: this.cwd,
    });
    printDoctor(this.ui, checks, this.configPath);
  }

  async login(provider?: string): Promise<boolean> {
    const result = await this.ui.inlineDialog(() => runLogin(this.ui, this.config, provider));
    if (result.saved) {
      if (result.provider === this.providerId) {
        try {
          this.provider = this.createProvider(this.providerId);
        } catch {
          /* ignore */
        }
      } else if (!provider) {
        this.ui.hint(`Switch with /provider ${result.provider}`);
      }
    }
    return result.saved;
  }

  logout(provider?: string): void {
    const target = provider ?? this.providerId;
    const removed = removeCredential(target);
    if (!removed && !credentialFor(target)) {
      this.ui.warn(`No stored key for ${target}.`);
      this.ui.hint('Environment variables (ANTHROPIC_API_KEY, …) are not touched.');
      return;
    }
    this.ui.success(`Removed stored key for ${target}.`);
    if (target === this.providerId) {
      this.ui.warn('The active provider has no key now — /login to add one.');
    }
  }

  exportTranscript(path?: string): string {
    const target = path
      ? resolvePath(this.cwd, path)
      : join(this.cwd, `nexuscode-${this.session.id}.md`);
    const lines: string[] = [
      `# NexusCode session ${this.session.id}`,
      '',
      `- model: ${this.model} (${this.providerId})`,
      `- cwd: ${this.cwd}`,
      `- started: ${new Date(this.session.createdAt).toISOString()}`,
      `- turns: ${this.session.turns}`,
      '',
    ];
    for (const message of this.session.messages) {
      lines.push(message.role === 'user' ? '## User' : '## NexusCode', '');
      lines.push(renderMessageText(message).trim(), '');
    }
    writeFileSync(target, lines.join('\n'), 'utf8');
    return target;
  }

  /** Custom slash commands expand to a prompt and run as a normal turn. */
  async runPrompt(text: string): Promise<void> {
    const prompt = text.trim();
    if (!prompt) return;
    const lines = prompt.split('\n');
    this.ui.hint(lines.length > 1 ? `↳ expanded command · ${lines.length} lines` : `↳ ${lines[0]}`);
    await this.runTurn(prompt);
  }

  /** `#note` appends a line to the project's NEXUSCODE.md. */
  private addMemoryNote(note: string): void {
    if (!note) {
      this.ui.hint('Usage: # <note> — appends a line to NEXUSCODE.md.');
      return;
    }
    try {
      const file = appendMemoryNote(this.cwd, note);
      this.ui.success(
        `Added to ${P.fg(theme().colors.muted)(displayPath(this.cwd, file))} — applied from your next message.`,
      );
    } catch (error) {
      this.ui.error((error as Error).message);
    }
  }

  /** UserPromptSubmit hooks: exit code 2 blocks the turn, stdout adds context. */
  private async runPromptHooks(prompt: string): Promise<{ blocked: boolean; output: string }> {
    const hooks = this.config.hooks;
    if (!hooks?.UserPromptSubmit?.length) return { blocked: false, output: '' };
    this.ui.updateSpinner('Running prompt hook');
    const outcome = await runHooks(
      'UserPromptSubmit',
      { event: 'UserPromptSubmit', prompt, cwd: this.cwd, sessionId: this.session.id },
      hooks,
    );
    this.ui.stopSpinner();
    if (outcome.blocked) {
      this.ui.error(`A UserPromptSubmit hook blocked this prompt: ${outcome.reason}`);
      return { blocked: true, output: '' };
    }
    if (outcome.output.trim()) {
      const first = outcome.output.split('\n')[0] ?? '';
      this.ui.hint(`hook: ${first}`);
    }
    return { blocked: false, output: outcome.blocked ? '' : outcome.output };
  }

  checkpoints(): Array<{ turn: number; index: number; label: string; at: number }> {
    return (this.session.checkpoints ?? []).map((item) => ({ ...item }));
  }

  rewindTo(position: number): { ok: boolean; message: string } {
    const list = this.session.checkpoints ?? [];
    const plan = planRewind(list, this.session.messages.length, position);
    if (!plan.ok) return { ok: false, message: plan.reason };
    this.session.messages = truncateAt(this.session.messages, plan.checkpoint);
    this.session.checkpoints = checkpointsBefore(list, plan.checkpoint);
    this.session.turns = Math.max(0, plan.checkpoint.turn - 1);
    saveSession(this.session);
    return {
      ok: true,
      message:
        `Rewound to before turn ${plan.checkpoint.turn} · removed ${plan.removed} message` +
        `${plan.removed === 1 ? '' : 's'}. File edits are still on disk — use /undo for those.`,
    };
  }

  undo(): void {
    const result = undoLast(this.session.id);
    if (!result) {
      this.ui.warn('Nothing to undo in this session.');
      return;
    }
    this.ui.success(
      result.restored
        ? `Restored ${P.fg(theme().colors.muted)(displayPath(this.cwd, result.file))}`
        : `Removed ${P.fg(theme().colors.muted)(displayPath(this.cwd, result.file))} (it did not exist before)`,
    );
  }

  quit(): void {
    this.quitting = true;
  }

  mcpTools(): Array<{ server: string; name: string; description: string }> {
    return this.mcpToolList.map((tool) => ({
      server: tool.server,
      name: tool.name,
      description: tool.description,
    }));
  }

  authRows(): ReturnType<typeof authStatus> {
    return authStatus(this.config);
  }
}

// Late imports: these pull in the tool registry and prompt builder.
import { toolSchemas } from '../tools/index.ts';
import { buildSystemPrompt } from '../core/prompt.ts';
import { projectSnapshot } from '../core/project.ts';
import type { ToolResult as _ToolResult } from '../tools/types.ts';

export { COMMANDS, paths };
