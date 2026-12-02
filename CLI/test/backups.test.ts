import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupContent, listBackups, undoLast } from '../src/core/backups.ts';
import { paths } from '../src/core/paths.ts';

process.env.NEXUSCODE_HOME = mkdtempSync(join(tmpdir(), 'nexus-backups-'));

test('rapid edits retain every version and undo in reverse order when the clock moves backwards', (t) => {
  const file = join(mkdtempSync(join(tmpdir(), 'nexus-undo-')), 'file.txt');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  backupContent('versions', file, 'first');
  backupContent('versions', file, 'second');
  now = 999;
  backupContent('versions', file, 'third');
  writeFileSync(file, 'fourth');
  assert.equal(listBackups('versions').length, 3);
  for (const expected of ['third', 'second', 'first']) {
    assert.equal(undoLast('versions')?.restored, true);
    assert.equal(readFileSync(file, 'utf8'), expected);
  }
  assert.equal(undoLast('versions'), null);
});

test('files with the same basename keep independent backups in a single millisecond', (t) => {
  t.mock.method(Date, 'now', () => 2000);
  const dir = mkdtempSync(join(tmpdir(), 'nexus-undo-'));
  mkdirSync(join(dir, 'nested'));
  const a = join(dir, 'index.ts');
  const b = join(dir, 'nested', 'index.ts');
  backupContent('basenames', a, 'original a');
  backupContent('basenames', b, 'original b');
  writeFileSync(a, 'changed a');
  writeFileSync(b, 'changed b');
  assert.equal(listBackups('basenames').length, 2);
  undoLast('basenames');
  assert.equal(readFileSync(b, 'utf8'), 'original b');
  assert.equal(readFileSync(a, 'utf8'), 'changed a');
  undoLast('basenames');
  assert.equal(readFileSync(a, 'utf8'), 'original a');
});

test('malformed backup records cannot delete or overwrite a file', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'nexus-undo-')), 'valuable.txt');
  writeFileSync(file, 'keep this');
  const dir = paths.sessionBackups('malformed');
  mkdirSync(dir, { recursive: true });
  const invalid = [
    { file, at: 1 },
    { file, at: 2, existed: true, content: null },
    { file, at: 3, existed: false, content: 'unexpected' },
    { file, at: '4', existed: false, content: null },
    { file: 'relative.txt', at: 5, existed: false, content: null },
    null,
  ];
  invalid.forEach((record, i) => writeFileSync(join(dir, `${i}.json`), JSON.stringify(record)));
  assert.equal(undoLast('malformed'), null);
  assert.equal(readFileSync(file, 'utf8'), 'keep this');
  assert.deepEqual(listBackups('malformed'), []);
});

test('undo of a newly created file removes it and consumes its backup', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'nexus-undo-')), 'new.txt');
  backupContent('new-file', file, null);
  writeFileSync(file, 'created');
  assert.equal(undoLast('new-file')?.deleted, true);
  assert.equal(existsSync(file), false);
  assert.equal(undoLast('new-file'), null);
});

test('new backups are private on POSIX', { skip: process.platform === 'win32' }, () => {
  const file = join(tmpdir(), 'private.txt');
  const backup = backupContent('permissions', file, 'private source');
  assert.equal(statSync(backup).mode & 0o777, 0o600);
});
