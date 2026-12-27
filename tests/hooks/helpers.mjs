// Shared test helpers (not a test file). Runs hook scripts as real child processes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../sandbox-home.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HOOKS_DIR = path.join(REPO_ROOT, 'scripts', 'hooks');
export const FIXTURES = path.join(REPO_ROOT, 'tests', 'hooks', 'fixtures');
export const SCHEMA_FIXTURE = path.join(FIXTURES, 'subagent-result.schema.json');

export function makeTmp(prefix = 'doctrine-hook-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function rmTmp(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* best effort */
  }
}

/** Run scripts/hooks/<name>.mjs with stdin text or an object (JSON-encoded). */
export function runHookScript(name, input, env = {}, opts = {}) {
  const stdin = typeof input === 'string' ? input : JSON.stringify(input);
  const r = spawnSync(process.execPath, [path.join(HOOKS_DIR, `${name}.mjs`), ...(opts.args ?? [])], {
    input: stdin,
    encoding: 'utf8',
    timeout: 20000,
    cwd: opts.cwd,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: REPO_ROOT, DOCTRINE_HOOK_TRACE: '', ...env },
  });
  let json = null;
  try {
    json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    /* leave null */
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

export const decisionOf = (r) => r.json?.hookSpecificOutput?.permissionDecision ?? null;
export const reasonOf = (r) => r.json?.hookSpecificOutput?.permissionDecisionReason ?? '';

/** A valid doctrine-result/1 object; override fields to make invalid variants. */
export function validResult(over = {}) {
  return {
    schema: 'doctrine-result/1',
    task_id: 'N3',
    status: 'ready for review',
    verdicts: [{ goal: 'hooks work', pass: true, evidence: 'node --test passes' }],
    commits: ['abc1234'],
    paths: ['scripts/hooks/git-guard.mjs'],
    next_action: { action: 'review', owner: 'root' },
    lessons: [],
    ...over,
  };
}

export function reportWith(obj, prose = 'Work finished.') {
  return `${prose}\n\n\`\`\`json\n${JSON.stringify(obj, null, 2)}\n\`\`\`\n`;
}

/** Write a subagent transcript whose first record is a user prompt; returns its path. */
export function writeSubagentTranscript(dir, { sessionId, agentId, prompt, style = 'string' }) {
  const file = path.join(dir, 'proj', sessionId, 'subagents', `agent-${agentId}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const content = style === 'blocks' ? [{ type: 'text', text: prompt }] : prompt;
  const rec = { type: 'user', isSidechain: true, message: { role: 'user', content } };
  fs.writeFileSync(file, JSON.stringify(rec) + '\n' + JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: 'ok' } }) + '\n');
  return file;
}

export function mainTranscriptPath(dir, sessionId) {
  return path.join(dir, 'proj', `${sessionId}.jsonl`);
}

export function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
