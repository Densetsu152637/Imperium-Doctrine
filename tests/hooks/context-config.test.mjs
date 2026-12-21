import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pluginRoot } from '../../scripts/hooks/lib/hook-io.mjs';
import { handleHint } from '../../scripts/hooks/context-hint.mjs';
import { makeTmp, rmTmp } from './helpers.mjs';

function readFixture(t, size = 16 * 1024 + 1, file = 'docs/large.md') {
  const cwd = fs.realpathSync.native(makeTmp('doctrine-context-read-'));
  t.after(() => rmTmp(cwd));
  const target = path.join(cwd, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'x'.repeat(size), 'utf8');
  return { cwd, target, input: { hook_event_name: 'PreToolUse', tool_name: 'Read', cwd, tool_input: { file_path: target } } };
}

describe('context hint', () => {
  test('advises on unbounded whole-file shell reads without changing permissions', () => {
    const result = handleHint({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log' } });
    assert.equal(result.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.ok(result.hookSpecificOutput.additionalContext.includes(path.join(pluginRoot(), 'scripts', 'context', 'reduce.mjs')));
    assert.match(result.hookSpecificOutput.additionalContext, /--host codex --session <SESSION_ID>/);
    assert.match(result.hookSpecificOutput.additionalContext, /save the first pipeline status immediately/);
    assert.equal('permissionDecision' in result.hookSpecificOutput, false);
  });

  test('advises on unbounded PowerShell content reads', () => {
    assert.ok(handleHint({ tool_name: 'PowerShell', tool_input: { command: 'Get-Content C:\\logs\\run.log' } }));
  });

  test('skips bounded, probe, retrieval, and unrelated calls', () => {
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log | head -n 20' } }), null);
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log | tail -n 20' } }), null);
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'cat README.md' } }), null);
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'git status --short' } }), null);
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log | node scripts/context.mjs search --scope abc --host codex --query key' } }), null);
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log | node scripts/context/reduce.mjs --host codex --session abc' } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'src/app.js', start_line: 5, end_line: 12 } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'logs/session.jsonl', start_line: 5, end_line: 12 } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'logs/session.jsonl', head: 20 } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'logs/session.jsonl', tail: 20 } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__search_files', tool_input: { pattern: '*.js' } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__write_file', tool_input: { path: 'large.log' } }), null);
  });

  test('advises on an unbounded large-file MCP read and recursive listing', () => {
    assert.ok(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'logs/session.jsonl' } }, {}, 'claude'));
    assert.ok(handleHint({ tool_name: 'mcp__filesystem__list_directory', tool_input: { path: '.', recursive: true } }));
    assert.ok(handleHint({ tool_name: 'mcp__filesystem__search_files', tool_input: { pattern: '**/*' } }));
  });

  test('respects context and trim opt-outs', () => {
    const input = { tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log' } };
    assert.equal(handleHint(input, { DOCTRINE_CONTEXT: '0' }), null);
    assert.equal(handleHint(input, { DOCTRINE_CONTEXT: 'off' }), null);
    assert.equal(handleHint(input, { CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }), null);
  });

  test('Claude Read denies a blind large workspace text file with exact page guidance', (t) => {
    const fixture = readFixture(t);
    const result = handleHint(fixture.input, {}, 'claude');
    assert.equal(result.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(result.hookSpecificOutput.permissionDecisionReason, /offset: 1.*limit: 200/);
    assert.match(result.hookSpecificOutput.permissionDecisionReason, /No file contents were inspected/);
  });

  test('Claude Read skips the 16 KiB boundary, pages, media, other hosts, and disabled capture', (t) => {
    const boundary = readFixture(t, 16 * 1024);
    const large = readFixture(t);
    assert.equal(handleHint(boundary.input, {}, 'claude'), null);
    assert.equal(handleHint({ ...large.input, tool_input: { file_path: large.target, offset: 1, limit: 200 } }, {}, 'claude'), null);
    assert.equal(handleHint({ ...large.input, tool_input: { file_path: large.target, unknown: true } }, {}, 'claude'), null);
    assert.equal(handleHint({ ...large.input, tool_input: { file_path: large.target.replace(/\.md$/, '.png') } }, {}, 'claude'), null);
    assert.equal(handleHint(large.input, {}, 'codex'), null);
    assert.equal(handleHint(large.input, { DOCTRINE_CONTEXT: 'off' }, 'claude'), null);
    assert.equal(handleHint(large.input, { CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }, 'claude'), null);
  });

  test('Claude Read skips outside-root and sensitive targets', (t) => {
    const fixture = readFixture(t);
    assert.equal(handleHint({ ...fixture.input, tool_input: { file_path: path.join(fixture.cwd, '..', 'outside.md') } }, {}, 'claude'), null);
    const sensitive = readFixture(t, 16 * 1024 + 1, '.aws/config.md');
    assert.equal(handleHint(sensitive.input, {}, 'claude'), null);
    assert.equal(handleHint({ ...fixture.input, tool_input: { file_path: path.join(fixture.cwd, 'missing.md') } }, {}, 'claude'), null);
  });

  test('Claude Read skips symlink targets', (t) => {
    const fixture = readFixture(t);
    const link = path.join(fixture.cwd, 'docs', 'linked.md');
    try {
      fs.symlinkSync(fixture.target, link);
    } catch {
      t.skip('symlink creation is unavailable');
      return;
    }
    assert.equal(handleHint({ ...fixture.input, tool_input: { file_path: link } }, {}, 'claude'), null);
  });
});
