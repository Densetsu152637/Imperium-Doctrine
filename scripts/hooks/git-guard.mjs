#!/usr/bin/env node
// PreToolUse (Bash|PowerShell): best-effort git guard. Denies force pushes, hook bypasses and history
// rewrites of pushed commits for everyone, and any push from workflow subagents. Fails open.
import { isMain, isSubagent, preToolDecision, runHook, str } from './lib/hook-io.mjs';
import { evaluateGitCommand } from './lib/git-rules.mjs';

export function handle(input, env = process.env, overrides = {}) {
  if (input.hook_event_name && input.hook_event_name !== 'PreToolUse') return null;
  const tool = str(input.tool_name);
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || !command.trim()) return null;
  const finding = evaluateGitCommand(command, {
    shell: tool === 'PowerShell' ? 'powershell' : 'bash',
    isLeaf: isSubagent(input),
    cwd: str(input.cwd) || process.cwd(),
    ...overrides,
  });
  if (!finding) return null;
  if (finding.level === 'deny' || isSubagent(input)) return preToolDecision('deny', `DOCTRINE-DENY:${finding.rule}: ${finding.message}`);
  return preToolDecision('ask', `DOCTRINE-ASK:${finding.rule}: ${finding.message}`);
}

if (isMain(import.meta.url)) await runHook('git-guard', handle);
