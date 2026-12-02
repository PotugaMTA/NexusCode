import test from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs } from '../src/cli/args.ts';

test('parseArgs preserves additional equals signs in inline option values', () => {
  const parsed = parseArgs(['--model=qwen=code', '--provider=custom']);

  assert.equal(parsed.values.get('model'), 'qwen=code');
  assert.equal(parsed.values.get('provider'), 'custom');
  assert.deepEqual(parsed.errors, []);
});

test('parseArgs reports required values that are missing or empty', () => {
  const parsed = parseArgs(['--provider', '--model=', '-m']);

  assert.deepEqual(parsed.errors, [
    'Option --provider requires a value.',
    'Option --model requires a value.',
    'Option -m requires a value.',
  ]);
});

test('parseArgs rejects values on boolean flags and catches unknown inline options', () => {
  const parsed = parseArgs(['--no-color=true', '--mystery=value']);

  assert.deepEqual(parsed.errors, ['Option --no-color does not take a value.']);
  assert.ok(parsed.flags.has('unknown:mystery'));
});

test('parseArgs keeps optional resume behavior', () => {
  const latest = parseArgs(['--resume']);
  const specific = parseArgs(['--resume', 'session-123']);

  assert.ok(latest.flags.has('resume-latest'));
  assert.equal(specific.values.get('resume'), 'session-123');
});
