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
import { hookFiles } from '../../../scripts/hosts/adapters/hooks.mjs';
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
    const fault = async () => { throw Error('fault'); };
    const stalled = () => new Promise(() => {});
    assert.match(deny(host, await portableHook(host, request, fault, 20)), /guard-error/);
    assert.match(deny(host, await portableHook(host, request, stalled, 20)), /guard-timeout/);
  });
}

test('portable analysis rejects a late allow even before its timer callback runs', async () => {
  const budgetMs = 5;
  const wait = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const lateAllow = () => {
    // Hold the timer queue to make the allow continuation run before the due timer.
    assert.equal(Atomics.wait(wait, 0, 0, 35), 'timed-out');
    return { decision: 'allow' };
  };
  const result = await portableHook('codex', input('codex', 'git status'), lateAllow, budgetMs);
  assert.match(deny('codex', result), /guard-timeout/);
});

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

test('the Claude field onFailure stays out of the hooks generated for other hosts', () => {
  for (const host of loadRegistry().hosts.filter(({ id }) => id !== 'claude-code')) {
    for (const [, manifest] of hookFiles(host)) assert.doesNotMatch(manifest, /onFailure/, host.id);
  }
});

test('context hooks register only eligible Codex tools and leave Antigravity unchanged', () => {
  const { hosts } = loadRegistry();
  const codex = hosts.find(host => host.id === 'codex');
  const [[codexPath, codexManifest]] = hookFiles(codex);
  assert.equal(codexPath, 'hooks/hooks.json');
  const { hooks } = JSON.parse(codexManifest);
  assert.equal(codex.guards['context-hint'], 'hook');
  assert.equal(codex.guards['context-output'], 'hook');
  const hint = hooks.PreToolUse.find(group => group.hooks[0].command.includes('/context-hint.mjs'));
  const [output] = hooks.PostToolUse;
  assert.match(hint.hooks[0].command, /runContextHint\('codex'\)/);
  assert.match(output.hooks[0].command, /runContextHook\('codex'\)/);

  for (const { matcher } of [hint, output]) {
    const pattern = new RegExp(matcher);
    for (const name of [
      'Bash', 'PowerShell', 'mcp__filesystem__read_file', 'mcp__filesystem__read_text_file',
      'mcp__filesystem__list_directory', 'mcp__filesystem__search_files',
    ]) {
      assert.match(name, pattern);
    }
    for (const name of [
      'Read', 'NotBash', 'write_stdin', 'mcp__filesystem__write_file',
      'mcp__filesystem__read_file_other', 'mcp__other__read_file', 'mcp__imperium__start_session',
    ]) {
      assert.doesNotMatch(name, pattern);
    }
  }

  const antigravity = hosts.find(host => host.id === 'antigravity');
  const [[, antigravityManifest]] = hookFiles(antigravity);
  assert.deepEqual(Object.keys(JSON.parse(antigravityManifest)['doctrine-git']), ['PreToolUse']);
  assert.doesNotMatch(antigravityManifest, /context-(hint|output|restore)/);
});

test('Codex restores context only when a compact session starts', () => {
  const codex = loadRegistry().hosts.find(host => host.id === 'codex');
  const [[, manifest]] = hookFiles(codex);
  const { hooks } = JSON.parse(manifest);
  assert.equal(codex.guards['context-restore'], 'hook');
  assert.equal(hooks.SessionStart.filter((group) => group.hooks[0].command.includes('context-restore')).length, 1);
  const [{ matcher, hooks: handlers }] = hooks.SessionStart;
  assert.equal(matcher, '^compact$');
  assert.equal(handlers.length, 1);
  assert.match(handlers[0].command, /scripts\/hooks\/context-restore\.mjs/);
  assert.match(handlers[0].command, /runContextRestore\('codex'\)/);
  assert.equal(hooks.PostCompact, undefined);
});

test('Codex runs the owner request queue on prompts, stops and session starts', () => {
  const { hosts } = loadRegistry();
  const codex = hosts.find(host => host.id === 'codex');
  const { hooks } = JSON.parse(hookFiles(codex)[0][1]);
  assert.equal(codex.guards['request-queue'], 'hook');
  for (const event of ['UserPromptSubmit', 'Stop', 'SessionStart']) {
    const { matcher, hooks: [{ command }] } = hooks[event].at(-1);
    assert.match(command, /request-queue\.mjs'\)\)\.href\)\.then\(m=>m\.runRequestQueue\('codex'\)\)/, event);
    if (event === 'SessionStart') for (const source of ['startup', 'resume', 'clear', 'compact', 'fork']) assert.match(source, new RegExp(matcher));
  }
  for (const id of ['antigravity', 'generic']) assert.equal(hosts.find(host => host.id === id).guards['request-queue'], 'text');
});

test('the packaged Codex launcher records a prompt and holds the stop', t => {
  const data = mkdtempSync(join(tmpdir(), 'doctrine-codex-queue-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const { hooks } = JSON.parse(hookFiles(loadRegistry().hosts.find(host => host.id === 'codex'))[0][1]);
  const env = { ...process.env, PLUGIN_ROOT: process.cwd(), DOCTRINE_DATA_DIR: data };
  const send = (event, fields) => {
    const input = JSON.stringify({ hook_event_name: event, session_id: 'cx1', turn_id: 't1', transcript_path: null, ...fields });
    const run = spawnSync(hooks[event].at(-1).hooks[0].command, { shell: true, input, encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout || 'null');
  };
  assert.match(send('UserPromptSubmit', { prompt: 'Fix the export' }).hookSpecificOutput.additionalContext, /recorded q1\..*--host codex --session cx1/);
  const refused = send('Stop', { stop_hook_active: false, last_assistant_message: 'Done.' });
  assert.equal(refused.decision, 'block');
  // Codex submits the reason as the next prompt; that text is not the owner's.
  assert.equal(send('UserPromptSubmit', { prompt: refused.reason })?.hookSpecificOutput.additionalContext.includes('recorded'), false);
  assert.match(send('SessionStart', { source: 'resume' }).hookSpecificOutput.additionalContext, /q1 new: Fix the export/);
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
