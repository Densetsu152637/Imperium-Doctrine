import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../../scripts/context.mjs';
import { resolveScope } from '../../scripts/context/policy.mjs';
import { openStore } from '../../scripts/context/store.mjs';

const ID = 'a'.repeat(64);
const OTHER_ID = 'b'.repeat(64);
const ARGS = ['--host', 'codex', '--scope', 'c'.repeat(64)];

test('rejects unrelated, duplicate, and invalid flags before accessing storage', () => {
  const invalid = [
    ['search', ...ARGS, '--query', 'needle', '--id', ID],
    ['list', ...ARGS, '--host=codex'],
    ['list', ...ARGS, '--limit', '11'],
    ['list', ...ARGS, '--limit='],
    ['stats', '--host', 'arbitrary', '--scope', 'c'.repeat(64)],
    ['list', '--host', 'codex', '--scope', '../../elsewhere'],
    ['search', ...ARGS, '--query', '  '],
    ['search', ...ARGS, '--query', 'é'.repeat(257)],
    ['read', ...ARGS, '--id', ID, '--part=-1'],
    ['read', ...ARGS, '--id', ID, '--part', '9007199254740992'],
  ];
  for (const argv of invalid) {
    const result = main(argv, {});
    assert.equal(result.code, 2);
    assert.equal(result.out.status, 'invalid_arguments');
  }
});

test('retrieves retained evidence with locators and distinguishes partial, empty, and missing evidence', (t) => {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'doctrine-context-cli-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const env = { CODEX_HOME: dir };
  const scope = resolveScope({ session_id: 'cli-test', cwd: join(dir, 'workspace') }, env, 'codex');
  assert.ok(scope);
  const store = openStore(scope);
  const text = 'milestone committed with register value 4711';
  const bytes = Buffer.byteLength(text);
  const time = Date.now();
  try {
    assert.ok(store.put({ id: ID, tool: 'Bash', time, bytes, chunks: [{ part: 0, start: 8, end: 8, text }] }));
    assert.ok(store.put({ id: OTHER_ID, tool: 'Bash', time: time - 1, bytes, chunks: [{ part: 0, start: 1, end: 1, text }] }));
  } finally {
    store.close();
  }

  const run = (command, ...args) => main([command, '--host', 'codex', '--scope', scope.key, ...args], env);
  const search = run('search', '--query', 'register', '--limit', '1');
  assert.equal(search.code, 0);
  assert.equal(search.out.status, 'partial');
  assert.equal(search.out.matches.length, 1);
  assert.equal(search.out.matches[0].text, text);
  assert.deepEqual(run('search', '--query', 'absentword').out.matches, []);
  assert.equal(run('search', '--query', 'absentword').out.status, 'no_matches');

  const found = run('read', '--id', ID, '--part', '0').out;
  assert.equal(found.status, 'partial');
  assert.deepEqual(found.chunk, { id: ID, part: 0, start: 8, end: 8, text });
  assert.equal(run('read', '--id', ID, '--part', '1').code, 1);

  assert.deepEqual(run('list', '--limit', '1').out.sources.map((source) => source.id), [ID]);
  const summary = run('stats', '--limit', '1').out;
  assert.equal(summary.sources.length, 1);
  assert.deepEqual(summary.retained, { sources: 2, bytes: 2 * bytes, parts: 2 });
  assert.equal(run('forget', '--id', ID).out.status, 'removed');
  assert.equal(run('forget', '--id', ID).code, 1);
  assert.equal(run('forget', '--id', OTHER_ID).out.status, 'removed');
  assert.equal(run('list').out.status, 'empty');
});
