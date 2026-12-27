// The plan guard: a subagent stays on the agent's side of a live plan; root and projects without one are untouched.
import '../sandbox-home.mjs';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, liveFolders } from '../../scripts/hooks/plan-guard.mjs';
import { planDecision } from '../../scripts/hooks/lib/hook-io.mjs';

const hook = (name) => fileURLToPath(new URL(`../../scripts/hooks/${name}`, import.meta.url));
let root;
let live;
let env;
const sub = (tool_name, tool_input) => ({ hook_event_name: 'PreToolUse', agent_id: 'a1', cwd: root, tool_name, tool_input });
const bash = (command) => sub('Bash', { command });
const reason = (input, e = env) => handle(input, e)?.hookSpecificOutput.permissionDecisionReason ?? null;

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-guard-'));
  live = path.join(root, 'plan-live');
  fs.mkdirSync(path.join(live, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'state'));
  const plan = { name: 'roadmap', worktree: live, plan: path.join(live, 'docs'), base: 'main' };
  fs.writeFileSync(path.join(root, 'state', 'live.json'), JSON.stringify({ format: 1, plans: { k: plan } }));
  env = { IMPERIUM_PLAN_STATE_DIR: path.join(root, 'state') };
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe('plan-guard', () => {
  // Every real case and every harmless one of both reviews, so that a change cannot trade one for the other.
  const DENIED = [
    'bunx tsx scripts/plan.mjs publish --as root',
    'pnpm exec tsx scripts/plan.mjs publish --as root',
    'deno run -A scripts/plan.mjs publish --as root',
    'coproc node scripts/plan.mjs publish --as root',
    'node scripts/plan.mjs complete N1 --plan @roadmap --as root',
    'node scripts/plan.mjs sync --plan @roadmap --as "root"',
    'node scripts/plan.mjs live register-primary --plan /primary/roadmap --name roadmap --as root',
    'node scripts/plan.mjs set N1 status done --as=root --plan @roadmap',
    'node /x/plan.mjs set N1 status done --branch-copy',
    'PLAN=scripts/plan.mjs; cd w && node "$PLAN" accept N1 --as root',
    'bash -c "node scripts/plan.mjs accept N1 --as root"',
    "bash <<'END'\nnode scripts/plan.mjs accept N1 --as root\nEND",
    'env X=1 node scripts/plan.mjs publish --as root',
    'sudo node plan.mjs publish --as root',
    'ls | xargs node plan.mjs complete --as root',
    'nohup ./plan.mjs publish --as=root',
    'timeout 60 node plan.mjs publish --as root',
    'sudo bash -c "node plan.mjs publish --as root"',
    'cmd /c node plan.mjs publish --as root',
    'for i in A B; do node plan.mjs accept $i --as root; done',
    'if true; then node plan.mjs publish --as root; fi',
    'if false; then :; elif node plan.mjs publish --as root; then :; fi',
    'if false; then :; else node plan.mjs publish --as root; fi',
    'if node plan.mjs publish --as root; then :; fi',
    'while ! node plan.mjs publish --as root; do sleep 1; done',
    'until node plan.mjs publish --as root; do sleep 1; done',
    '! node plan.mjs publish --as root',
    '{ node plan.mjs publish --as root; }',
    'f() { node plan.mjs publish --as root; }; f',
    'function f { node plan.mjs publish --as root; }; f',
    '(node plan.mjs publish --as root)',
    'npx tsx scripts/plan.mjs publish --as root',
    'bun scripts/plan.mjs publish --as root',
    'wsl bash -lc "node plan.mjs publish --as root"',
    'find . -name a -exec node plan.mjs publish --as root \\;',
  ];
  const DENIED_POWERSHELL = [
    'pwsh -Command "node plan.mjs publish --as root"',
    '$r = node plan.mjs publish --as root',
    '$r=node plan.mjs publish --as root',
    'if ($x) { node plan.mjs publish --as root }',
    'foreach ($n in $l) { node plan.mjs accept $n --as root }',
  ];
  const ALLOWED = [
    'node scripts/plan.mjs claim renew',
    'node scripts/plan.mjs claim end --pr o/r#1',
    'node scripts/plan.mjs update --status "in review"',
    'node scripts/plan.mjs update --status "in review" --if-node revision-from-claim',
    'node scripts/plan.mjs update --evidence "2=required check passed" --if-node revision-from-claim',
    'node scripts/plan.mjs update --check 2 --evidence "2=required check passed" --if-node revision-from-claim',
    'node scripts/plan.mjs claim end --pr o/r#1 --if-node revision-from-claim',
    'for i in A B; do node scripts/plan.mjs show $i; done',
    'if true; then node scripts/plan.mjs claim renew; fi',
    'grep -rn -- "--as root" scripts/plan',
    'grep -rn -- "--as root" scripts/plan.mjs',
    'rg -e --branch-copy scripts/plan.mjs',
    'for f in a b; do grep -- --branch-copy plan.mjs; done',
    'git commit -m "docs: the plan says --as root is for root"',
    'node --test --test-name-pattern "--as root" tests/plan.test.mjs',
    'echo node scripts/plan.mjs publish --as root',
    'env | grep -- --branch-copy plan.mjs',
    'find . -name plan.mjs',
    "cat > plan-notes.md <<'END'\nroot runs plan.mjs --as root\nEND",
    'othertool --as root',
  ];

  test('refuses a subagent the coordinating statements, however they are started', () => {
    for (const command of DENIED) assert.match(reason(bash(command)) ?? '', /^DOCTRINE-DENY:plan-root:/, command);
    for (const command of DENIED_POWERSHELL)
      assert.match(reason(sub('PowerShell', { command })) ?? '', /^DOCTRINE-DENY:plan-root:/, command);
  });

  test('leaves the agent commands and mere mentions alone', () => {
    for (const command of ALLOWED) assert.equal(reason(bash(command)), null, command);
  });

  test('refuses edits inside a live folder and allows them elsewhere', () => {
    for (const file of [path.join(live, 'docs', 'nodes', 'n1.json'), path.join(live, 'docs', 'new.txt'), 'plan-live/docs/plan.json']) {
      assert.match(reason(sub('Edit', { file_path: file })) ?? '', /^DOCTRINE-DENY:plan-files:/, file);
      assert.match(reason(sub('Write', { file_path: file })) ?? '', /plan-files/, file);
    }
    assert.match(reason(sub('NotebookEdit', { notebook_path: path.join(live, 'docs', 'a.ipynb') })) ?? '', /plan-files/);
    for (const file of [path.join(live, 'local.cache'), path.join(root, 'work', 'a.md'), path.join(root, 'plan-live-notes.md'), '..other/a'])
      assert.equal(reason(sub('Write', { file_path: file })), null, file);
  });

  test('never checks root, and a call it cannot read is refused to a subagent only', () => {
    const call = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: {} };
    assert.equal(handle(call, env), null);
    assert.equal(handle({ ...call, tool_input: { command: 'node plan.mjs publish --as root' } }, env), null);
    assert.equal(handle({ ...call, tool_name: 'Write', tool_input: { file_path: path.join(live, 'docs', 'x') } }, env), null);
    assert.match(reason(sub('Bash', {})) ?? '', /plan-unreadable/);
    assert.match(reason(sub('Write', {})) ?? '', /plan-unreadable/);
    assert.match(reason(bash(`plan ${'x'.repeat(1000001)}`)) ?? '', /plan-unreadable/);
  });

  test('does nothing without a live plan', () => {
    const none = { IMPERIUM_PLAN_STATE_DIR: path.join(root, 'absent') };
    assert.deepEqual(liveFolders(none), []);
    assert.equal(reason(bash('node plan.mjs publish --as root'), none), null);
    assert.equal(reason(sub('Bash', {}), none), null);
  });

  test('an unreadable registry still refuses the statements and names no folder', () => {
    const state = path.join(root, 'broken');
    fs.mkdirSync(state);
    fs.writeFileSync(path.join(state, 'live.json'), 'not json');
    const broken = { IMPERIUM_PLAN_STATE_DIR: state };
    assert.equal(liveFolders(broken), null);
    assert.match(reason(bash('node plan.mjs publish --as root'), broken) ?? '', /plan-root/);
    assert.equal(reason(sub('Write', { file_path: path.join(live, 'x') }), broken), null);
  });

  test('covers Monitor and MCP writers', () => {
    assert.match(reason(sub('Monitor', { command: 'node plan.mjs publish --as root' })) ?? '', /plan-root/);
    assert.equal(reason(sub('Monitor', { ws: { url: 'wss://example' } })), null);
    const file = path.join(live, 'docs', 'x.md');
    for (const [tool, input] of [
      ['mcp__filesystem__write_file', { path: file }],
      ['mcp__filesystem__move_file', { source: file, destination: path.join(root, 'y') }],
      ['mcp__filesystem__move_file', { source: live, destination: path.join(root, 'other') }],
      ['mcp__filesystem__move_file', { source: path.join(root, 'other'), destination: live }],
      ['mcp__plugin_desktop-commander_desktop-commander__edit_block', { file_path: file }],
    ]) assert.match(reason(sub(tool, input)) ?? '', /plan-files/, tool);
    assert.equal(reason(sub('mcp__filesystem__write_file', { path: path.join(root, 'y') })), null);
    assert.equal(reason(sub('mcp__filesystem__move_file', { source: path.join(live, 'cache'), destination: path.join(live, 'old-cache') })), null);
  });

  test('without a readable registry, a folder with a plan history stays closed', () => {
    const state = path.join(root, 'unread');
    fs.mkdirSync(state);
    fs.writeFileSync(path.join(state, 'live.json'), 'not json');
    const folder = path.join(root, 'history');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, '.plan.history.jsonl'), '');
    const unread = { IMPERIUM_PLAN_STATE_DIR: state };
    assert.match(reason(sub('Write', { file_path: path.join(folder, 'nodes', 'a.md') }), unread) ?? '', /plan-files/);
    assert.equal(reason(sub('Write', { file_path: path.join(root, 'a.md') }), unread), null);
  });

  test('a Git Bash drive path is the same folder', { skip: process.platform !== 'win32' }, () => {
    const posix = path.join(live, 'docs', 'x').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`).replaceAll('\\', '/');
    assert.match(reason(sub('Write', { file_path: posix })) ?? '', /plan-files/);
  });

  test('a failing check denies a subagent only where a registry exists, and never reaches root', async () => {
    const broken = () => Promise.reject(new Error('missing'));
    const denied = await planDecision(bash('ls'), env, broken);
    assert.match(denied.hookSpecificOutput.permissionDecisionReason, /plan-unreadable/);
    assert.equal(await planDecision({ ...bash('ls'), agent_id: undefined }, env, broken), null);
    assert.equal(await planDecision(bash('ls'), { IMPERIUM_PLAN_STATE_DIR: path.join(root, 'none') }, broken), null);
  });

  test('runs inside the git guard and the intake gate', () => {
    for (const [args, input, rule] of [
      [[hook('git-guard.mjs')], bash('node plan.mjs publish --as root'), /plan-root/],
      [[hook('intake-gate.mjs'), '--mode', 'pre'], sub('Write', { file_path: path.join(live, 'docs', 'x') }), /plan-files/],
    ]) {
      const run = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env }, input: JSON.stringify(input) });
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, rule);
    }
  });

  test('the git guard keeps its own decision, with a live plan too', () => {
    const run = spawnSync(process.execPath, [hook('git-guard.mjs')], { encoding: 'utf8', env: { ...process.env, ...env }, input: JSON.stringify(bash('git push --force origin main')) });
    assert.match(run.stdout, /"permissionDecision":"deny"/);
    assert.doesNotMatch(run.stdout, /plan-/);
  });
});
