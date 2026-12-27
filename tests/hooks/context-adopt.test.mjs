// The pinned context tool stores under <host folder>/imperium-tools; Doctrine's hooks copy a scope in use there from
// <host folder>/imperium-doctrine, so that what was indexed before the update stays readable.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { capture } from '../../scripts/context/core.mjs';
import { adoptContext } from '../../scripts/hooks/lib/context-adopt.mjs';
import { handleHint } from '../../scripts/hooks/context-hint.mjs';
import { handleContext } from '../../scripts/hooks/context-output.mjs';
import { handleContextRestore } from '../../scripts/hooks/context-restore.mjs';
import { build } from '../../scripts/hooks/pre-compact.mjs';
import { makeContextTmp } from './context-fixture.mjs';

const CLI = fileURLToPath(new URL('../../scripts/context.mjs', import.meta.url));
const TEXT = `adoption marker line\n${'filler line\n'.repeat(600)}`;

function fixture(host = 'claude') {
  const root = makeContextTmp();
  const cwd = path.join(root, 'project');
  fs.mkdirSync(cwd);
  const config = path.join(root, 'config');
  const env = { ...process.env, [host === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME']: config, DOCTRINE_CONTEXT: '' };
  delete env.DOCTRINE_DATA_DIR;
  delete env.IMPERIUM_CONTEXT_DIR;
  const input = { session_id: 'session-1', tool_use_id: 'use-1', tool_name: 'Bash', cwd };
  const stored = capture(input, TEXT, { ...env, DOCTRINE_DATA_DIR: path.join(config, 'imperium-doctrine') }, host);
  assert.ok(stored);
  const file = (folder, key) => path.join(config, folder, 'context-index', host, `scope-${key}.sqlite`);
  return { root, config, cwd, env, input, stored, file, host };
}

/** The ids the pinned command line lists for a scope with the default data folder. */
const listed = ({ env, host }, key) => execFileSync(process.execPath, [CLI, 'list', '--scope', key, '--host', host], {
  env, encoding: 'utf8',
});

function using(host, run) {
  const value = fixture(host);
  try {
    run(value);
  } finally {
    fs.rmSync(value.root, { recursive: true, force: true });
  }
}

test('a scope in use is copied once, is listed by the pinned command and the old file stays', () => using('claude', (f) => {
  const before = fs.readFileSync(f.file('imperium-doctrine', f.stored.key));
  assert.equal(adoptContext(f.input, f.env, f.host), 1);
  assert.match(listed(f, f.stored.key), new RegExp(f.stored.id));
  assert.deepEqual(fs.readFileSync(f.file('imperium-doctrine', f.stored.key)), before);
  assert.equal(adoptContext(f.input, f.env, f.host), 0);
  assert.deepEqual(fs.readdirSync(path.dirname(f.file('imperium-tools', f.stored.key))).filter((n) => n.endsWith('.tmp')), []);
}));

test('a scope that a command names is copied for a lookup from another scope', () => using('claude', (f) => {
  const input = { ...f.input, session_id: 'session-2', tool_input: { command: `node "${CLI}" read --scope ${f.stored.key} --host claude` } };
  assert.equal(handleHint({ ...input, hook_event_name: 'PreToolUse' }, f.env, 'claude'), null);
  assert.match(listed(f, f.stored.key), new RegExp(f.stored.id));
}));

test('an explicit data folder is left to the tool', () => using('claude', (f) => {
  const env = { ...f.env, DOCTRINE_DATA_DIR: path.join(f.config, 'imperium-doctrine') };
  assert.equal(adoptContext(f.input, env, f.host), 0);
  assert.equal(fs.existsSync(f.file('imperium-tools', f.stored.key)), false);
}));

test('a capture after the update keeps the earlier sources of the scope', () => using('claude', (f) => {
  const input = {
    ...f.input, hook_event_name: 'PostToolUse', tool_use_id: 'use-2', tool_name: 'mcp__filesystem__read_file',
    tool_response: [{ type: 'text', text: `second\n${TEXT}` }],
  };
  assert.ok(handleContext(input, f.env, 'claude').hookSpecificOutput);
  assert.match(listed(f, f.stored.key), new RegExp(f.stored.id));
}));

test('a copy that is interrupted leaves no database under the final name and is tried again', () => using('claude', (f) => {
  const target = f.file('imperium-tools', f.stored.key);
  const { copyFileSync, renameSync } = fs;
  // Whichever call would publish the file stops half-way, as a full disk or a stopped hook does.
  fs.copyFileSync = (from, to) => {
    fs.writeFileSync(to, fs.readFileSync(from).subarray(0, 100));
    throw new Error('interrupted');
  };
  fs.renameSync = () => { throw new Error('interrupted'); };
  syncBuiltinESMExports();
  try {
    assert.equal(adoptContext(f.input, f.env, f.host), 0);
  } finally {
    Object.assign(fs, { copyFileSync, renameSync });
    syncBuiltinESMExports();
  }
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(fs.readdirSync(path.dirname(target)).filter((n) => n.endsWith('.tmp')), []);
  assert.equal(adoptContext(f.input, f.env, f.host), 1);
  assert.match(listed(f, f.stored.key), new RegExp(f.stored.id));
}));

test('the compaction lookups name what was indexed before the update', () => {
  using('claude', (f) => assert.match(build(f.input, f.env), new RegExp(f.stored.id)));
  using('codex', (f) => {
    const input = { ...f.input, hook_event_name: 'SessionStart', source: 'compact' };
    const restored = handleContextRestore(input, f.env, 'codex');
    assert.match(restored.hookSpecificOutput.additionalContext, new RegExp(f.stored.id));
  });
});
