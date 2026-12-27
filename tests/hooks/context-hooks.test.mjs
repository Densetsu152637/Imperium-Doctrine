import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { handleContext } from '../../scripts/hooks/context-output.mjs';
import { handle as handleShellTrim } from '../../scripts/hooks/output-trim.mjs';
import { handle as handlePursueCi } from '../../scripts/hooks/pursue-ci.mjs';
import { ok } from '../../scripts/pursue/result.mjs';
import { rmTmp } from './helpers.mjs';
import { makeContextTmp } from './context-fixture.mjs';

const MCP_READ = 'mcp__filesystem__read_text_file';
const TEXT = 'Application output with ordinary searchable evidence.\n'.repeat(310);
const block = (text) => ({ type: 'text', text });

function fixture(dir, toolName, response) {
  return {
    hook_event_name: 'PostToolUse',
    cwd: path.join(dir, 'checkout'),
    session_id: 'context-output-test',
    tool_use_id: 'toolu-context-output-test',
    tool_name: toolName,
    tool_input: {},
    tool_response: response,
  };
}

function createTempRoot(context) {
  const dir = makeContextTmp('doctrine-context-output-');
  context.after(() => rmTmp(dir));
  return dir;
}

function environment(dir) {
  return {
    CLAUDE_PLUGIN_DATA: dir,
    CODEX_HOME: dir,
    DOCTRINE_DATA_DIR: dir,
  };
}

test('Codex replaces eligible evidence and retains a failed shell exit status', (context) => {
  const dir = createTempRoot(context);
  const input = fixture(dir, 'PowerShell', { stdout: TEXT, stderr: 'Build failed.', exit_code: 17 });
  const output = handleContext(input, environment(dir));
  assert.deepEqual(Object.keys(output ?? {}), ['continue', 'stopReason']);
  assert.equal(output.continue, false);
  assert.match(output.stopReason, /Process exited with code 17\./);
  assert.match(output.stopReason, /Build failed\./);
  assert.ok(Buffer.byteLength(output.stopReason) < 5000);
});

test('Codex leaves unknown-status, live, interrupted and binary shell results visible', () => {
  const cases = [
    TEXT,
    { stdout: TEXT },
    { output: TEXT, session_id: 500 },
    { stdout: TEXT, exit_code: 0, interrupted: true },
    { stdout: TEXT, exit_code: 0, isImage: true },
  ];
  for (const response of cases) {
    assert.equal(handleContext(fixture(process.cwd(), 'Bash', response), {}), null);
  }
});

test('supported MCP text uses different feedback shapes on Codex and Claude', (context) => {
  const dir = createTempRoot(context);
  const blocks = [block(TEXT)];
  const codex = handleContext(fixture(dir, MCP_READ, { content: blocks }), environment(dir));
  assert.deepEqual(Object.keys(codex ?? {}), ['continue', 'stopReason']);
  assert.equal(codex.continue, false);
  assert.match(codex.stopReason, /context\.mjs/);

  const claude = handleContext(fixture(dir, MCP_READ, blocks), environment(dir), 'claude');
  const updated = claude?.hookSpecificOutput?.updatedToolOutput;
  assert.equal(claude?.hookSpecificOutput?.hookEventName, 'PostToolUse');
  assert.equal(updated?.length, 1);
  assert.equal(updated[0].type, 'text');
  assert.match(updated[0].text, /context\.mjs/);
});

test('MCP errors, structured results, binary blocks, and continuation tools pass through', () => {
  const content = [block(TEXT)];
  const responses = [
    { content, isError: true },
    { content, structuredContent: {} },
    { content, nextCursor: 'page-two' },
    { content: [...content, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] },
    { content: [{ type: 'text', text: TEXT, annotations: {} }] },
  ];
  for (const response of responses) {
    assert.equal(handleContext(fixture(process.cwd(), MCP_READ, response), {}), null);
    assert.equal(handleContext(fixture(process.cwd(), MCP_READ, response), {}, 'claude'), null);
  }
  assert.equal(handleContext(fixture(process.cwd(), MCP_READ, TEXT), {}, 'claude'), null);
  assert.equal(handleContext(fixture(process.cwd(), 'mcp__browser__read', { content }), {}), null);
});

test('the context opt-out leaves eligible evidence visible', () => {
  const input = fixture(process.cwd(), MCP_READ, { content: [block(TEXT)] });
  assert.equal(handleContext(input, { DOCTRINE_CONTEXT: 'off' }), null);
});

test('Codex labels missing exit status on native read-only output', (context) => {
  const dir = createTempRoot(context);
  const input = { ...fixture(dir, 'Bash', TEXT), tool_input: { command: 'git log --oneline' } };
  const output = handleContext(input, environment(dir));
  assert.equal(output?.continue, false);
  assert.match(output.stopReason, /^Exit status unavailable from hook\. Verify separately\. Host may have truncated this output\./);
});

test('commands with side effects or status-sensitive results require a known exit status', () => {
  const input = fixture(process.cwd(), 'Bash', TEXT);
  const commands = ['git status --short', 'git diff --output file', 'git diff --exit-code', 'rg fact && npm test', 'npm test', 'Get-Content -Wait file.txt'];
  for (const command of commands) {
    assert.equal(handleContext({ ...input, tool_input: { command } }, {}), null);
  }
});

test('filesystem MCP accepts mirrored structured text and returns Claude content blocks', (context) => {
  const dir = createTempRoot(context);
  const response = { content: [block(TEXT)], isError: false, structuredContent: { content: TEXT } };
  const input = fixture(dir, MCP_READ, response);
  const env = environment(dir);
  const codex = handleContext(input, env, 'codex');
  assert.equal(codex?.continue, false);
  assert.match(codex.stopReason, /context\.mjs/);

  const claude = handleContext(input, env, 'claude');
  const updated = claude?.hookSpecificOutput?.updatedToolOutput;
  assert.ok(Array.isArray(updated));
  assert.equal(updated.length, 1);
  assert.deepEqual(Object.keys(updated[0]).sort(), ['text', 'type']);
  assert.equal(updated[0].type, 'text');
  assert.match(updated[0].text, /context\.mjs/);
});

test('filesystem MCP leaves independent structured fields and multiple structured blocks visible', (context) => {
  const dir = createTempRoot(context);
  const env = environment(dir);
  const responses = [
    { content: [block(TEXT)], structuredContent: { content: TEXT + '\n' } },
    { content: [block(TEXT)], structuredContent: { content: TEXT, nextCursor: 'page-2' } },
    { content: [block(TEXT), block('more')], structuredContent: { content: TEXT + '\n\nmore' } },
  ];
  for (const response of responses) {
    const input = fixture(dir, MCP_READ, response);
    assert.equal(handleContext(input, env, 'codex'), null);
    assert.equal(handleContext(input, env, 'claude'), null);
  }
});

test('Codex leaves native output visible when the text indicates a command error', (context) => {
  const dir = createTempRoot(context);
  const env = environment(dir);
  const failureOffset = TEXT.length >>> 1;
  const failures = [
    ['git log --oneline', 'fatal: corrupt object'],
    ['rg pattern', 'rg: source.txt: Permission denied (os error 13)'],
    ['Get-Content missing.txt', 'Get-Content : Cannot find path missing.txt'],
    ['gh pr list', 'error: failed to query pull requests'],
  ];
  for (const [command, failure] of failures) {
    const text = TEXT.slice(0, failureOffset) + '\n' + failure + '\n' + TEXT.slice(failureOffset);
    const input = { ...fixture(dir, 'Bash', text), tool_input: { command } };
    assert.equal(handleContext(input, env), null, command);
  }
});

const PERMISSION_TIMEOUT = 'Doctrine skipped output indexing: the Windows permissions check timed out (check: timeout). '
  + 'Tool output is kept; only search and lookup indexing is off. It is retried after 10 minutes. To turn indexing off, set IMPERIUM_CONTEXT=off.';
const WINDOWS_ONLY = { skip: process.platform !== 'win32' };

function mockPermissionProcess(context, outcome) {
  const spawn = context.mock.method(childProcess, 'spawnSync', (file, _args, options) => {
    assert.equal(path.basename(file).toLowerCase(), 'powershell.exe');
    return outcome(options.timeout);
  });
  syncBuiltinESMExports();
  context.after(() => {
    spawn.mock.restore();
    syncBuiltinESMExports();
  });
  return spawn.mock;
}

function timeoutResult() {
  return { status: null, error: { code: 'ETIMEDOUT', message: 'private child-process diagnostics' } };
}

test('a Windows permission check slower than the former deadline can still index shell output', WINDOWS_ONLY, (context) => {
  const dir = createTempRoot(context);
  const check = mockPermissionProcess(context, (timeout) => timeout > 5000 ? { status: 10 } : timeoutResult());
  const input = fixture(dir, 'PowerShell', { output: TEXT, exit_code: 17 });

  const feedback = handleContext(input, environment(dir));
  assert.equal(feedback?.continue, false);
  assert.match(feedback.stopReason, /Process exited with code 17\./);
  assert.match(feedback.stopReason, /Read: node "<script-path>" read --scope [a-f0-9]{64}/);
  assert.equal(feedback.systemMessage, undefined);
  assert.equal(check.callCount(), 1);
});

test('a timed-out Windows permission check warns once and leaves tool results visible', WINDOWS_ONLY, (context) => {
  const dir = createTempRoot(context);
  const check = mockPermissionProcess(context, timeoutResult);
  const env = environment(dir);
  const codex = fixture(dir, 'PowerShell', { output: TEXT, exit_code: 17 });
  const claude = fixture(dir, MCP_READ, [block(TEXT)]);
  const claudeShell = fixture(dir, 'PowerShell', { stdout: TEXT.slice(0, 5000), exitCode: 17 });

  assert.deepEqual(handleContext(codex, env), { systemMessage: PERMISSION_TIMEOUT });
  assert.deepEqual(handleContext(claude, env, 'claude'), { systemMessage: PERMISSION_TIMEOUT });
  // The Claude shell shares the folder the MCP read just reported.
  assert.equal(handleShellTrim(claudeShell, env), null);
  assert.equal(check.callCount(), 2);
  assert.deepEqual(readdirSync(path.join(dir, 'context-index', 'codex')), []);
  assert.deepEqual(readdirSync(path.join(dir, 'context-index', 'claude')), []);
});

function assertUnindexedExcerpt(feedback, original) {
  assert.deepEqual(Object.keys(feedback).sort(), ['hookSpecificOutput', 'systemMessage']);
  assert.equal(feedback.systemMessage, PERMISSION_TIMEOUT);
  assert.equal(feedback.hookSpecificOutput.hookEventName, 'PostToolUse');
  const { exitCode, stdout } = feedback.hookSpecificOutput.updatedToolOutput;
  assert.equal(exitCode, 17);
  assert.ok(stdout.length < original.length);
  assert.doesNotMatch(stdout, /Indexed tool output/);
  const marker = /\[trimmed \d+ chars; full output: (.+); read it with tail\/grep\]$/.exec(stdout);
  assert.ok(marker, 'legacy full-output reference is missing');
  assert.equal(readFileSync(marker[1], 'utf8'), original);
}

test('a Windows permissions timeout warns alongside the legacy Claude shell excerpt', WINDOWS_ONLY, (context) => {
  const dir = createTempRoot(context);
  const check = mockPermissionProcess(context, timeoutResult);
  const input = fixture(dir, 'PowerShell', { stdout: TEXT, exitCode: 17 });

  assertUnindexedExcerpt(handleShellTrim(input, environment(dir)), TEXT);
  assert.equal(check.callCount(), 1);
  assert.deepEqual(readdirSync(path.join(dir, 'context-index', 'claude')), []);
});

test('a Windows permissions timeout warns alongside the raw CI fallback excerpt', WINDOWS_ONLY, (context) => {
  const dir = createTempRoot(context);
  const check = mockPermissionProcess(context, timeoutResult);
  const signature = {
    id: 'SIG-example',
    match: { logPattern: 'Synthetic build failure.' },
    owner: { pr: 1, label: 'example repair' },
    state: 'live',
    checked: new Date().toISOString(),
  };
  const stdout = signature.match.logPattern + '\n\n' + TEXT;
  const input = {
    ...fixture(dir, 'PowerShell', { stdout, exitCode: 17 }),
    tool_input: { command: 'gh run view 1 --log-failed' },
  };
  mkdirSync(path.join(dir, 'pursue'));
  writeFileSync(path.join(dir, 'pursue', 'ci-output'), 'block the CI output folder');

  const feedback = handlePursueCi(input, environment(dir), { readRegister: () => ok([signature]) });
  assertUnindexedExcerpt(feedback, stdout);
  assert.match(feedback.hookSpecificOutput.updatedToolOutput.stdout, /^Synthetic build failure\./);
  assert.equal(check.callCount(), 1);
  assert.deepEqual(readdirSync(path.join(dir, 'context-index', 'claude')), []);
});

test('an untrusted Windows directory is rejected even after a previous successful capture', WINDOWS_ONLY, (context) => {
  const dir = createTempRoot(context);
  let status = 10;
  const check = mockPermissionProcess(context, () => ({ status }));
  const env = environment(dir);
  const input = fixture(dir, MCP_READ, { content: [block(TEXT)] });

  assert.equal(handleContext(input, env)?.continue, false);
  status = 16;
  const refused = handleContext({ ...input, tool_use_id: 'toolu-second' }, env);
  assert.deepEqual(Object.keys(refused), ['systemMessage']);
  assert.match(refused.systemMessage, /\(check: untrusted-ace\)/);
  // One check before the first write, one before the second, one to name the refusal.
  assert.equal(check.callCount(), 3);
});
