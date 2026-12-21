import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { handleHint } from '../../scripts/hooks/context-hint.mjs';

describe('context hint', () => {
  test('advises on unbounded whole-file shell reads without changing permissions', () => {
    const result = handleHint({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log' } });
    assert.equal(result.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.match(result.hookSpecificOutput.additionalContext, /context\.mjs reduce/);
    assert.equal('permissionDecision' in result.hookSpecificOutput, false);
  });

  test('advises on unbounded PowerShell content reads', () => {
    assert.ok(handleHint({ tool_name: 'PowerShell', tool_input: { command: 'Get-Content C:\\logs\\run.log' } }));
  });

  test('skips bounded, probe, retrieval, and unrelated calls', () => {
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'cat /tmp/session.log | head -n 20' } }), null);
    assert.equal(handleHint({ tool_name: 'Bash', tool_input: { command: 'git status --short' } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'src/app.js', start_line: 5, end_line: 12 } }), null);
    assert.equal(handleHint({ tool_name: 'mcp__filesystem__write_file', tool_input: { path: 'large.log' } }), null);
  });

  test('advises on an unbounded large-file MCP read and recursive listing', () => {
    assert.ok(handleHint({ tool_name: 'mcp__filesystem__read_file', tool_input: { path: 'logs/session.jsonl' } }, {}, 'claude'));
    assert.ok(handleHint({ tool_name: 'mcp__filesystem__list_directory', tool_input: { path: '.', recursive: true } }));
  });
});
