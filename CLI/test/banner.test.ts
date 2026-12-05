import test from 'node:test';
import assert from 'node:assert/strict';
import { renderBanner } from '../src/ui/banner.ts';
import { stringWidth } from '../src/ui/theme.ts';

test('welcome dashboard fits narrow and wide terminals with long model and session names', () => {
  for (const width of [20, 40, 60, 84, 100, 140]) {
    const lines = renderBanner({ version: '1.2.0', model: 'model'.repeat(40), provider: 'ollama',
      cwd: '/very/long/'.repeat(30), home: '/home', tips: ['Use /init '.repeat(30)],
      recent: [{ title: 'session '.repeat(40), updatedAt: Date.now() }], user: 'Music', width, height: 35 });
    for (const line of lines) assert.ok(stringWidth(line) <= width, `width ${width}: ${stringWidth(line)}`);
    if (width >= 84) assert.ok(lines.some(line => line.includes('Recent conversations')));
  }
});
