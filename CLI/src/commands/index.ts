/** Slash commands available inside a session. */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND } from '../ui/brand.ts';
import { createPainter, theme, THEMES, type ThemeName } from '../ui/theme.ts';
import { box, padEnd, truncate, wrap } from '../ui/layout.ts';
import { permissionModeLabel } from '../core/permissions.ts';
import { listSessions, loadSession, type SessionData } from '../core/sessions.ts';
import { estimateMessagesTokens } from '../core/messages.ts';
import { estimateCost, formatCost, modelsFor, resolveModel } from '../core/models.ts';
import { paths } from '../core/paths.ts';
import { clearProjectSnapshotCache, projectSnapshotAsync } from '../core/project.ts';
import { discoverModels } from '../core/discovery.ts';
import { credentialFor, isKeyless } from '../core/auth.ts';
import { PROVIDER_PRESETS } from '../llm/index.ts';
import { DEFAULT_TIPS } from '../ui/banner.ts';
import { defaultModelFor } from '../core/config.ts';
import type { CommandHost } from '../cli/host.ts';
import { customSlashCommands } from './custom.ts';
import { memoryCommand } from './memory.ts';
import { rewindCommand } from './rewind.ts';

const P = createPainter();

export type CommandResult = string;

export interface SlashCommand {
  name: string;
  aliases?: string[];
  summary: string;
  usage?: string;
  /** Built in, or loaded from `.nexuscode/commands` / the user commands dir. */
  source?: 'builtin' | 'project' | 'user';
  run(host: CommandHost, args: string[]): Promise<CommandResult> | CommandResult;
}

function c() {
  return theme().colors;
}

function section(title: string): string {
  return P.bold(P.fg(c().primary)(title));
}

export const COMMANDS: SlashCommand[] = [
  memoryCommand,
  rewindCommand,
  {
    name: 'help',
    aliases: ['?'],
    summary: 'Show commands and keyboard shortcuts',
    run: (host) => {
      const rows = slashCommands(host.cwd).filter((cmd) => cmd.name !== 'quit').map((cmd) => {
        const name = `${cmd.name}${cmd.usage ? ` ${cmd.usage}` : ''}`;
        const origin = cmd.source && cmd.source !== 'builtin' ? P.fg(c().dim)(` · ${cmd.source}`) : '';
        return `${P.fg(c().accent)(padEnd(name, 22))}${P.fg(c().muted)(cmd.summary)}${origin}`;
      });
      host.ui.blank();
      host.ui.lines(
        box([section('Commands'), '', ...rows], {
          width: Math.min(host.ui.columns - 4, 96),
          borderColor: P.fg(c().border),
          margin: 2,
        }),
      );
      host.ui.blank();
      host.ui.lines(
        box(
          [
            section('Keys'),
            '',
            `${P.fg(c().accent)(padEnd('enter', 16))}${P.fg(c().muted)('send message')}`,
            `${P.fg(c().accent)(padEnd('ctrl+j', 16))}${P.fg(c().muted)('new line')}`,
            `${P.fg(c().accent)(padEnd('tab', 16))}${P.fg(c().muted)('complete commands and paths')}`,
            `${P.fg(c().accent)(padEnd('↑ / ↓', 16))}${P.fg(c().muted)('history')}`,
            `${P.fg(c().accent)(padEnd('ctrl+r', 16))}${P.fg(c().muted)('search history for the typed text')}`,
            `${P.fg(c().accent)(padEnd('esc', 16))}${P.fg(c().muted)('clear input / interrupt a turn')}`,
            `${P.fg(c().accent)(padEnd('ctrl+c', 16))}${P.fg(c().muted)('interrupt, twice to exit')}`,
            `${P.fg(c().accent)(padEnd('ctrl+← / →', 16))}${P.fg(c().muted)('move by word')}`,
            `${P.fg(c().accent)(padEnd('!command', 16))}${P.fg(c().muted)('run a shell command directly')}`,
          ],
          { width: Math.min(host.ui.columns - 4, 96), borderColor: P.fg(c().border), margin: 2 },
        ),
      );
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'clear',
    aliases: ['new'],
    summary: 'Start a fresh conversation',
    run: (host) => {
      host.resetSession();
      host.ui.clear();
      host.ui.success(`New session ${P.fg(c().dim)(host.session.id)}`);
      return 'continue';
    },
  },
  {
    name: 'compact',
    summary: 'Summarise the conversation to free context',
    run: async (host) => {
      await host.compact();
      return 'continue';
    },
  },
  {
    name: 'cost',
    aliases: ['usage'],
    summary: 'Show token usage and estimated cost',
    run: (host) => {
      const model = resolveModel(host.providerId, host.model);
      const used = estimateMessagesTokens(host.session.messages);
      const pct = Math.min(100, (used / model.contextWindow) * 100);
      const cost = estimateCost(host.providerId, host.model, host.session.usage);
      const barWidth = 34;
      const filled = Math.round((pct / 100) * barWidth);
      const bar = P.fg(c().primary)('█'.repeat(filled)) + P.fg(c().border)('░'.repeat(barWidth - filled));
      host.ui.blank();
      host.ui.lines(
        box(
          [
            `${P.fg(c().muted)('model')}     ${P.fg(c().text)(model.label)} ${P.fg(c().dim)(`(${model.contextWindow.toLocaleString()} ctx)`)}`,
            `${P.fg(c().muted)('context')}   ${bar} ${P.fg(c().text)(`${pct.toFixed(0)}%`)}`,
            `${P.fg(c().muted)('tokens')}    ${P.fg(c().text)(used.toLocaleString())} estimated now · ${P.fg(c().text)((host.session.usage.inputTokens + host.session.usage.outputTokens).toLocaleString())} billed`,
            `${P.fg(c().muted)('cost')}      ${P.fg(c().success)(formatCost(cost))} ${P.fg(c().dim)('(estimate)')}`,
            `${P.fg(c().muted)('turns')}     ${P.fg(c().text)(String(host.session.turns))}`,
          ],
          { title: 'Usage', width: Math.min(host.ui.columns - 4, 82), borderColor: P.fg(c().border), margin: 2 },
        ),
      );
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'model',
    usage: '[name]',
    summary: 'Show or switch the model',
    run: async (host, args) => {
      const name = args.join(' ').trim();
      if (!name) {
        const known = modelsFor(host.providerId);
        host.ui.blank();
        host.ui.info(`${P.fg(c().text)('Atual:')} ${P.bold(host.model)} ${P.fg(c().dim)(`via ${host.providerId}`)}`);
        if (known.length) {
          host.ui.hint('Catálogo:');
          for (const model of known) {
            const tag = model.local ? P.fg(c().success)('local') : model.freeTier ? P.fg(c().accent)('grátis') : P.fg(c().dim)(`$${model.inputPrice}/$${model.outputPrice}`);
            host.ui.line(`  ${P.fg(c().accent)(padEnd(model.id, 28))}${P.fg(c().muted)(padEnd(model.label, 22))}${tag}`);
          }
        }
        host.ui.hint(`Consultando ${host.providerId}...`);
        const discovered = await discoverModels(host.providerId, host.config);
        if (discovered.error) {
          host.ui.hint(`Sem lista ao vivo (${discovered.error}).`);
        } else if (discovered.models.length) {
          const extras = discovered.models
            .map((model) => model.id)
            .filter((id) => !known.some((model) => model.id === id))
            .slice(0, 20);
          if (extras.length) {
            host.ui.hint('Disponíveis agora no provedor:');
            for (const id of extras) host.ui.line(`  ${P.fg(c().muted)(id)}`);
          }
        }
        host.ui.hint('Troque com /model <nome>, /login para chaves, ou `nexuscode providers`.');
        return 'continue';
      }
      await host.setModel(name);
      return 'continue';
    },
  },
  {
    name: 'provider',
    usage: '[id]',
    summary: 'Show or switch the API provider',
    run: async (host, args) => {
      const id = args[0];
      if (!id) {
        host.ui.blank();
        host.ui.info(`Atual: ${P.bold(host.providerId)}`);
        host.ui.hint('Grátis e local primeiro — nexuscode providers mostra tudo.');
        for (const preset of PROVIDER_PRESETS) {
          const ready = preset.local || isKeyless(preset.id) || Boolean(credentialFor(preset.id));
          const mark = ready ? P.fg(c().success)('✓') : P.fg(c().dim)('·');
          const current = preset.id === host.providerId ? P.fg(c().accent)(' ←') : '';
          host.ui.line(
            `  ${mark} ${P.fg(c().text)(padEnd(preset.id, 12))}${P.fg(c().muted)(truncate(preset.blurb, 52))}${current}`,
          );
        }
        host.ui.blank();
        host.ui.hint('Troque com /provider <id>; chaves com /login.');
        return 'continue';
      }
      if (!PROVIDER_PRESETS.some(preset => preset.id === id)) {
        host.ui.error('Unknown provider. Use /provider to list supported providers.');
        return 'continue';
      }
      const model = id === host.providerId ? host.model : host.config.providers[id]?.model ?? defaultModelFor(id);
      if (!model) {
        host.ui.error('Configure a model first with nexuscode providers configure.');
        return 'continue';
      }
      await host.setModel(model, id);
      return 'continue';
    },
  },
  {
    name: 'theme',
    usage: '[name]',
    summary: 'Switch the colour palette',
    run: (host, args) => {
      const name = args[0] as ThemeName | undefined;
      if (!name) {
        host.ui.blank();
        for (const [key, themeDef] of Object.entries(THEMES)) {
          const active = key === host.config.theme;
          const mark = active ? P.fg(c().success)('●') : P.fg(c().dim)('○');
          const swatch = themeDef.colors.gradient
            .map((hex) => createPainter(themeDef.name === 'mono' ? 'ansi16' : undefined).fg(hex)('██'))
            .join('');
          host.ui.line(`  ${mark} ${P.fg(c().text)(padEnd(key, 10))}${swatch}  ${P.fg(c().muted)(themeDef.description)}`);
        }
        return 'continue';
      }
      if (!(name in THEMES)) {
        host.ui.error(`Unknown theme "${name}". Try: ${Object.keys(THEMES).join(', ')}`);
        return 'continue';
      }
      host.setTheme(name);
      return 'continue';
    },
  },
  {
    name: 'permissions',
    aliases: ['permission', 'mode'],
    usage: '[ask|accept-edits|plan|yolo]',
    summary: 'Inspect or change what runs without asking',
    run: (host, args) => {
      const target = args[0];
      const modes = ['ask', 'accept-edits', 'plan', 'yolo'] as const;
      if (target && (modes as readonly string[]).includes(target)) {
        host.setMode(target as (typeof modes)[number]);
      }
      host.ui.blank();
      const rows = [
        `${P.fg(c().muted)('mode')}   ${P.fg(c().text)(permissionModeLabel(host.mode))}`,
        `${P.fg(c().muted)('allow')}  ${P.fg(c().text)(host.config.permissions.allow.join(', ') || '—')}`,
        `${P.fg(c().muted)('deny')}   ${P.fg(c().text)(host.config.permissions.deny.join(', ') || '—')}`,
        '',
        `${P.fg(c().dim)('ask')} reads free, writes/commands ask · ${P.fg(c().dim)('accept-edits')} writes free · ${P.fg(c().dim)('plan')} read-only · ${P.fg(c().dim)('yolo')} no prompts`,
      ];
      host.ui.lines(
        box(rows, { title: 'Permissions', width: Math.min(host.ui.columns - 4, 92), borderColor: P.fg(c().border), margin: 2 }),
      );
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'plan',
    summary: 'Toggle plan mode (read-only)',
    run: (host) => {
      host.setMode(host.mode === 'plan' ? 'ask' : 'plan');
      return 'continue';
    },
  },
  {
    name: 'init',
    summary: 'Create NEXUSCODE.md with project instructions',
    run: async (host) => {
      const target = join(host.cwd, 'NEXUSCODE.md');
      if (existsSync(target)) {
        host.ui.warn('NEXUSCODE.md already exists — leaving it untouched.');
        return 'continue';
      }
      const snapshot = await projectSnapshotAsync(host.cwd);
      const lines = [
        `# ${snapshot.topLevel.length ? (host.cwd.split(/[\\/]/).pop() ?? 'Project') : 'Project'}`,
        '',
        '## What this is',
        '',
        '<!-- One or two sentences the agent should know before touching code. -->',
        '',
        '## Commands',
        '',
        '```bash',
        `# install: ${snapshot.packageManager === 'pnpm' ? 'pnpm install' : snapshot.packageManager === 'yarn' ? 'yarn' : snapshot.packageManager === 'bun' ? 'bun install' : 'npm install'}`,
        '# test:',
        '# lint:',
        '# build:',
        '```',
        '',
        '## Conventions',
        '',
        `- Stack: ${snapshot.languageHints.join(', ') || 'TBD'}`,
        '- Style: match the surrounding code.',
        '- Tests live next to the code they cover.',
        '',
        '## Do not',
        '',
        '- Commit or push without being asked.',
        '- Edit generated files.',
        '',
      ];
      if (snapshot.git) lines.splice(2, 0, `Branch: \`${snapshot.git.branch}\` · ${snapshot.git.dirty} uncommitted change(s)`, '');
      writeFileSync(target, lines.join('\n'), 'utf8');
      clearProjectSnapshotCache();
      host.ui.success(`Wrote ${P.fg(c().muted)('NEXUSCODE.md')} — edit it so future sessions know the rules.`);
      return 'continue';
    },
  },
  {
    name: 'resume',
    usage: '[id]',
    summary: 'Reopen an earlier session',
    run: async (host, args) => {
      const id = args[0];
      if (!id) {
        const sessions = listSessions(10);
        if (!sessions.length) {
          host.ui.hint('No saved sessions yet.');
          return 'continue';
        }
        host.ui.blank();
        for (const session of sessions) {
          host.ui.line(`  ${P.fg(c().accent)(session.id)} ${P.fg(c().text)(truncate(session.title, 44))} ${P.fg(c().dim)(`${session.messages} msgs`)}`);
        }
        host.ui.hint('Resume with /resume <id>.');
        return 'continue';
      }
      const ok = await host.resume(id);
      if (ok) host.ui.success(`Resumed ${P.fg(c().dim)(id)}`);
      return 'continue';
    },
  },
  {
    name: 'sessions',
    usage: '[query]',
    summary: 'List or search saved sessions',
    run: (host, args) => {
      const query = args.join(' ');
      const sessions = listSessions(20, query);
      if (!sessions.length) {
        host.ui.hint(query ? 'No matching sessions.' : 'No saved sessions yet.');
        return 'continue';
      }
      host.ui.blank();
      for (const session of sessions) {
        host.ui.line(
          `  ${P.fg(c().accent)(session.id)} ${P.fg(c().text)(truncate(session.title, 48))} ${P.fg(c().dim)(`${session.messages} msgs · ${session.model}`)}`,
        );
      }
      return 'continue';
    },
  },
  {
    name: 'export',
    usage: '[path]',
    summary: 'Write the transcript as Markdown',
    run: (host, args) => {
      const path = host.exportTranscript(args[0]);
      host.ui.success(`Transcript written to ${P.fg(c().muted)(path)}`);
      return 'continue';
    },
  },
  {
    name: 'doctor',
    summary: 'Check installation, auth, git and shell',
    run: async (host) => {
      await host.runDoctor();
      return 'continue';
    },
  },
  {
    name: 'about',
    summary: 'About NexusCode',
    run: (host) => {
      host.ui.about({
        version: BRAND.version,
        model: host.model,
        provider: host.providerId,
        cwd: host.cwd,
        mode: permissionModeLabel(host.mode),
      });
      host.ui.blank();
      host.ui.hint(`Tip: ${DEFAULT_TIPS[Math.floor(Math.random() * DEFAULT_TIPS.length)]}`);
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'login',
    usage: '[provider]',
    summary: 'Store an API key',
    run: async (host, args) => {
      await host.login(args[0]);
      return 'continue';
    },
  },
  {
    name: 'logout',
    usage: '[provider]',
    summary: 'Remove a stored API key',
    run: (host, args) => {
      host.logout(args[0]);
      return 'continue';
    },
  },
  {
    name: 'tools',
    summary: 'List the tools the model can use',
    run: (host) => {
      const base = [
        ['Read', 'read a file with line numbers'],
        ['Write', 'create or replace a file'],
        ['Edit', 'exact string replacement'],
        ['MultiEdit', 'several edits, applied atomically'],
        ['Bash', 'run a shell command'],
        ['Glob', 'find files by pattern'],
        ['Grep', 'search file contents'],
        ['LS', 'list a directory tree'],
        ['WebFetch', 'read a URL as text'],
        ['TodoWrite', 'maintain the plan'],
        ['Task', 'delegate to a subagent (explore or general)'],
      ];
      host.ui.blank();
      for (const [name, desc] of base) {
        host.ui.line(`  ${P.fg(c().primary)(padEnd(name!, 12))}${P.fg(c().muted)(desc!)}`);
      }
      const mcp = host.mcpTools();
      if (mcp.length) {
        host.ui.blank();
        host.ui.hint('From MCP servers:');
        for (const tool of mcp) {
          host.ui.line(`  ${P.fg(c().info)(padEnd(tool.name, 24))}${P.fg(c().muted)(truncate(tool.description, 50))}`);
        }
      }
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'mcp',
    summary: 'Show MCP servers and their tools',
    run: (host) => {
      const servers = Object.entries(host.config.mcpServers);
      host.ui.blank();
      if (!servers.length) {
        host.ui.hint('No MCP servers configured.');
        host.ui.hint('Add them under mcpServers in ~/.nexuscode/config.json.');
        return 'continue';
      }
      const tools = host.mcpTools();
      for (const [name, server] of servers) {
        const count = tools.filter((t) => t.server === name).length;
        host.ui.line(`  ${P.fg(c().success)('●')} ${P.fg(c().text)(padEnd(name, 16))}${P.fg(c().muted)(`${count} tools`)} ${P.fg(c().dim)(server.command)}`);
      }
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'status',
    summary: 'Session and environment status',
    run: async (host) => {
      const snapshot = await projectSnapshotAsync(host.cwd);
      host.ui.blank();
      host.ui.lines(
        box(
          [
            `${P.fg(c().muted)('session')}  ${P.fg(c().text)(host.session.id)}`,
            `${P.fg(c().muted)('cwd')}      ${P.fg(c().text)(host.cwd)}`,
            `${P.fg(c().muted)('git')}      ${P.fg(c().text)(snapshot.git ? `${snapshot.git.branch}${snapshot.git.dirty ? ` (+${snapshot.git.dirty})` : ''}` : 'none')}`,
            `${P.fg(c().muted)('messages')} ${P.fg(c().text)(String(host.session.messages.length))} · ${P.fg(c().muted)('mode')} ${P.fg(c().text)(permissionModeLabel(host.mode))}`,
            `${P.fg(c().muted)('config')}   ${P.fg(c().text)(paths.config())}`,
          ],
          { title: 'Status', width: Math.min(host.ui.columns - 4, 92), borderColor: P.fg(c().border), margin: 2 },
        ),
      );
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'undo',
    summary: 'Restore the file changed by the last edit',
    run: (host) => {
      host.undo();
      return 'continue';
    },
  },
  {
    name: 'config',
    usage: '[list|path]',
    summary: 'Show configuration location and values',
    run: (host, args) => {
      if (args[0] === 'path') {
        host.ui.info(paths.config());
        return 'continue';
      }
      host.ui.blank();
      host.ui.hint(paths.config());
      host.ui.blank();
      const flat: Array<[string, string]> = [
        ['provider', host.providerId],
        ['model', host.model],
        ['theme', host.config.theme],
        ['permissions.mode', host.mode],
        ['agent.maxTurns', String(host.config.agent.maxTurns)],
        ['context.autoCompact', String(host.config.context.autoCompact)],
        ['ui.animations', String(host.config.ui.animations)],
        ['ui.reasoning', String(host.config.ui.reasoning)],
      ];
      for (const [key, value] of flat) {
        host.ui.line(`  ${P.fg(c().muted)(padEnd(key, 22))}${P.fg(c().text)(value)}`);
      }
      host.ui.blank();
      host.ui.hint('Change with: nexuscode config set <key> <value>');
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'shortcuts',
    summary: 'Keyboard shortcuts',
    run: (host) => {
      host.ui.blank();
      const rows: Array<[string, string]> = [
        ['enter', 'send'],
        ['ctrl+j', 'insert newline'],
        ['tab', 'complete'],
        ['esc', 'interrupt / clear'],
        ['ctrl+c', 'interrupt (twice: exit)'],
        ['ctrl+l', 'clear screen'],
        ['ctrl+u / ctrl+k', 'delete line / to end'],
        ['↑ ↓', 'history'],
        ['ctrl+r', 'find older prompts containing the typed text'],
      ];
      for (const [key, desc] of rows) {
        host.ui.line(`  ${P.fg(c().accent)(padEnd(key, 16))}${P.fg(c().muted)(desc)}`);
      }
      host.ui.blank();
      return 'continue';
    },
  },
  {
    name: 'quit',
    aliases: ['exit', 'q'],
    summary: 'Leave NexusCode',
    run: (host) => {
      host.quit();
      return 'exit';
    },
  },
];

/** Built-in commands plus the project's and the user's custom commands. */
export function slashCommands(cwd?: string): SlashCommand[] {
  const custom = cwd ? customSlashCommands(cwd) : [];
  if (!custom.length) return COMMANDS;
  const taken = new Set(COMMANDS.flatMap((cmd) => [cmd.name, ...(cmd.aliases ?? [])]));
  return [...COMMANDS, ...custom.filter((cmd) => !taken.has(cmd.name))];
}

export function findCommand(name: string, cwd?: string): SlashCommand | undefined {
  const key = name.replace(/^\//, '').toLowerCase();
  return slashCommands(cwd).find((cmd) => cmd.name === key || cmd.aliases?.includes(key));
}

export function commandNames(cwd?: string): string[] {
  return slashCommands(cwd).flatMap((cmd) => [cmd.name, ...(cmd.aliases ?? [])]).map((name) => `/${name}`);
}

export function parseCommandLine(input: string, cwd?: string): { command: SlashCommand; args: string[] } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;
  const [head, ...rest] = trimmed.split(/\s+/);
  const command = findCommand(head ?? '', cwd);
  if (!command) return null;
  return { command, args: rest };
}

export { loadSession, type SessionData, box, wrap };
