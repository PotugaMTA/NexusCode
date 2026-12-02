/** Command-line argument parsing shared by the CLI and its tests. */
export interface ParsedArgs {
  positional: string[];
  flags: Set<string>;
  values: Map<string, string>;
  errors: string[];
}

const VALUE_FLAGS = new Set([
  'model', 'provider', 'mode', 'theme', 'cwd', 'output-format', 'resume', 'shell', 'show',
]);

const BOOLEAN_FLAGS = new Set([
  'print', 'stdin', 'continue', 'yolo', 'dangerously-skip-permissions', 'no-color', 'no-colour', 'color',
  'help', 'version', 'mock', 'quiet', 'demo-slow', 'remote', 'no-network', 'write',
]);

/** Parse supported flags while preserving positional prompt text. */
export function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const errors: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const option = arg.slice(2);
      const equalsAt = option.indexOf('=');
      const key = equalsAt === -1 ? option : option.slice(0, equalsAt);
      const inlineValue = equalsAt === -1 ? undefined : option.slice(equalsAt + 1);
      if (inlineValue !== undefined) {
        if (VALUE_FLAGS.has(key)) {
          if (inlineValue.length === 0 && key !== 'resume') {
            errors.push(`Option --${key} requires a value.`);
          } else if (key === 'resume' && inlineValue.length === 0) {
            flags.add('resume-latest');
          } else {
            values.set(key, inlineValue);
          }
          flags.add(key);
        } else if (BOOLEAN_FLAGS.has(key)) {
          errors.push(`Option --${key} does not take a value.`);
        } else {
          flags.add(`unknown:${key}`);
        }
        continue;
      }
      if (VALUE_FLAGS.has(key)) {
        const next = argv[i + 1];
        // --resume takes an optional id.
        if (key === 'resume' && (next === undefined || next.startsWith('-'))) {
          flags.add('resume-latest');
          continue;
        }
        if (next !== undefined && !next.startsWith('-')) {
          values.set(key, next);
          i += 1;
          continue;
        }
        if (key === 'resume') flags.add('resume-latest');
        else errors.push(`Option --${key} requires a value.`);
        continue;
      }
      flags.add(key);
      if (BOOLEAN_FLAGS.has(key) === false) {
        flags.add(`unknown:${key}`);
      }
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const short = arg.slice(1);
      if (short === 'p') flags.add('print');
      else if (short === 'c') flags.add('continue');
      else if (short === 'h') flags.add('help');
      else if (short === 'V' || short === 'v') flags.add('version');
      else if (short === 'm') {
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          values.set('model', next);
          i += 1;
        } else errors.push('Option -m requires a value.');
      } else if (short === 'r') {
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          values.set('resume', next);
          i += 1;
        } else flags.add('resume-latest');
      } else flags.add(`unknown:${short}`);
      continue;
    }
    positional.push(arg);
  }
  return { positional, flags, values, errors };
}
