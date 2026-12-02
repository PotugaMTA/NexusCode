/**
 * Loaded before anything visual. Colour flags must be in the environment
 * before other modules construct their painters.
 */
if (process.argv.includes('--no-color') || process.argv.includes('--no-colour')) {
  process.env.NO_COLOR = '1';
  delete process.env.FORCE_COLOR;
} else if (process.argv.includes('--color')) {
  process.env.FORCE_COLOR ??= '3';
}

export {};
