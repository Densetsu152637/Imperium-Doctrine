import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { allowCapture, openScope, resolveScope } from '../../scripts/context/policy.mjs';

const input = { session_id: 'session-a', tool_use_id: 'tool-a', cwd: process.cwd() };

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'context-policy-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  return { temp, env: { DOCTRINE_DATA_DIR: temp } };
}

test('separates storage by host, session, agent and working directory', (t) => {
  const { env } = fixture(t);
  const scope = resolveScope(input, env);
  assert.match(scope.key, /^[a-f0-9]{64}$/);
  assert.deepEqual(resolveScope({ ...input, tool_use_id: 'tool-b' }, env), scope);
  for (const change of [
    { session_id: 'session-b' }, { agent_id: 'agent-b' }, { cwd: path.dirname(input.cwd) },
  ]) {
    assert.notEqual(resolveScope({ ...input, ...change }, env).key, scope.key);
  }
  assert.notEqual(resolveScope(input, env, 'claude').file, scope.file);
  assert.equal(openScope(scope.key, env), null);
  fs.writeFileSync(scope.file, '');
  assert.deepEqual(openScope(scope.key, env), scope);
  assert.equal(openScope(scope.key, env, 'claude'), null);
  assert.equal(openScope('../' + scope.key, env), null);
});

test('missing, disabled and in-worktree scopes create no directories', (t) => {
  const { temp, env } = fixture(t);
  assert.equal(resolveScope({ ...input, cwd: undefined }, env), null);
  assert.equal(resolveScope({ ...input, session_id: ' ' }, env), null);
  assert.equal(resolveScope(input, { ...env, DOCTRINE_CONTEXT: ' off ' }), null);
  assert.equal(resolveScope(input, env, 'codex', { create: false }), null);
  assert.equal(resolveScope({ ...input, cwd: temp }, env), null);
  assert.deepEqual(fs.readdirSync(temp), []);
});

test('rejects storage reached through a directory link', (t) => {
  const { temp, env } = fixture(t);
  const target = path.join(temp, 'target');
  fs.mkdirSync(target);
  fs.symlinkSync(target, path.join(temp, 'context-index'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(resolveScope(input, env), null);
  assert.deepEqual(fs.readdirSync(target), []);
});

test('prunes expired index databases while preserving unrelated and journaled files', (t) => {
  const { env } = fixture(t);
  const expired = resolveScope(input, env);
  const journaled = resolveScope({ ...input, session_id: 'journaled' }, env);
  const unrelated = path.join(path.dirname(expired.file), 'unrelated.sqlite');
  const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  for (const file of [expired.file, journaled.file, unrelated]) {
    fs.writeFileSync(file, '');
    fs.utimesSync(file, past, past);
  }
  fs.writeFileSync(journaled.file + '-journal', '');
  assert.equal(openScope(expired.key, env), null);
  resolveScope({ ...input, session_id: 'new' }, env);
  assert.equal(fs.existsSync(expired.file), false);
  assert.equal(fs.existsSync(journaled.file), true);
  assert.equal(fs.existsSync(unrelated), true);
});

test('capture guards deny likely credentials, binary text and opt-outs', () => {
  assert.equal(allowCapture(input, 'build ok\n\t42 warnings', {}), true);
  assert.equal(allowCapture(input, 'build ok', { CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }), false);
  assert.equal(allowCapture({ ...input, tool_use_id: undefined }, 'build ok', {}), false);
  assert.equal(allowCapture(input, 'header\u0000remainder', {}), false);
  assert.equal(allowCapture(input, 'password="fixture-value"', {}), false);
  assert.equal(allowCapture({ ...input, tool_input: { file_path: '/fixtures/.env' } }, 'redacted', {}), false);
});
