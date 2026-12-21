import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT, rmTmp, runHookScript } from './helpers.mjs';
import { makeContextTmp } from './context-fixture.mjs';

const FILE_READER = 'mcp__filesystem__read_text_file';
const FACT = 'The calibration seal is vermilion-arrow-791.';
const FILLER = 'Routine observation: the assembly remains stable.\n'.repeat(190);
const EVIDENCE = 'Inspection start.\n' + FILLER + FACT + '\n' + FILLER + 'Inspection complete.';
const TEXT_BLOCK = { type: 'text', text: EVIDENCE };
const REQUEST_PATH = 'request-only-locator.txt';
const CONTEXT_CLI = path.join(REPO_ROOT, 'scripts', 'context.mjs');

function fixture(t) {
  const root = makeContextTmp('doctrine-context-wire-');
  t.after(() => rmTmp(root));
  const cwd = path.join(root, 'checkout');
  const data = path.join(root, 'plugin-data');
  fs.mkdirSync(cwd);
  fs.mkdirSync(data);
  return {
    cwd,
    data,
    env: {
      CODEX_HOME: path.join(root, 'codex-home'),
      DOCTRINE_DATA_DIR: data,
      CLAUDE_PLUGIN_DATA: data,
      DOCTRINE_CONTEXT: '',
      CLAUDE_PLUGIN_OPTION_TRIMCHARS: '',
    },
  };
}

function invokeHook(work, host, overrides, env = work.env) {
  const input = {
    cwd: work.cwd,
    hook_event_name: 'PostToolUse',
    session_id: 'fixture-session',
    tool_use_id: 'fixture-tool-call',
    tool_name: FILE_READER,
    tool_input: { path: REQUEST_PATH },
    tool_response: host === 'codex' ? { content: [TEXT_BLOCK], isError: false } : [TEXT_BLOCK],
    ...overrides,
  };
  const result = runHookScript('context-output', input, { ...env, DOCTRINE_HOST: host }, {
    cwd: work.cwd,
    args: host === 'claude' ? ['--host', 'claude'] : [],
  });
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function pointers(preview) {
  const scope = preview.match(/--scope ([a-f0-9]{64})\b/)?.[1];
  const id = preview.match(/--id ([a-f0-9]{64})\b/)?.[1];
  assert.ok(scope, 'preview must supply an opaque scope for retrieval');
  assert.ok(id, 'preview must supply an opaque source ID for retrieval');
  return { scope, id };
}

function retrieval(work, host, scope, command, flags) {
  const result = spawnSync(process.execPath, [CONTEXT_CLI, command, '--scope', scope, '--host', host, ...flags], {
    cwd: work.cwd,
    env: { ...process.env, ...work.env, DOCTRINE_HOST: host, DOCTRINE_HOOK_TRACE: '' },
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function assertCodexPreview(result) {
  assert.ok(result.json, result.stdout);
  assert.deepEqual(Object.keys(result.json).sort(), ['continue', 'stopReason']);
  assert.equal(result.json.continue, false);
  const preview = result.json.stopReason;
  assert.equal(typeof preview, 'string');
  assert.ok(Buffer.byteLength(preview, 'utf8') < Buffer.byteLength(EVIDENCE, 'utf8') / 2);
  assert.ok(!preview.includes(FACT));
  return preview;
}

test('Codex filesystem MCP sends stop feedback and its hidden evidence survives across processes', (t) => {
  const work = fixture(t);
  const preview = assertCodexPreview(invokeHook(work, 'codex'));
  assert.ok(!preview.includes(REQUEST_PATH));
  const { scope, id } = pointers(preview);

  const search = retrieval(work, 'codex', scope, 'search', ['--query', 'vermilion']);
  assert.equal(search.status, 'partial');
  assert.ok(search.matches.some((match) => match.id === id && match.text.includes(FACT)));

  const read = retrieval(work, 'codex', scope, 'read', ['--id', id, '--part', '0']);
  assert.equal(read.status, 'partial');
  assert.equal(read.chunk.id, id);
  assert.equal(read.chunk.part, 0);
  assert.equal(read.chunk.start, 1);
  assert.ok(read.chunk.text.startsWith('Inspection start.'));
  const metadata = retrieval(work, 'codex', scope, 'list', []);
  assert.equal(metadata.sources.length, 1);
  assert.equal(metadata.sources[0].tool, FILE_READER);
  assert.ok(!JSON.stringify(metadata).includes(REQUEST_PATH));
  assert.deepEqual(fs.readdirSync(work.cwd), []);
});

test('Claude filesystem MCP returns a bounded text block and independent retrieval', (t) => {
  const work = fixture(t);
  const result = invokeHook(work, 'claude');
  assert.ok(result.json, result.stdout);
  assert.deepEqual(Object.keys(result.json), ['hookSpecificOutput']);
  const output = result.json.hookSpecificOutput;
  assert.deepEqual(Object.keys(output).sort(), ['hookEventName', 'updatedToolOutput']);
  assert.equal(output.hookEventName, 'PostToolUse');
  assert.equal(output.updatedToolOutput.length, 1);
  const [block] = output.updatedToolOutput;
  assert.deepEqual(Object.keys(block).sort(), ['text', 'type']);
  assert.equal(block.type, 'text');
  assert.ok(Buffer.byteLength(block.text, 'utf8') < Buffer.byteLength(EVIDENCE, 'utf8') / 2);
  assert.ok(!block.text.includes(FACT));
  const { scope } = pointers(block.text);
  const search = retrieval(work, 'claude', scope, 'search', ['--query', 'vermilion']);
  assert.equal(search.status, 'partial');
  assert.ok(search.matches.some((match) => match.text.includes(FACT)));
});

test('Codex shell stop feedback retains a known exit status and failure detail', (t) => {
  const work = fixture(t);
  const failure = 'Inspection failed: calibration fixture disconnected.';
  const result = invokeHook(work, 'codex', {
    tool_name: 'Bash',
    tool_input: { command: 'cat inspection.log' },
    tool_response: { stdout: EVIDENCE, stderr: failure, exit_code: 17 },
  });
  const preview = assertCodexPreview(result);
  assert.match(preview, /Process exited with code 17\./);
  assert.ok(preview.includes(failure));
});

test('Codex captures bare read-only shell output with an explicit unknown-status notice', (t) => {
  const work = fixture(t);
  const result = invokeHook(work, 'codex', {
    tool_name: 'Bash',
    tool_input: { command: 'git log --oneline' },
    tool_response: EVIDENCE,
  });
  const preview = assertCodexPreview(result);
  assert.match(preview, /Exit status unavailable/);
  pointers(preview);
});

test('a different Codex session cannot find the first session’s hidden fact', (t) => {
  const work = fixture(t);
  const original = pointers(assertCodexPreview(invokeHook(work, 'codex')));
  const otherText = EVIDENCE.replace(FACT, 'The backup calibration is still underway.');
  const second = invokeHook(work, 'codex', {
    session_id: 'other-fixture-session',
    tool_response: { content: [{ type: 'text', text: otherText }] },
  });
  const other = pointers(assertCodexPreview(second));
  assert.notEqual(other.scope, original.scope);
  const search = retrieval(work, 'codex', other.scope, 'search', ['--query', 'vermilion']);
  assert.equal(search.status, 'no_matches');
  assert.deepEqual(search.matches, []);
});

test('capture fails open if the configured data root is inside the checkout', (t) => {
  const work = fixture(t);
  const env = { ...work.env, DOCTRINE_DATA_DIR: path.join(work.cwd, 'plugin-data') };
  assert.equal(invokeHook(work, 'codex', {}, env).stdout, '');
  assert.deepEqual(fs.readdirSync(work.cwd), []);
});

const privateText = EVIDENCE + '\n-----BEGIN PRIVATE KEY-----\nfixture-only data\n-----END PRIVATE KEY-----';
const codexPassThrough = [
  ['failed MCP reply', { tool_response: { content: [TEXT_BLOCK], isError: true } }],
  ['unrecognized write tool', { tool_name: 'mcp__filesystem__write_file' }],
  ['MCP image block', { tool_response: { content: [TEXT_BLOCK, { type: 'image', data: 'AA==', mimeType: 'image/png' }] } }],
  ['structured MCP content', { tool_response: { content: [TEXT_BLOCK], structuredContent: { nextCursor: 'page-2' } } }],
  ['credential-like text', { tool_response: { content: [{ type: 'text', text: privateText }] } }],
  ['live shell session', {
    tool_name: 'Bash',
    tool_response: { stdout: EVIDENCE, exit_code: 0, session_id: 'live-process' },
  }],
  ['missing session ID', { session_id: undefined }],
  ['missing tool use ID', { tool_use_id: undefined }],
  ['nonabsolute working directory', { cwd: 'relative-checkout' }],
];

for (const [name, overrides] of codexPassThrough) {
  test(`Codex leaves ${name} untouched and creates no stored evidence`, (t) => {
    const work = fixture(t);
    assert.equal(invokeHook(work, 'codex', overrides).stdout, '');
    assert.deepEqual(fs.readdirSync(work.data), []);
  });
}

test('Claude leaves a failed or structured MCP reply untouched', (t) => {
  const work = fixture(t);
  const failed = { content: [TEXT_BLOCK], isError: true };
  const structured = { content: [TEXT_BLOCK], structuredContent: { nextCursor: 'page-2' } };
  for (const tool_response of [failed, structured]) {
    assert.equal(invokeHook(work, 'claude', { tool_response }).stdout, '');
  }
  assert.deepEqual(fs.readdirSync(work.data), []);
});

test('capture opt-out leaves otherwise eligible replies untouched on both hosts', (t) => {
  const work = fixture(t);
  const env = { ...work.env, DOCTRINE_CONTEXT: 'off' };
  for (const host of ['codex', 'claude']) {
    assert.equal(invokeHook(work, host, {}, env).stdout, '');
  }
  assert.deepEqual(fs.readdirSync(work.data), []);
});
