/**
 * The `nexuscode` entry point: argument parsing, subcommands and startup.
 */
import './early.ts';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';

import { loadConfig, saveConfig, getConfigValue, setConfigValue, defaultModelFor, DEFAULT_CONFIG, type Config, type PermissionMode } from '../core/config.ts';
import { credentialFor, isKeyless, maskKey, removeCredential } from '../core/auth.ts';
import { createProvider, providerLabel, PROVIDER_LABELS, PROVIDER_PRESETS } from '../llm/index.ts';
import { MODELS, modelsFor, resolveModel } from '../core/models.ts';
import { setTheme, THEMES, detectColorSupport, setColorSupport, theme, createPainter, type ThemeName } from '../ui/theme.ts';
import { latestSession, listSessions, loadSession, createSession, deleteSession, saveSession, resolveSessionCwd, type SessionData } from '../core/sessions.ts';
import { paths, ensureState, stateDir } from '../core/paths.ts';
import { registerTools } from '../tools/index.ts';
import { loadMcpServers } from '../mcp/client.ts';
import { runChecks, printDoctor, authStatus } from './doctor.ts';
import { runLogin, selectFromList, promptPlain, promptSecret } from './onboarding.ts';
import { providerSettings, configureProvider } from '../core/provider-settings.ts';
import { runOnboarding } from './onboarding.ts';
import { completionScript, completionWords, detectShell, installCompletion, SHELLS, type Shell } from './completion.ts';
import { discoverModels } from '../core/discovery.ts';
import { probeLocalRuntimes } from '../core/local.ts';
import { writeInitFile } from '../core/initfile.ts';
import { TerminalUI } from './ui.ts';
import { App } from './app.ts';
import { runPrint, type OutputFormat } from './print.ts';
import { createDemoWorkspace } from './demo.ts';
import { buildSystemPrompt } from '../core/prompt.ts';
import { clearProjectSnapshotCache, projectSnapshotAsync } from '../core/project.ts';
import { BRAND } from '../ui/brand.ts';
import { box, padEnd, truncate } from '../ui/layout.ts';
import { parseArgs, type ParsedArgs } from './args.ts';
import { textOf } from '../core/messages.ts';
import type { LlmProvider } from '../llm/types.ts';

const P = createPainter();
const c = () => theme().colors;

/** Provider ids accepted by --provider and `nexuscode models --provider`. */
const KNOWN_PROVIDERS = new Set([...PROVIDER_PRESETS.map((preset) => preset.id), 'mock']);

function versionLine(): string {
  return `${BRAND.name} ${BRAND.version} · node ${process.version} · ${process.platform}`;
}

function printHelp(): void {
  const rows: Array<[string, string]> = [
    ['nexuscode', 'start an interactive session'],
    ['nexuscode "fix the tests"', 'start with a first message'],
    ['nexuscode -p "explain this repo"', 'one-shot, print the answer'],
    ['nexuscode -c', 'continue the most recent session'],
    ['nexuscode resume [id]', 'reopen a session'],
    ['nexuscode demo', 'offline tour that really uses the tools'],
    ['nexuscode providers', 'local runtimes, free tiers and paid APIs'],
    ['nexuscode providers configure [id]', 'configure URL, model and a hidden API key'],
    ['nexuscode local', 'detect local servers and their models'],
    ['nexuscode completion install', 'shell completion (bash, zsh, fish)'],
    ['nexuscode init', 'write NEXUSCODE.md for this project'],
    ['nexuscode doctor', 'diagnose install, auth, git and shell'],
    ['nexuscode auth login', 'store an API key'],
    ['nexuscode auth status', 'show which providers have keys'],
    ['nexuscode config list', 'show configuration'],
    ['nexuscode config set ui.statusline false', 'change a setting'],
    ['nexuscode sessions [query]', 'list or search saved sessions (text or JSON)'],
    ['nexuscode sessions --show <id>', 'read a saved conversation'],
    ['nexuscode delete <id>', 'remove a saved session'],
    ['nexuscode models', 'list models and prices'],
    ['nexuscode theme [name]', 'list or switch palettes'],
  ];
  const flags: Array<[string, string]> = [
    ['-p, --print', 'non-interactive output'],
    ['--stdin', 'append piped UTF-8 text to a -p prompt (1 MiB max)'],
    ['--output-format text|json|stream-json', 'shape of printed output'],
    ['-m, --model <name>', 'model for this run'],
    ['--provider <id>', 'provider for this run'],
    ['--mode ask|accept-edits|plan|yolo', 'permission mode'],
    ['--theme <name>', 'palette for this run'],
    ['--cwd <path>', 'working directory'],
    ['--yolo', 'run tools without asking'],
    ['--dangerously-skip-permissions', 'alias for --yolo'],
    ['-r, --resume [id]', 'reopen a session (latest by default)'],
    ['--quiet', 'skip the welcome banner'],
    ['--no-color', 'disable colour'],
    ['-V, --version', 'print version'],
    ['-h, --help', 'this help'],
  ];
  const width = 46;
  const body = [
    `${P.bold(P.gradient(BRAND.name))} ${P.fg(c().dim)(`v${BRAND.version}`)} — ${P.fg(c().muted)(BRAND.tagline)}`,
    '',
    P.bold(P.fg(c().text)('Usage')),
    ...rows.map(([cmd, desc]) => `${P.fg(c().accent)(padEnd(cmd, width))}${P.fg(c().muted)(desc)}`),
    '',
    P.bold(P.fg(c().text)('Options')),
    ...flags.map(([flag, desc]) => `${P.fg(c().accent)(padEnd(flag, width))}${P.fg(c().muted)(desc)}`),
    '',
    P.fg(c().dim)('Inside a session, type /help for commands and @path to attach files.'),
  ];
  process.stdout.write(`${body.join('\n')}\n`);
}

function buildProviderFactory(config: Config, overrides: { mockTurns?: any[]; mockDelay?: number }) {
  return (providerId: string): LlmProvider => {
    if (providerId === 'mock') {
      return createProvider({ id: 'mock', mockTurns: overrides.mockTurns ?? [], mockDelayMs: overrides.mockDelay ?? 0 }, config);
    }
    const credential = credentialFor(providerId);
    if (!credential && !isKeyless(providerId)) {
      throw new Error(
        `No API key for ${providerLabel(providerId)}. Run \`nexuscode auth login\` or set ${providerId.toUpperCase()}_API_KEY.`,
      );
    }
    return createProvider(
      {
        id: providerId,
        apiKey: credential?.apiKey,
        baseURL: config.providers[providerId]?.baseURL ?? credential?.baseURL,
      },
      config,
    );
  };
}

function selectSession(args: ParsedArgs): SessionData | null | undefined {
  const id = args.values.get('resume');
  if (id) {
    const session = loadSession(id);
    if (session) return session;
    process.stderr.write(`Session ${id} not found. Run "nexuscode sessions".\n`);
    process.exitCode = 1;
    return undefined;
  }
  if (args.flags.has('continue') || args.flags.has('resume-latest')) {
    const session = latestSession();
    if (!session) process.stderr.write('No saved sessions yet; starting a new one.\n');
    return session;
  }
  return null;
}

function selectModel(args: ParsedArgs, config: Config, session: SessionData | null) {
  if (args.flags.has('mock')) return { providerId: 'mock', model: 'nexus-demo' };
  const providerId = args.values.get('provider') ?? (session?.provider || config.provider);
  const fallback = session?.provider === providerId && session.model
    ? session.model
    : config.providers[providerId]?.model ?? (config.provider === providerId ? config.model : defaultModelFor(providerId));
  return { providerId, model: args.values.get('model') ?? fallback };
}

function sessionDirectory(args: ParsedArgs, session: SessionData | null): string {
  const savedCwd = session?.cwd;
  const cwdOverride = args.values.has('cwd');
  const cwd = resolveSessionCwd(savedCwd, process.cwd(), cwdOverride);
  if (savedCwd && !cwdOverride && savedCwd !== cwd) {
    process.stderr.write(`Saved project directory not found: ${savedCwd}\nUsing current directory: ${cwd}\n`);
  }
  return cwd;
}

async function startChat(args: ParsedArgs, prompt: string | undefined): Promise<void> {
  const loaded = loadConfig();
  let config = loaded.config;
  const configPath = loaded.path;

  if (args.flags.has('yolo') || args.flags.has('dangerously-skip-permissions')) {
    config.permissions.mode = 'yolo';
  }
  const modeFlag = args.values.get('mode');
  if (modeFlag && ['ask', 'accept-edits', 'plan', 'yolo'].includes(modeFlag)) {
    config.permissions.mode = modeFlag as PermissionMode;
  }
  if (args.values.get('shell')) config.shell = args.values.get('shell');

  const themeFlag = (args.values.get('theme') ?? config.theme) as ThemeName;
  if (themeFlag in THEMES) {
    setTheme(themeFlag);
    config.theme = themeFlag;
  }
  setColorSupport(detectColorSupport());

  const savedSession = selectSession(args);
  if (savedSession === undefined) return;
  let { providerId, model } = selectModel(args, config, savedSession);
  const ui = new TerminalUI();

  if (!savedSession && !credentialFor(providerId) && !isKeyless(providerId) && providerId !== 'mock') {
    if (!ui.stdin.isTTY) {
      process.stderr.write(
        `No API key for ${providerLabel(providerId)}.\n` +
          `Run \`nexuscode auth login --provider ${providerId}\` or set an environment variable.\n`,
      );
      process.exitCode = 1;
      return;
    }
    const setup = await runOnboarding(ui, config, configPath);
    config = setup.config;
    providerId = setup.provider;
    model = setup.model;
    ui.clear();
  }
  const cwd = sessionDirectory(args, savedSession);
  if (!model.trim()) throw new Error('Choose a model with --model or run nexuscode providers configure.');
  const session = savedSession ?? createSession({ cwd, provider: providerId, model });
  Object.assign(session, { cwd, provider: providerId, model });

  const makeProvider = buildProviderFactory(config, {});
  try {
    // Build once up front so a missing key or bad base URL fails before the banner.
    makeProvider(providerId);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1; return;
  }

  // MCP servers.
  let mcpInfos: any[] = [];
  let mcpBundle: Awaited<ReturnType<typeof loadMcpServers>> | null = null;
  if (Object.keys(config.mcpServers ?? {}).length) {
    const uiForMcp = new TerminalUI();
    uiForMcp.hint('Starting MCP servers…');
    mcpBundle = await loadMcpServers(config, (message) => uiForMcp.warn(message));
    if (mcpBundle.tools.length) {
      registerTools(mcpBundle.tools);
      mcpInfos = mcpBundle.infos;
      uiForMcp.success(`${mcpBundle.infos.length} MCP tools from ${mcpBundle.servers.length} server(s)`);
    }
  }

  const history = loadHistory();
  const app = new App({
    ui,
    config,
    configPath,
    session,
    providerId,
    model,
    cwd,
    home: homedir(),
    createProvider: makeProvider,
    history,
    onHistory: (entry) => saveHistoryEntry(entry),
    mcpTools: mcpInfos,
    quiet: Boolean(savedSession) || args.flags.has('quiet'),
  });

  const onTerm = () => {
    ui.dispose();
    mcpBundle?.close();
    process.exit(143);
  };
  process.once('SIGTERM', onTerm);
  process.once('SIGHUP', onTerm);

  try {
    await app.run(prompt);
  } finally {
    mcpBundle?.close();
  }
}

function loadHistory(): string[] {
  try {
    if (!existsSync(paths.history())) return [];
    const parsed = JSON.parse(readFileSync(paths.history(), 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string').slice(-200) : [];
  } catch {
    return [];
  }
}

function saveHistoryEntry(entry: string): void {
  try {
    ensureState();
    const history = loadHistory();
    const next = [...history.filter((item) => item !== entry), entry].slice(-300);
    writeFileSync(paths.history(), JSON.stringify(next, null, 0), 'utf8');
  } catch {
    /* history is best-effort */
  }
}

async function startPrint(args: ParsedArgs, prompt: string | undefined): Promise<void> {
  if (args.flags.has('stdin') && process.stdin.isTTY) {
    process.stderr.write('--stdin requires piped or redirected input.\n');
    process.exitCode = 1;
    return;
  }
  if (!process.stdin.isTTY && (!prompt || args.flags.has('stdin'))) {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) {
        process.stderr.write('Piped input exceeds 1 MiB. Select a smaller excerpt.\n');
        process.exitCode = 1;
        return;
      }
      chunks.push(chunk);
    }
    const input = Buffer.concat(chunks).toString('utf8');
    if (input.trim()) prompt = prompt ? `${prompt}\n\n${input}` : input;
  }
  if (!prompt) {
    process.stderr.write('Nothing to do: pass a prompt with -p, e.g. nexuscode -p "explain this repo".\n');
    process.exitCode = 1;
    return;
  }
  const loaded = loadConfig();
  const config = loaded.config;
  if (args.flags.has('yolo') || args.flags.has('dangerously-skip-permissions')) {
    config.permissions.mode = 'yolo';
  }
  const modeFlag = args.values.get('mode');
  if (modeFlag && ['ask', 'accept-edits', 'plan', 'yolo'].includes(modeFlag)) {
    config.permissions.mode = modeFlag as PermissionMode;
  }
  const session = selectSession(args);
  if (session === undefined) return;
  const { providerId, model } = selectModel(args, config, session);
  if (!model.trim()) throw new Error('Choose a model with --model or run nexuscode providers configure.');
  const format = (args.values.get('output-format') ?? 'text') as OutputFormat;
  if (!['text', 'json', 'stream-json'].includes(format)) {
    process.stderr.write(`Unknown output format "${format}". Use text, json or stream-json.\n`);
    process.exitCode = 1; return;
  }
  const cwd = sessionDirectory(args, session);

  const makeProvider = buildProviderFactory(config, {
    mockTurns: [{ text: 'Mock provider online. This response came from the local scripted backend.\n' }],
  });
  try {
    const result = await runPrint({
      config,
      configPath: loaded.path,
      provider: makeProvider(providerId),
      providerId,
      model,
      cwd,
      home: homedir(),
      prompt,
      format,
      session,
    });
    process.exitCode = result.isError ? 1 : 0;
    return;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1; return;
  }
}

async function runDemo(args: ParsedArgs): Promise<void> {
  const workspace = createDemoWorkspace();
  process.env.NEXUSCODE_HOME = `${workspace.dir}${process.platform === 'win32' ? '\\' : '/'}.nexuscode`;
  process.chdir(workspace.dir);
  const config: Config = {
    ...DEFAULT_CONFIG,
    provider: 'mock',
    model: 'nexus-demo',
    permissions: { mode: 'yolo', allow: [], deny: [] },
    ui: { ...DEFAULT_CONFIG.ui, statusline: true },
  };
  const ui = new TerminalUI();
  const demoProvider = createProvider(
    { id: 'mock', mockTurns: workspace.turns, mockDelayMs: args.flags.has('demo-slow') ? 40 : 14 },
    config,
  );
  const session = createSession({ cwd: workspace.dir, provider: 'mock', model: 'nexus-demo' });
  const app = new App({
    ui,
    config,
    configPath: paths.config(),
    session,
    providerId: 'mock',
    model: 'nexus-demo',
    cwd: workspace.dir,
    home: homedir(),
    createProvider: () => demoProvider,
    once: true,
    demo: true,
    history: [],
  });
  await app.run(workspace.prompt);
  ui.blank();
  ui.hint(`demo sandbox: ${workspace.dir}`);
  ui.hint('This ran the real Read/Write/MultiEdit/Bash tools. No network, no API key.');
}

async function runDoctorCommand(args: ParsedArgs): Promise<void> {
  const loaded = loadConfig();
  const ui = new TerminalUI();
  const checks = await runChecks({
    config: loaded.config,
    configPath: loaded.path,
    providerId: args.values.get('provider') ?? loaded.config.provider,
    model: args.values.get('model') ?? loaded.config.model,
    cwd: process.cwd(),
    checkNetwork: !args.flags.has('no-network'),
  });
  printDoctor(ui, checks, loaded.path);
  const failed = checks.some((check) => check.status === 'fail');
  process.exitCode = failed ? 1 : 0;
}

async function runAuthCommand(args: ParsedArgs, sub: string | undefined): Promise<void> {
  const loaded = loadConfig();
  const ui = new TerminalUI();
  if (!sub || sub === 'status') {
    const rows = authStatus(loaded.config);
    ui.blank();
    for (const row of rows) {
      const mark = row.configured ? P.fg(c().success)('✓') : P.fg(c().dim)('·');
      ui.line(`  ${mark} ${P.fg(c().text)(padEnd(row.id, 12))}${P.fg(c().muted)(row.detail)}`);
    }
    ui.blank();
    ui.hint(`keys: ${paths.auth()}`);
    ui.blank();
    return;
  }
  if (sub === 'login') {
    const result = await runLogin(ui, loaded.config, args.values.get('provider'));
    process.exitCode = result.saved ? 0 : 1;
    return;
  }
  if (sub === 'logout') {
    const provider = args.values.get('provider') ?? loaded.config.provider;
    if (removeCredential(provider)) ui.success(`Removed stored key for ${provider}.`);
    else ui.warn(`No stored key for ${provider}.`);
    return;
  }
  process.stderr.write(`Unknown auth command "${sub}". Try: status, login, logout.\n`);
  process.exitCode = 1; return;
}

function runConfigCommand(args: ParsedArgs, sub: string | undefined): void {
  const loaded = loadConfig();
  if (!sub || sub === 'list' || sub === 'show') {
    process.stdout.write(`${JSON.stringify(loaded.config, null, 2)}\n`);
    return;
  }
  if (sub === 'path') {
    process.stdout.write(`${loaded.path}\n`);
    return;
  }
  if (sub === 'get') {
    const key = args.positional[2];
    if (!key) {
      process.stderr.write('Usage: nexuscode config get <key>\n');
      process.exitCode = 1; return;
    }
    const value = getConfigValue(loaded.config, key);
    if (value === undefined) {
      process.stderr.write(`Unknown setting "${key}". Try: nexuscode config list\n`);
      process.exitCode = 1; return;
    }
    process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
    return;
  }
  if (sub === 'set') {
    const key = args.positional[2];
    const value = args.positional[3];
    if (!key || value === undefined) {
      process.stderr.write('Usage: nexuscode config set <key> <value>\n');
      process.exitCode = 1; return;
    }
    try {
      const { config } = setConfigValue(loaded.config, key, value);
      saveConfig(config);
      process.stdout.write(`${key} = ${JSON.stringify(getConfigValue(config, key))}\n`);
    } catch (error) {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = 1; return;
    }
    return;
  }
  process.stderr.write(`Unknown config command "${sub}". Try: list, get, set, path.\n`);
  process.exitCode = 1; return;
}

async function runModelsCommand(args: ParsedArgs): Promise<void> {
  const loaded = loadConfig();
  const providerFilter = args.values.get('provider') ?? (args.flags.has('remote') ? loaded.config.provider : undefined);

  if (args.flags.has('remote')) {
    if (!providerFilter) {
      process.stderr.write('Uso: nexuscode models --remote --provider <id>\n');
      process.exitCode = 1;
      return;
    }
    if (!KNOWN_PROVIDERS.has(providerFilter)) {
      process.stderr.write(`Unknown provider "${providerFilter}". Try: ${[...KNOWN_PROVIDERS].join(', ')}\n`);
      process.exitCode = 1;
      return;
    }
    const json = args.values.get('output-format') === 'json';
    if (!json) process.stdout.write(`Modelos em ${providerLabel(providerFilter)}...\n`);
    const discovered = await discoverModels(providerFilter, loaded.config);
    if (discovered.error) {
      process.stderr.write(`Não foi possível listar (${discovered.error}).\n`);
      process.exitCode = 1;
      return;
    }
    if (json) {
      process.stdout.write(JSON.stringify(discovered.models) + '\n');
      return;
    }
    if (!discovered.models.length) {
      process.stdout.write('O provedor não retornou modelos.\n');
      return;
    }
    for (const model of discovered.models) {
      process.stdout.write(`  ${P.fg(c().accent)(model.id)}${model.label ? `  ${P.fg(c().muted)(model.label)}` : ''}\n`);
    }
    return;
  }

  if (providerFilter && !KNOWN_PROVIDERS.has(providerFilter)) {
    process.stderr.write(`Unknown provider "${providerFilter}". Try: ${[...KNOWN_PROVIDERS].join(', ')}\n`);
    process.exitCode = 1;
    return;
  }

  const rows: string[] = [];
  let current = '';
  for (const model of MODELS) {
    if (providerFilter && model.provider !== providerFilter) continue;
    if (model.provider !== current) {
      current = model.provider;
      rows.push('', P.bold(P.fg(c().primary)(PROVIDER_LABELS[model.provider] ?? model.provider)));
    }
    const tag = model.local ? P.fg(c().success)('local') : model.freeTier ? P.fg(c().accent)('grátis') : '';
    const price = model.local || model.freeTier ? '' : `$${model.inputPrice}/$${model.outputPrice}`;
    const meta = [P.fg(c().dim)(`${Math.round(model.contextWindow / 1000)}k ctx`), tag, price && P.fg(c().dim)(price)]
      .filter(Boolean)
      .join(' ');
    rows.push(`  ${P.fg(c().accent)(padEnd(model.id, 28))}${P.fg(c().muted)(padEnd(model.label, 22))}${meta}`);
  }
  rows.push('', P.fg(c().dim)('Modelos mudam: use `nexuscode models --remote --provider <id>` para listar ao vivo.'));
  process.stdout.write(`${rows.join('\n')}\n`);
}

async function runProviderSetup(args: ParsedArgs): Promise<void> {
  if (args.flags.has('stdin')) {
    if (process.stdin.isTTY) throw new Error('Pipe provider settings as JSON via stdin. Never put API keys in command arguments.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 16384) throw new Error('Provider settings exceed 16 KiB.');
      chunks.push(bytes);
    }
    let input: unknown;
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new Error('Invalid settings JSON.'); }
    configureProvider(input);
  } else {
    if (!process.stdin.isTTY) throw new Error('Use an interactive terminal or providers configure --stdin.');
    const ui = new TerminalUI();
    try {
      const settings = providerSettings();
      const id = args.positional[2] ?? await selectFromList(ui, 'Configurar provedor',
        settings.map(item => ({ value: item.id, label: item.label })));
      if (!id) return;
      const current = settings.find(item => item.id === id);
      if (!current) throw new Error('Unknown provider.');
      const baseURL = await promptPlain(ui, 'URL base ›', current.baseURL);
      if (!baseURL) return;
      const model = await promptPlain(ui, 'ID do modelo ›', current.model);
      if (!model) return;
      ui.hint(current.hasKey ? 'Chave: Enter mantém a atual.' : 'Chave: opcional somente para servidores locais.');
      const apiKey = await promptSecret(ui, 'API key ›', true);
      configureProvider({ id, baseURL, model, apiKey });
    } finally { ui.dispose(); }
  }
  process.stdout.write(args.values.get('output-format') === 'json' ? '{"saved":true}\n' : 'Provider saved. Use nexuscode models --remote to check the connection.\n');
}

async function runProvidersCommand(): Promise<void> {
  const loaded = loadConfig();
  const ui = new TerminalUI();
  const local = await probeLocalRuntimes(1000);
  const rows: string[] = [];
  const current = loaded.config.provider;

  rows.push(P.bold(P.fg(c().primary)('Local — grátis, offline')));
  for (const runtime of local) {
    const mark = runtime.available ? P.fg(c().success)('●') : P.fg(c().dim)('○');
    const status = runtime.available
      ? `${runtime.models.length} modelo(s) · ${runtime.baseURL}`
      : `${runtime.baseURL} · parado`;
    rows.push(
      `  ${mark} ${P.fg(c().text)(padEnd(runtime.label, 12))}${P.fg(c().muted)(status)}` +
        `${runtime.id === current ? P.fg(c().accent)('  ← padrão') : ''}`,
    );
  }

  rows.push('', P.bold(P.fg(c().primary)('Nuvem grátis')));
  for (const preset of PROVIDER_PRESETS.filter((item) => item.group === 'free')) {
    const hasKey = Boolean(credentialFor(preset.id));
    const mark = hasKey ? P.fg(c().success)('✓') : P.fg(c().dim)('·');
    rows.push(
      `  ${mark} ${P.fg(c().text)(padEnd(preset.label, 14))}${P.fg(c().muted)(preset.blurb)}` +
        `${preset.id === current ? P.fg(c().accent)('  ← padrão') : ''}`,
    );
  }

  rows.push('', P.bold(P.fg(c().primary)('Pagos')));
  for (const preset of PROVIDER_PRESETS.filter((item) => item.group === 'paid')) {
    const hasKey = Boolean(credentialFor(preset.id));
    const mark = hasKey ? P.fg(c().success)('✓') : P.fg(c().dim)('·');
    rows.push(
      `  ${mark} ${P.fg(c().text)(padEnd(preset.label, 14))}${P.fg(c().muted)(preset.blurb)}` +
        `${preset.id === current ? P.fg(c().accent)('  ← padrão') : ''}`,
    );
  }

  ui.lines(
    box(rows, {
      title: P.gradient('Providers'),
      titleRight: P.fg(c().dim)(`padrão: ${loaded.config.provider}`),
      width: Math.min(ui.columns - 4, 96),
      borderColor: P.fg(c().border),
      margin: 2,
    }),
  );
  ui.hint('Use: nexuscode --provider <id> --model <modelo> · nexuscode local para testar modelos locais');
  ui.hint('Configurar URL, modelo e chave: nexuscode providers configure · catálogo: nexuscode models');
  ui.blank();
}

async function runLocalCommand(): Promise<void> {
  const ui = new TerminalUI();
  ui.hint('Procurando runtimes locais em localhost...');
  const local = await probeLocalRuntimes(1200);
  const running = local.filter((runtime) => runtime.available);
  if (!running.length) {
    for (const line of localHintLines()) ui.hint(line);
    ui.blank();
    return;
  }
  for (const runtime of running) {
    ui.line(`  ${P.fg(c().success)('●')} ${P.bold(runtime.label)} ${P.fg(c().dim)(runtime.baseURL)}`);
    for (const model of runtime.models.slice(0, 20)) {
      ui.line(`      ${P.fg(c().accent)(model)}`);
    }
    ui.line(
      `      ${P.fg(c().dim)('usar: ')}${P.fg(c().muted)(`nexuscode --provider ${runtime.id} --model ${runtime.models[0] ?? 'local-model'}`)}`,
    );
  }
  if (running[0]) {
    ui.blank();
    ui.hint(`Aplicar como padrão: nexuscode config set provider ${running[0].id}`);
    ui.hint(`                    nexuscode config set model ${running[0].models[0] ?? 'local-model'}`);
  }
  ui.blank();
}

function localHintLines(): string[] {
  return [
    'Nenhum runtime local respondeu. Para rodar de graça e offline:',
    '  Ollama     install em ollama.com → `ollama pull qwen3-coder`',
    '  LM Studio  lmstudio.ai → carregue um modelo → iniciar servidor (1234)',
    '  llama.cpp  `llama-server -m modelo.gguf --port 8080`',
    '  vLLM       `vllm serve <modelo>` (8000)',
    'Depois rode `nexuscode local` de novo.',
  ];
}

function runCompletionCommand(args: ParsedArgs): void {
  const sub = args.positional[1];
  if (sub === 'install') {
    const shellArg = (args.positional[2] ?? detectShell() ?? '') as Shell | '';
    if (!SHELLS.includes(shellArg as Shell)) {
      process.stderr.write('Uso: nexuscode completion install [bash|zsh|fish] [--write]\n');
      process.exitCode = 1;
      return;
    }
    const result = installCompletion(shellArg as Shell, { write: args.flags.has('write') });
    process.stdout.write(`  ✓ completion ${shellArg} → ${result.path}\n`);
    for (const line of result.instructions) process.stdout.write(`  ${line}\n`);
    return;
  }
  const shell = (sub && SHELLS.includes(sub as Shell) ? sub : detectShell()) as Shell | null;
  if (!shell) {
    process.stderr.write('Não identifiquei seu shell. Use: nexuscode completion bash|zsh|fish\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(completionScript(shell));
}

function runCompleteWords(args: ParsedArgs): void {
  const kind = args.positional[1] ?? '';
  const words = kind === 'sessions' ? listSessions(40).map((session) => session.id) : completionWords(kind);
  process.stdout.write(words.length ? `${words.join('\n')}\n` : '');
}

function runSessionsCommand(args: ParsedArgs): void {
  const query = args.positional.slice(1).join(' ').trim();
  const format = args.values.get('output-format') ?? 'text';
  if (format !== 'text' && format !== 'json') {
    process.stderr.write('Use text or json for the sessions output format.\n');
    process.exitCode = 1;
    return;
  }
  const showId = args.values.get('show');
  if (showId) {
    const session = loadSession(showId);
    if (!session) {
      process.stderr.write(`Session ${showId} not found.\n`);
      process.exitCode = 1;
      return;
    }
    const { id, title, cwd, provider, model } = session;
    const messages = session.messages.map((message) => ({ role: message.role, text: textOf(message) }))
      .filter((message) => message.text.trim());
    if (format === 'json') {
      process.stdout.write(`${JSON.stringify({ id, title, cwd, provider, model, messages })}\n`);
    } else {
      process.stdout.write(`${title}\n\n${messages.map(({ role, text }) => `${role}: ${text}`).join('\n\n')}\n`);
    }
    return;
  }
  const sessions = listSessions(30, query);
  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(sessions, null, 2)}\n`);
    return;
  }
  if (!sessions.length) {
    process.stdout.write(query ? 'No matching sessions.\n' : 'No saved sessions yet.\n');
    return;
  }
  for (const session of sessions) {
    process.stdout.write(
      `${session.id}  ${P.fg(c().text)(truncate(session.title, 56))}  ${P.fg(c().dim)(`${session.messages} msgs · ${session.model} · ${new Date(session.updatedAt).toLocaleString()}`)}\n`,
    );
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const [command] = args.positional;

  if (args.flags.has('version')) {
    process.stdout.write(`${versionLine()}\n`);
    return;
  }
  if (args.flags.has('help') || (command === 'help' && !args.flags.has('print'))) {
    printHelp();
    return;
  }

  if (args.errors.length) {
    process.stderr.write(`${args.errors.join('\n')}\nRun \`nexuscode --help\` for the available options.\n`);
    process.exitCode = 1;
    return;
  }

  const unknownFlags = [...args.flags]
    .filter((flag) => flag.startsWith('unknown:'))
    .map((flag) => flag.slice('unknown:'.length));
  if (unknownFlags.length) {
    const shown = unknownFlags.map((flag) => (flag.length === 1 ? `-${flag}` : `--${flag}`));
    process.stderr.write(
      `Unknown option${shown.length === 1 ? '' : 's'}: ${shown.join(', ')}\n` +
        'Run `nexuscode --help` for the available options.\n',
    );
    process.exitCode = 1;
    return;
  }

  if (args.flags.has('stdin') && !args.flags.has('print') && !(command === 'providers' && args.positional[1] === 'configure')) {
    process.stderr.write('Use --stdin with -p or --print.\n');
    process.exitCode = 1;
    return;
  }

  const providerFlag = args.values.get('provider');
  if (providerFlag && !KNOWN_PROVIDERS.has(providerFlag)) {
    process.stderr.write(`Unknown provider "${providerFlag}". Try: ${[...KNOWN_PROVIDERS].join(', ')}\n`);
    process.exitCode = 1;
    return;
  }

  const permissionMode = args.values.get('mode');
  if (permissionMode && !['ask', 'accept-edits', 'plan', 'yolo'].includes(permissionMode)) {
    process.stderr.write(`Unknown permission mode "${permissionMode}". Use ask, accept-edits, plan or yolo.\n`);
    process.exitCode = 1;
    return;
  }

  if (args.values.get('cwd')) {
    const target = resolve(args.values.get('cwd')!);
    if (!existsSync(target)) {
      process.stderr.write(`Directory not found: ${target}\n`);
      process.exitCode = 1; return;
    }
    process.chdir(target);
  }
  if (args.values.get('theme') && !(args.values.get('theme')! in THEMES)) {
    process.stderr.write(`Unknown theme. Try: ${Object.keys(THEMES).join(', ')}\n`);
    process.exitCode = 1; return;
  }
  setColorSupport(detectColorSupport());

  if (args.flags.has('print')) {
    await startPrint(args, args.positional.join(' ').trim() || undefined);
    return;
  }

  switch (command) {
    case 'demo':
      await runDemo(args);
      return;
    case 'doctor':
      await runDoctorCommand(args);
      return;
    case 'auth':
    case 'login':
    case 'logout':
      await runAuthCommand(args, command === 'auth' ? args.positional[1] : command);
      return;
    case 'config':
      runConfigCommand(args, args.positional[1]);
      return;
    case 'models':
      await runModelsCommand(args);
      return;
    case 'providers':
      if (args.positional[1] === 'configure') await runProviderSetup(args);
      else if (args.values.get('output-format') === 'json') process.stdout.write(JSON.stringify(providerSettings()) + '\n');
      else await runProvidersCommand();
      return;
    case 'local':
      await runLocalCommand();
      return;
    case 'completion':
      runCompletionCommand(args);
      return;
    case '__complete':
      runCompleteWords(args);
      return;
    case 'sessions':
      runSessionsCommand(args);
      return;
    case 'resume': {
      const id = args.positional[1];
      if (id) args.values.set('resume', id);
      else args.flags.add('resume-latest');
      await startChat(args, args.positional.slice(2).join(' ') || undefined);
      return;
    }
    case 'init': {
      const result = await writeInitFile(process.cwd());
      clearProjectSnapshotCache();
      const ui = new TerminalUI();
      if (result.created) ui.success(`Wrote ${result.path}`);
      else ui.warn(`${result.path} already exists — leaving it untouched.`);
      return;
    }
    case 'theme': {
      const ui = new TerminalUI();
      const name = args.positional[1] as ThemeName | undefined;
      if (!name) {
        for (const [key, definition] of Object.entries(THEMES)) {
          const active = key === loadedTheme();
          ui.line(`  ${active ? P.fg(c().success)('●') : P.fg(c().dim)('○')} ${P.fg(c().text)(padEnd(key, 10))}${P.fg(c().muted)(definition.description)}`);
        }
        return;
      }
      if (!(name in THEMES)) {
        process.stderr.write(`Unknown theme. Try: ${Object.keys(THEMES).join(', ')}\n`);
        process.exitCode = 1; return;
      }
      const loaded = loadConfig();
      loaded.config.theme = name;
      saveConfig(loaded.config);
      ui.success(`Theme set to ${name} for future sessions.`);
      return;
    }
    case 'mcp': {
      const loaded = loadConfig();
      const names = Object.keys(loaded.config.mcpServers ?? {});
      if (!names.length) {
        process.stdout.write('No MCP servers configured. Add them under mcpServers in the config.\n');
        return;
      }
      const bundle = await loadMcpServers(loaded.config, (message) => process.stderr.write(`▲ ${message}\n`));
      for (const server of bundle.servers) process.stdout.write(`${server.name}: ${server.toolCount} tools\n`);
      bundle.close();
      return;
    }
    case 'delete': {
      const id = args.positional[1];
      if (!id) {
        process.stderr.write('Usage: nexuscode delete <session-id>\n');
        process.exitCode = 1; return;
      }
      process.stdout.write(deleteSession(id) ? `Deleted ${id}\n` : `Session ${id} not found\n`);
      return;
    }
    default:
      break;
  }

  const prompt = args.positional.join(' ').trim() || undefined;
  await startChat(args, prompt);
}

function loadedTheme(): string {
  try {
    return loadConfig().config.theme;
  } catch {
    return DEFAULT_CONFIG.theme;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${P.fg(c().error)('nexuscode:')} ${message}\n`);
  process.exitCode = 1; return;
});
