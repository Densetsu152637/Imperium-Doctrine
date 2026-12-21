import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openScope } from '../../scripts/context/policy.mjs';
import { openStore } from '../../scripts/context/store.mjs';
import { handle, trimResponse } from '../../scripts/hooks/output-trim.mjs';
import { makeTmp, REPO_ROOT, rmTmp } from './helpers.mjs';

const failure = 'catalog_missing: cannot load the manifest';
const stderr = `Preparing build\n${'Checking source modules\n'.repeat(350)}${failure}\n${'Rolling back changes\n'.repeat(350)}Build stopped\n`;
const input = {
  hook_event_name: 'PostToolUse',
  tool_name: 'PowerShell',
  session_id: 'bridge-session',
  tool_use_id: 'bridge-call',
  cwd: REPO_ROOT,
  tool_input: { command: 'Invoke-Build' },
  tool_response: { stdout: 'Building package', stderr, exitCode: 17, interrupted: false },
};
const lookup = /--scope ([a-f0-9]{64}) --host claude --id ([a-f0-9]{64}) --part 0/;
const savedFile = /\[trimmed \d+ chars; full output: (.+); read it with tail\/grep\]$/;

test('shell trimming keeps failure status and retrieves stderr omitted from the preview', () => {
  const dir = fs.realpathSync.native(makeTmp());
  const env = { DOCTRINE_DATA_DIR: dir };
  try {
    const result = handle(input, env).hookSpecificOutput.updatedToolOutput;
    assert.equal(result.exitCode, 17);
    assert.equal(result.interrupted, false);
    assert.ok(result.stderr.includes('Build stopped'));
    assert.ok(!result.stderr.includes(failure));
    assert.match(result.stderr, lookup);
    const [, key, id] = result.stderr.match(lookup);
    const [, file] = result.stdout.match(savedFile);
    assert.ok(fs.readFileSync(file, 'utf8').includes(failure));
    const store = openStore(openScope(key, env, 'claude'));
    try {
      assert.ok(store.search('catalog_missing', 5).some((chunk) => chunk.id === id && chunk.text.includes(failure)));
    } finally {
      store.close();
    }
  } finally {
    rmTmp(dir);
  }
});

test('legacy file recovery remains available with capture disabled or a rewritten pursue-ci response', () => {
  const dir = fs.realpathSync.native(makeTmp());
  try {
    const env = { DOCTRINE_DATA_DIR: dir };
    const disabled = trimResponse(input, input.tool_response, { ...env, DOCTRINE_CONTEXT: 'off' });
    const rewritten = trimResponse(input, { ...input.tool_response, stdout: 'Classified CI output' }, env);
    for (const result of [disabled, rewritten]) {
      assert.doesNotMatch(result.stdout + result.stderr, lookup);
      assert.match(result.stdout, savedFile);
    }
    assert.equal(fs.existsSync(path.join(dir, 'context-index')), false);
  } finally {
    rmTmp(dir);
  }
});

test('the default threshold uses combined UTF-8 bytes and keeps short stderr intact', () => {
  const dir = fs.realpathSync.native(makeTmp());
  const env = { DOCTRINE_DATA_DIR: dir };
  try {
    const atThreshold = { ...input.tool_response, stdout: '界'.repeat(1364), stderr: 'warn' };
    assert.equal(Buffer.byteLength(atThreshold.stdout + atThreshold.stderr), 4096);
    assert.equal(trimResponse({ ...input, tool_response: atThreshold }, atThreshold, env), null);

    const aboveThreshold = { ...atThreshold, stdout: atThreshold.stdout + '界' };
    const result = trimResponse({ ...input, tool_response: aboveThreshold }, aboveThreshold, env);
    assert.match(result.stdout, lookup);
    assert.equal(result.stderr, 'warn');
    assert.equal(result.exitCode, 17);
    assert.ok(result.stdout.isWellFormed());
    assert.ok(Buffer.byteLength(result.stdout + result.stderr) < 4096);
    assert.equal(fs.existsSync(path.join(dir, 'tool-output')), false);
  } finally {
    rmTmp(dir);
  }
});

test('denied capture and the explicit character override leave the new band untouched', () => {
  const dir = fs.realpathSync.native(makeTmp());
  const env = { DOCTRINE_DATA_DIR: dir };
  try {
    const text = { ...input.tool_response, stdout: 'Building modules\n'.repeat(300), stderr: 'warn' };
    const binary = { ...text, stdout: text.stdout + '\0' };
    assert.equal(trimResponse({ ...input, tool_response: binary }, binary, env), null);
    const textInput = { ...input, tool_response: text };
    assert.equal(trimResponse(textInput, text, { ...env, DOCTRINE_CONTEXT: 'off' }), null);
    assert.equal(trimResponse(textInput, text, { ...env, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '7000' }), null);
    assert.equal(fs.existsSync(path.join(dir, 'context-index')), false);
    assert.equal(fs.existsSync(path.join(dir, 'tool-output')), false);
  } finally {
    rmTmp(dir);
  }
});
