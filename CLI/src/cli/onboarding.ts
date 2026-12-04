/**
 * First-run setup and login.
 *
 * The flow starts with the cheapest option — a local runtime — and only then
 * offers cloud free tiers, paid APIs and custom endpoints. Model names are
 * pulled live from the provider whenever it exposes a `/models` endpoint.
 */
import { createPainter, theme } from '../ui/theme.ts';
import { acquireRawInput } from '../ui/input.ts';
import { box, padEnd } from '../ui/layout.ts';
import { credentialFor, isKeyless, maskKey, saveCredential } from '../core/auth.ts';
import { defaultModelFor, saveConfig, type Config } from '../core/config.ts';
import { modelsFor, resolveModel } from '../core/models.ts';
import { discoverModels } from '../core/discovery.ts';
import { localSetupHint, probeLocalRuntimes, type LocalRuntime } from '../core/local.ts';
import { PROVIDER_PRESETS, providerLabel, type ProviderGroup } from '../llm/index.ts';
import { renderMark } from '../ui/logo.ts';
import { BRAND } from '../ui/brand.ts';
import type { TerminalUI } from './ui.ts';

const P = createPainter();

function c() {
  return theme().colors;
}

export interface SelectOption {
  label: string;
  value: string;
  hint?: string;
}

/** Arrow-key menu. Falls back to the first option when stdin is not a TTY. */
export async function selectFromList(
  ui: TerminalUI,
  title: string,
  options: SelectOption[],
  initialIndex = 0,
): Promise<string> {
  if (!options.length) return '';
  if (!ui.stdin.isTTY) return options[Math.max(0, Math.min(options.length - 1, initialIndex))]?.value ?? options[0]!.value;
  const stdin = ui.stdin;
  const stdout = ui.stdout;
  let index = Math.max(0, Math.min(options.length - 1, initialIndex));

  const draw = (firstDraw: boolean) => {
    const lines: string[] = [P.bold(P.fg(c().text)(title)), ''];
    options.forEach((option, i) => {
      const active = i === index;
      const pointer = active ? P.fg(c().primary)('❯') : ' ';
      const label = active ? P.bold(P.fg(c().text)(option.label)) : P.fg(c().muted)(option.label);
      const hint = option.hint ? P.fg(c().dim)(`  ${option.hint}`) : '';
      lines.push(`${pointer} ${label}${hint}`);
    });
    lines.push('');
    lines.push(P.fg(c().dim)('↑↓ choose · enter confirm · esc cancel'));
    if (!firstDraw) stdout.write(`\x1b[${lines.length}A`);
    stdout.write(`\r\x1b[0J${lines.join('\n')}`);
  };

  const releaseRaw = acquireRawInput(stdin);
  stdin.resume();
  stdin.setEncoding('utf8');
  draw(true);
  return new Promise<string>((resolve) => {
    const total = options.length + 4;
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.pause();
      releaseRaw();
    };
    const onData = (data: string) => {
      if (data === '\x1b[A' || data === '\x1bOA' || data === 'k') {
        index = (index - 1 + options.length) % options.length;
        draw(false);
      } else if (data === '\x1b[B' || data === '\x1bOB' || data === 'j') {
        index = (index + 1) % options.length;
        draw(false);
      } else if (data === '\r' || data === '\n') {
        cleanup();
        stdout.write(`\x1b[${total}A\r\x1b[0J`);
        const chosen = options[index]!;
        stdout.write(`  ${P.fg(c().success)('✓')} ${P.fg(c().text)(chosen.label)}\n`);
        resolve(chosen.value);
      } else if (data === '\x1b' || data === '\x03') {
        cleanup();
        stdout.write(`\x1b[${total}A\r\x1b[0J`);
        stdout.write(`  ${P.fg(c().warn)('■')} ${P.fg(c().muted)('cancelled')}\n`);
        resolve('');
      }
    };
    stdin.on('data', onData);
  });
}

/** Masked input for API keys. */
export async function promptSecret(ui: TerminalUI, label: string, cancelThrows = false): Promise<string> {
  const stdin = ui.stdin;
  const stdout = ui.stdout;
  stdout.write(`  ${P.fg(c().muted)(label)} `);
  if (!stdin.isTTY) {
    const answer = await new Promise<string>((resolve) => {
      stdin.setEncoding('utf8');
      stdin.once('data', (data) => resolve(String(data).trim()));
    });
    return answer;
  }
  const releaseRaw = acquireRawInput(stdin);
  stdin.resume();
  stdin.setEncoding('utf8');
  let value = '';
  return new Promise<string>((resolve, reject) => {
    const draw = () => {
      stdout.write(`\r\x1b[2K  ${P.fg(c().muted)(label)} ${'*'.repeat(Math.min(value.length, 48))}`);
    };
    const finish = (cancelled = false) => {
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.pause();
      releaseRaw();
      stdout.write('\n');
      if (cancelled && cancelThrows) reject(new Error('Configuration cancelled.'));
      else resolve(value.trim());
    };
    const onEnd = () => { value = ''; finish(true); };
    const onData = (data: string) => {
      if (data === '\r' || data === '\n') finish();
      else if (data === '\x03' || data === '\x1b') {
        value = '';
        finish(true);
      } else if (data === '\x7f' || data === '\b') {
        value = value.slice(0, -1);
        draw();
      } else if (!data.startsWith('\x1b')) {
        value = (value + data.replace(/[\x00-\x1f\x7f]/g, '')).slice(0, 8192);
        draw();
      }
    };
    stdin.on('data', onData);
    stdin.once('end', onEnd);
  });
}

/** Plain text question using the line editor (single line). */
export async function promptPlain(ui: TerminalUI, label: string, initialText = ''): Promise<string> {
  const { LineEditor } = await import('../ui/input.ts');
  const editor = new LineEditor({
    prompt: `  ${P.fg(c().muted)(label)} `,
    initialText,
    width: ui.columns,
    stdin: ui.stdin,
    stdout: ui.stdout,
  });
  const result = await editor.read();
  return result.type === 'submit' ? result.text.trim() : '';
}

export interface SetupResult {
  config: Config;
  provider: string;
  model: string;
}

type Group = 'local' | 'free' | 'paid' | 'custom';

export async function runOnboarding(ui: TerminalUI, config: Config, configPath: string): Promise<SetupResult> {
  ui.clear();
  ui.blank();
  ui.lines(renderMark(26).map((line) => `  ${line}`));
  ui.blank();
  ui.line(`  ${P.bold(P.gradient(BRAND.name))} ${P.fg(c().dim)(`v${BRAND.version}`)}`);
  ui.line(`  ${P.fg(c().muted)(BRAND.tagline)}`);
  ui.blank();
  ui.line(`  ${P.fg(c().text)('Vamos escolher o cérebro do seu terminal.')} ${P.fg(c().dim)('Local é grátis e offline; nuvem grátis é o próximo passo.')}`);
  ui.blank();

  ui.hint('Procurando runtimes locais…');
  const local = await probeLocalRuntimes(1100);
  const running = local.filter((runtime) => runtime.available);
  ui.write('\r\x1b[2K');

  const detected = detectProviderFromEnv();
  const groupOptions: SelectOption[] = [
    {
      value: 'local',
      label: 'Local — grátis e offline',
      hint: running.length
        ? `detectado: ${running.map((runtime) => runtime.label).join(', ')}`
        : 'nenhum runtime rodando (instruções na hora)',
    },
    {
      value: 'free',
      label: 'Nuvem grátis',
      hint: 'Groq · Gemini · Mistral · Cerebras · OpenRouter :free',
    },
    { value: 'paid', label: 'API paga', hint: 'Claude · GPT · DeepSeek' },
    { value: 'custom', label: 'Endpoint próprio', hint: 'qualquer URL compatível com OpenAI' },
  ];
  const groupInitial = running.length ? 0 : 1;
  let group = (await selectFromList(ui, 'Onde o modelo vai rodar?', groupOptions, groupInitial)) as Group | '';
  if (!group) group = 'free';

  let provider = 'groq';
  let model = '';
  let baseURL: string | undefined;
  let usedKey = '';

  if (group === 'local') {
    const options = local.map((runtime) => ({
      value: runtime.id,
      label: runtime.label,
      hint: runtime.available
        ? `${runtime.models.length} modelo(s) · ${runtime.baseURL}`
        : 'não está rodando',
    }));
    const preferred = local.findIndex((runtime) => runtime.available);
    const chosenId = await selectFromList(ui, 'Runtime local', options, preferred >= 0 ? preferred : 0);
    const runtime = local.find((item) => item.id === chosenId) ?? local[0]!;
    provider = runtime.id;
    if (!runtime.available) {
      ui.blank();
      for (const hint of localSetupHint()) ui.hint(hint);
      ui.blank();
    }
    model = await chooseLocalModel(ui, runtime, config);
  } else if (group === 'custom') {
    baseURL = (await promptPlain(ui, 'Base URL (ex: http://localhost:8000/v1)')) || 'http://localhost:8000/v1';
    provider = 'custom';
    usedKey = await askKey(ui, provider);
    model = (await promptPlain(ui, 'Nome do modelo')) || 'local-model';
  } else {
    const presets = PROVIDER_PRESETS.filter((preset) => preset.group === group);
    const presetInitial = Math.max(0, presets.findIndex((preset) => preset.id === detected));
    const chosen = await selectFromList(
      ui,
      group === 'free' ? 'Provedores com plano grátis' : 'Provedores pagos',
      presets.map((preset) => ({
        value: preset.id,
        label: preset.label,
        hint: `${preset.blurb}${preset.id === detected ? ' · chave no ambiente' : ''}`,
      })),
      presetInitial,
    );
    provider = chosen || presets[0]!.id;
    const preset = PROVIDER_PRESETS.find((item) => item.id === provider);
    if (preset?.keyUrl) ui.hint(`chave: https://${preset.keyUrl}`);
    usedKey = await askKey(ui, provider);
    model = await chooseCloudModel(ui, provider, config);
  }

  const next: Config = {
    ...config,
    provider,
    model,
    ...(baseURL
      ? { providers: { ...config.providers, [provider]: { ...(config.providers[provider] ?? {}), baseURL } } }
      : {}),
  };
  saveConfig(next);

  const resolved = resolveModel(provider, model);
  const cost = resolved.info?.local
    ? 'custo zero'
    : resolved.info?.freeTier
      ? 'plano grátis'
      : 'cobrado por uso';
  ui.blank();
  ui.line(
    `  ${P.fg(c().success)('✓')} ${P.fg(c().text)('Pronto.')} ` +
      `${P.fg(c().muted)(`${providerLabel(provider)} · ${model}`)} ${P.fg(c().dim)(`(${cost})`)}`,
  );
  ui.hint(`config: ${configPath}`);
  ui.blank();
  return { config: next, provider, model };
}

async function askKey(ui: TerminalUI, provider: string): Promise<string> {
  if (isKeyless(provider)) return '';
  const existing = credentialFor(provider);
  if (existing) {
    ui.hint(`Usando a chave já configurada para ${providerLabel(provider)} ${P.fg(c().dim)(`(${maskKey(existing.apiKey)})`)}.`);
    return existing.apiKey;
  }
  ui.blank();
  ui.line(`  ${P.fg(c().muted)(`Cole a API key de ${providerLabel(provider)}`)} ${P.fg(c().dim)('(fica em ~/.nexuscode/auth.json, modo 600)')}`);
  const key = await promptSecret(ui, 'key ›');
  if (!key) {
    ui.warn('Sem chave — você pode adicionar depois com `nexuscode auth login`.');
    return '';
  }
  saveCredential(provider, key);
  ui.success(`Chave salva para ${providerLabel(provider)}.`);
  return key;
}

async function chooseLocalModel(ui: TerminalUI, runtime: LocalRuntime, config: Config): Promise<string> {
  let models = runtime.models;
  if (!models.length) {
    ui.hint(`Perguntando a ${runtime.label} quais modelos ele serve…`);
    const discovered = await discoverModels(runtime.id, config);
    models = discovered.models.map((model) => model.id);
    if (discovered.error && !runtime.available) {
      ui.hint(discovered.error);
    }
  }
  if (!models.length) {
    const typed = await promptPlain(ui, 'Modelo (ex: qwen3-coder)');
    return typed || defaultModelFor(runtime.id);
  }
  const options = models.slice(0, 20).map((id) => ({ value: id, label: id, hint: 'local · custo zero' }));
  options.push({ value: '__other__', label: 'Digitar outro modelo', hint: '' });
  const chosen = await selectFromList(ui, `${runtime.label} · modelos disponíveis`, options, 0);
  if (chosen === '__other__') return (await promptPlain(ui, 'Modelo')) || defaultModelFor(runtime.id);
  return chosen || models[0]!;
}

async function chooseCloudModel(ui: TerminalUI, provider: string, config: Config): Promise<string> {
  ui.hint(`Buscando modelos disponíveis em ${providerLabel(provider)}…`);
  const discovered = await discoverModels(provider, config);
  const remoteIds = discovered.models.map((model) => model.id);
  if (discovered.error) {
    ui.hint(`Não foi possível listar os modelos (${discovered.error}); usando o catálogo local.`);
  }
  const known = modelsFor(provider);
  const ids: string[] = [];
  for (const id of [...remoteIds.slice(0, 12), ...known.map((info) => info.id)]) {
    if (!ids.includes(id)) ids.push(id);
  }
  if (!ids.length) {
    const typed = await promptPlain(ui, 'Modelo');
    return typed || defaultModelFor(provider);
  }
  const options = ids.slice(0, 14).map((id) => {
    const info = known.find((model) => model.id === id);
    const tags = [
      info?.freeTier ? 'grátis' : '',
      info ? `${Math.round(info.contextWindow / 1000)}k ctx` : '',
      info && !info.freeTier ? `$${info.inputPrice}/$${info.outputPrice}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return { value: id, label: info?.label ?? id, hint: tags };
  });
  options.push({ value: '__other__', label: 'Digitar outro modelo', hint: '' });
  const preferred = Math.max(0, ids.indexOf(defaultModelFor(provider)));
  const chosen = await selectFromList(ui, 'Modelo', options, preferred);
  if (chosen === '__other__') return (await promptPlain(ui, 'Modelo')) || defaultModelFor(provider);
  return chosen || defaultModelFor(provider);
}

/** Login flow shared by `/login` and `nexuscode auth login`. */
export async function runLogin(
  ui: TerminalUI,
  config: Config,
  providerArg?: string,
): Promise<{ provider: string; saved: boolean }> {
  const detected = detectProviderFromEnv();
  const presets = PROVIDER_PRESETS.filter((preset) => preset.id !== 'ollama' || true);
  let provider = providerArg;
  if (!provider) {
    provider = await selectFromList(
      ui,
      'Guardar chave de qual provedor?',
      presets.map((preset) => ({
        value: preset.id,
        label: preset.label,
        hint: preset.local
          ? 'local · não precisa de chave'
          : credentialFor(preset.id)
            ? 'já configurado'
            : preset.blurb,
      })),
      Math.max(0, presets.findIndex((preset) => preset.id === (detected ?? 'anthropic'))),
    );
  }
  if (!provider) return { provider: '', saved: false };
  if (isKeyless(provider)) {
    ui.info(`${providerLabel(provider)} roda localmente e não precisa de chave.`);
    ui.hint(`Use: nexuscode --provider ${provider} --model <nome>`);
    return { provider, saved: false };
  }
  let baseURL: string | undefined;
  if (provider === 'custom') {
    baseURL = (await promptPlain(ui, 'Base URL')) || config.providers.custom?.baseURL;
  }
  const key = await promptSecret(ui, `${providerLabel(provider)} API key ›`);
  if (!key) {
    ui.warn('Nada foi salvo.');
    return { provider, saved: false };
  }
  saveCredential(provider, key, baseURL);
  ui.success(`Chave salva para ${P.fg(c().text)(providerLabel(provider))} ${P.fg(c().dim)(`(${maskKey(key)})`)}`);
  return { provider, saved: true };
}

export function detectProviderFromEnv(): string | null {
  const map: Array<[string, string]> = [
    ['ANTHROPIC_API_KEY', 'anthropic'],
    ['OPENAI_API_KEY', 'openai'],
    ['DEEPSEEK_API_KEY', 'deepseek'],
    ['GROQ_API_KEY', 'groq'],
    ['GEMINI_API_KEY', 'gemini'],
    ['GOOGLE_API_KEY', 'gemini'],
    ['MISTRAL_API_KEY', 'mistral'],
    ['CEREBRAS_API_KEY', 'cerebras'],
    ['OPENROUTER_API_KEY', 'openrouter'],
    ['XAI_API_KEY', 'xai'],
    ['TOGETHER_API_KEY', 'together'],
    ['FIREWORKS_API_KEY', 'fireworks'],
  ];
  for (const [env, provider] of map) {
    if (process.env[env]) return provider;
  }
  if (process.env.NEXUSCODE_API_KEY) return 'custom';
  return null;
}

/** Rendered "no key at all" help, used when setup is skipped. */
export function missingKeyHelp(provider: string): string[] {
  const colors = theme().colors;
  const rows = [
    `${P.fg(colors.warn)('▲')} Nenhuma API key para ${P.bold(providerLabel(provider))}.`,
    P.fg(colors.muted)('Rode `nexuscode auth login`, use um runtime local ou defina uma variável.'),
    '',
    `${P.fg(colors.dim)('locais, sem chave')}`,
    `${P.fg(colors.dim)(padEnd('ollama', 14))}http://localhost:11434/v1`,
    `${P.fg(colors.dim)(padEnd('lmstudio', 14))}http://localhost:1234/v1`,
    `${P.fg(colors.dim)(padEnd('llamacpp', 14))}http://localhost:8080/v1`,
    `${P.fg(colors.dim)(padEnd('vllm', 14))}http://localhost:8000/v1`,
    `${P.fg(colors.dim)(padEnd('nexuslocal', 14))}http://127.0.0.1:8765/v1`,
    '',
    `${P.fg(colors.dim)('grátis na nuvem')}`,
    `${P.fg(colors.dim)(padEnd('groq', 14))}GROQ_API_KEY`,
    `${P.fg(colors.dim)(padEnd('gemini', 14))}GEMINI_API_KEY`,
    `${P.fg(colors.dim)(padEnd('mistral', 14))}MISTRAL_API_KEY`,
    `${P.fg(colors.dim)(padEnd('cerebras', 14))}CEREBRAS_API_KEY`,
  ];
  return box(rows, { width: 78, borderColor: P.fg(colors.border), margin: 2 });
}
