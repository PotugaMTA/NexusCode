import test from 'node:test';
import assert from 'node:assert/strict';
import { createPainter, detectColorSupport, hexToRgb, mixRgb, sampleGradient, setColorSupport, stringWidth, stripAnsi, toAnsi256 } from '../src/ui/theme.ts';
import { box, center, padEnd, truncate, wrap, timeAgo, tilde } from '../src/ui/layout.ts';

test('colour helpers round and clamp', () => {
  assert.deepEqual(hexToRgb('#4ADE80'), [74, 222, 128]);
  assert.deepEqual(hexToRgb('#fff'), [255, 255, 255]);
  assert.deepEqual(mixRgb([0, 0, 0], [255, 255, 255], 0.5), [128, 128, 128]);
  const mid = sampleGradient(['#22D3EE', '#8CFF6B'], 0.5);
  assert.ok(mid.every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
  assert.ok(toAnsi256([0, 0, 0]) >= 16);
  assert.ok(toAnsi256([255, 255, 255]) <= 255);
});

test('detectColorSupport respects NO_COLOR and FORCE_COLOR', () => {
  assert.equal(detectColorSupport({ NO_COLOR: '1' }, true), 'none');
  assert.equal(detectColorSupport({ FORCE_COLOR: '3' }, false), 'truecolor');
  assert.equal(detectColorSupport({ FORCE_COLOR: '2' }, false), 'ansi256');
  assert.equal(detectColorSupport({ COLORTERM: 'truecolor' }, true), 'truecolor');
  assert.equal(detectColorSupport({}, false), 'none');
  assert.equal(detectColorSupport({ TERM: 'dumb' }, true), 'none');
});

test('painter strips and measures ANSI text', () => {
  setColorSupport('truecolor');
  const p = createPainter('truecolor');
  const painted = p.fg('#4ADE80')('hello');
  assert.equal(stripAnsi(painted), 'hello');
  assert.equal(stringWidth(painted), 5);
  assert.equal(stringWidth('日本語'), 6);
  assert.equal(p.gradient('abc', ['#000000', '#FFFFFF']).includes('\x1b[38;2;'), true);
  assert.equal(p.gradient('abc', ['#000000', '#FFFFFF']).match(/\x1b\[[0-9;]*m/g)?.length, 6);
  setColorSupport(null);
});

test('wrap keeps ANSI sequences intact and respects width', () => {
  const painted = '\x1b[38;2;74;222;128mhello\x1b[0m world, this is a fairly long line that must wrap';
  const lines = wrap(painted, 24);
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(stringWidth(line) <= 24, `too wide: ${line}`);
  assert.ok(lines.join(' ').includes('hello'));
});

test('wrap breaks long tokens', () => {
  const lines = wrap('x'.repeat(100), 30);
  assert.equal(lines.length, 4);
  assert.ok(lines.every((line) => line.length <= 30));
});

test('truncate preserves visible width and appends ellipsis', () => {
  const long = 'abcdefghijklmnopqrstuvwxyz';
  const out = truncate(long, 10);
  assert.equal(stringWidth(out), 10);
  assert.ok(out.endsWith('…'));
  assert.equal(truncate('short', 10), 'short');
});

test('box lines all share the same visible width', () => {
  const lines = box(['one', 'a much longer line of text', ''], {
    title: 'Title',
    titleRight: '+1 -2',
    width: 40,
  });
  const widths = new Set(lines.map((line) => stringWidth(line)));
  assert.equal(widths.size, 1, `widths: ${[...widths].join(', ')}`);
  assert.ok(stripAnsi(lines[0]!).includes('Title'));
  assert.ok(stripAnsi(lines[0]!).includes('+1 -2'));
});

test('box expands when content is wider than the requested width', () => {
  const lines = box(['x'.repeat(60)], { width: 30 });
  const widths = new Set(lines.map((line) => stringWidth(line)));
  assert.equal(widths.size, 1);
  assert.ok([...widths][0]! >= 60);
});

test('padding and centering helpers', () => {
  assert.equal(padEnd('ab', 4), 'ab  ');
  assert.equal(stringWidth(center('ab', 6)), 6);
  assert.equal(tilde('C:\\Users\\me\\proj', 'C:\\Users\\me'), '~/proj');
  assert.equal(tilde('C:\\Users\\me', 'C:\\Users\\me'), '~');
});

test('timeAgo is human readable', () => {
  const now = Date.now();
  assert.equal(timeAgo(now - 1000, now), 'just now');
  assert.equal(timeAgo(now - 5 * 60_000, now), '5m ago');
  assert.equal(timeAgo(now - 3 * 3_600_000, now), '3h ago');
});
