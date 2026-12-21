import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { portableHook } from '../../../scripts/hooks/lib/portable-hook.mjs';
import { shellGuard } from '../../../scripts/hooks/lib/shell-guard.mjs';
import { evaluateGitCommand } from '../../../scripts/hooks/lib/git-rules.mjs';
import { dataDir } from '../../../scripts/hooks/lib/data-dir.mjs';
import { buildPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { validResult, reportWith } from '../../hooks/helpers.mjs';

const force = 'git push --force origin main';
const input = (host, command) => host === 'antigravity'
  ? { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: command } } }
  : { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } };

function deny(host, out) {
  if (host === 'antigravity') {
    assert.equal(out.decision, 'deny');
    return out.reason;
  }
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  return out.hookSpecificOutput.permissionDecisionReason;
}

for (const host of ['claude', 'codex', 'antigravity']) {
  test(host + ' shell decisions, unknown event, failures and deadline', async () => {
    const request = input(host, force);
    assert.match(deny(host, await portableHook(host, request)), /^DOCTRINE-DENY:force-push:/);
    assert.equal(await portableHook(host, input(host, 'git status')).then(r => r?.decision ?? 'allow'), 'allow');
    assert.equal(await portableHook(host, { hook_event_name: 'Unknown', hookEventName: 'Unknown' }), null);
    for (const fault of [async () => { throw Error('fault'); }, () => new Promise(() => {})]) {
      assert.match(deny(host, await portableHook(host, request, fault, 20)), /guard-error/);
    }
  });
}

test('seeded Git decisions retain the Claude wire format and host-specific denial reasons', async () => {
  const { ctxs, cases } = JSON.parse(readFileSync('tests/hooks/fixtures/git-rules-regression.json'));
  for (const [command, shell, index, expected] of cases) {
    const c = ctxs[index];
    const context = { shell, isLeaf: c.isLeaf, intakeMessage: c.intake, cwd: '/w',
      headIsPushed: () => c.pushed, headIsAncestorOf: () => c.ff, refIsTag: () => c.tag };
    const finding = evaluateGitCommand(command, context);
    assert.equal(finding ? finding.level + ':' + finding.rule : null, expected);
    const blocked = finding && (finding.level === 'deny' || c.isLeaf);
    const reason = blocked && 'DOCTRINE-DENY:' + finding.rule + ': ' + finding.message;
    const guard = event => shellGuard({ ...event, ...context });
    const out = await portableHook('claude', input('claude', command), guard);
    const golden = blocked ? { hookSpecificOutput: { hookEventName: 'PreToolUse',
      permissionDecision: 'deny', permissionDecisionReason: reason } } : null;
    assert.equal(JSON.stringify(out), JSON.stringify(golden));
    if (blocked) {
      for (const host of ['codex', 'antigravity']) {
        assert.equal(deny(host, await portableHook(host, input(host, command), guard)), reason);
      }
    }
  }
});

test('portable pack checks, plugin launcher and seeded intake fallback', t => {
  const out = mkdtempSync(join(tmpdir(), 'pack guards '));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const env = { ...process.env, HOME: out, USERPROFILE: out, DOCTRINE_SESSION_ID: 'session' };
  for (const key of ['DOCTRINE_HOST', 'DOCTRINE_DATA_DIR', 'CLAUDE_PLUGIN_DATA', 'CLAUDE_PLUGIN_ROOT', 'DOCTRINE_RESULT_SCHEMA']) delete env[key];
  const state = join(out, '.claude/plugins/data/doctrine-imperium-doctrine/state/session');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'intake-done'), '');
  const report = join(out, 'report.md');
  writeFileSync(report, reportWith(validResult()));
  assert.equal(dataDir({ DOCTRINE_DATA_DIR: 'x', CLAUDE_PLUGIN_DATA: 'y' }), 'x');
  for (const host of loadRegistry().hosts.filter(h => h.id !== 'claude-code')) {
    const { dir } = buildPackage(host, { root: process.cwd(), out });
    const run = (...args) => spawnSync(process.execPath, ['scripts/hooks/doctrine-check.mjs', ...args], { cwd: dir, env, encoding: 'utf8' });
    for (const args of [['git', 'git status'], ['intake', 'status'], ['result', report], ['skill-role', 'coding', 'leaf']]) {
      const r = run(...args);
      assert.equal(r.status, 0, r.stderr);
    }
    for (const args of [['git', force], ['result', 'AGENTS.md'], ['skill-role', 'dispatch', 'leaf']]) {
      const r = run(...args);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /^DOCTRINE-DENY:/);
    }
    if (host.id !== 'codex') continue;
    const { command } = JSON.parse(readFileSync(join(dir, 'hooks/hooks.json'))).hooks.PreToolUse[0].hooks[0];
    const r = spawnSync(command, { shell: true, env: { ...env, PLUGIN_ROOT: dir }, encoding: 'utf8', input: JSON.stringify(input('codex', force)) });
    assert.equal(r.status, 0, r.stderr);
    assert.match(deny('codex', JSON.parse(r.stdout)), /force-push/);
    const leaf = { ...input('codex', 'git push origin main'), agent_id: 'leaf' };
    const pushed = spawnSync(command, { shell: true, env: { ...env, PLUGIN_ROOT: dir }, encoding: 'utf8', input: JSON.stringify(leaf) });
    assert.match(deny('codex', JSON.parse(pushed.stdout)), /leaf-push/);
    checkStops(env, dir);
  }
});

function checkStops(env, dir) {
  const { command } = JSON.parse(readFileSync(join(dir, 'hooks/hooks.json'))).hooks.SubagentStop[0].hooks[0];
  const stop = (agent_type, agent_id, last_assistant_message) => {
    const input = JSON.stringify({ hook_event_name: 'SubagentStop', agent_type, agent_id, session_id: 's', last_assistant_message });
    const r = spawnSync(command, { shell: true, env: { ...env, PLUGIN_ROOT: dir }, input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(stop('explorer', 'other', 'done'), '');
  assert.equal(stop('doctrine-critic', 'valid', reportWith(validResult())), '');
  assert.equal(JSON.parse(stop('doctrine-critic', 'bad', 'done')).decision, 'block');
  assert.equal(stop('doctrine-critic', 'bad', 'done'), '');
}
