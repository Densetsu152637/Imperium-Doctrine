#!/usr/bin/env node
// PreToolUse (Bash|PowerShell): best-effort git guard. Denies force pushes, hook bypasses and history
// rewrites of pushed commits for everyone, any push from workflow subagents, and git commit/push by root before
// intake (see intake-gate.mjs). Ask-level rules (remote ref deletion, publish, tag-push and infrastructure
// apply) deny subagents and never prompt root, so an unattended session does not halt. Fails open.
import { isMain, isSubagent, preToolDecision, runHook, str } from './lib/hook-io.mjs';
import { evaluateGitCommand } from './lib/git-rules.mjs';
import { denyBody, intakeState, logFailOpen, unknownReason } from './lib/intake-state.mjs';

export function handle(input, env = process.env, overrides = {}) {
  if (input.hook_event_name && input.hook_event_name !== 'PreToolUse') return null;
  const tool = str(input.tool_name);
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || !command.trim()) return null;
  let intakeMessage;
  if (!isSubagent(input)) {
    const state = intakeState(input.session_id, env);
    if (state === 'missing') intakeMessage = denyBody(env);
    else if (state === 'unknown' && /git/i.test(command)) logFailOpen('git-guard', input, unknownReason(input.session_id, env), env);
  }
  const finding = evaluateGitCommand(command, {
    intakeMessage,
    shell: tool === 'PowerShell' ? 'powershell' : 'bash',
    isLeaf: isSubagent(input),
    cwd: str(input.cwd) || process.cwd(),
    ...overrides,
  });
  if (!finding) return null;
  if (finding.level === 'deny' || isSubagent(input)) return preToolDecision('deny', `DOCTRINE-DENY:${finding.rule}: ${finding.message}`);
  // Ask-level rules (delete-ref, publish, infra-apply) deny subagents but never prompt root: a
  // prompt halts an unattended session, so root's own authorization rules govern these commands.
  return null;
}

if (isMain(import.meta.url)) await runHook('git-guard', handle);
