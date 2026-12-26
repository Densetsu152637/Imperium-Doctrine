import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { hookFiles } from '../../../scripts/hosts/adapters/hooks.mjs';
import { parse } from '../../../scripts/hooks/lib/events.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFile(new URL(path, repo), 'utf8');
const readJson = async (path) => JSON.parse(await read(path));
const loadHost = (host) => readJson(`hosts/${host}/host.json`);

test('root and leaf can follow their host-owner routes to the declaration procedure', async () => {
  const [root, leaf, adapters, index, claude, hooks] = await Promise.all([
    read('workflows/AGENTS.root.md'), read('workflows/AGENTS.leaf.md'),
    read('guides/host-adapters.md'), read('hosts/README.md'),
    read('hosts/claude-code.md'), read('hooks/README.md'),
  ]);

  assert.match(root, /\]\(\.\.\/guides\/host-adapters\.md#/);
  assert.match(adapters, /\]\(\.\.\/hosts\/README\.md\)/);
  assert.match(index, /`hosts\/claude-code\.md`/);
  assert.match(leaf, /\| Host tool names \| .*controls named in the brief/);
  assert.match(claude, /### Leaf[\s\S]*hooks\/README\.md/);
  assert.match(claude, /\]\(\.\.\/hooks\/README\.md#session-start-loader\)/);
  assert.match(hooks, /## Session start loader[\s\S]*\]\(#inspect-hook-declarations\)/);
  assert.match(hooks, /^## Inspect hook declarations$/m);
});

test('Codex scoped shell declaration matches Bash and leaves a normalized PowerShell event outside it', async () => {
  const host = await loadHost('codex');
  const [[path, body]] = hookFiles(host);
  const { PreToolUse } = JSON.parse(body).hooks;
  const [shellGuard] = PreToolUse;
  const matcher = new RegExp(shellGuard.matcher, 'u');

  assert.equal(path, 'hooks/hooks.json');
  assert.equal(matcher.test('Bash'), true);
  assert.equal(matcher.test('PowerShell'), false);
  for (const agent_id of [undefined, 'implementer-fixture']) {
    const event = (tool_name) => parse({ hook_event_name: 'PreToolUse', tool_name, agent_id });
    assert.equal(event('Bash').isLeaf, Boolean(agent_id));
    assert.equal(event('Bash').event, 'pre_tool');
    assert.equal(event('Bash').tool, 'shell');
    assert.equal(event('PowerShell').tool, 'shell');
  }
  assert.equal(parse({ hook_event_name: 'ShellFinished', tool_name: 'Bash' }).event, undefined);

  const [{ command }] = shellGuard.hooks;
  assert.match(command, /^node -e "/);
  assert.match(command, /join\(process\.env\.PLUGIN_ROOT,'scripts\/hooks\/git-guard\.mjs'\)/);
  assert.doesNotMatch(command, /<absolute-pack-path>/);
});

test('Antigravity emits an opt-in workspace template with its own matcher and launcher contract', async () => {
  const host = await loadHost('antigravity');
  const [[path, body]] = hookFiles(host);
  const [shellGuard] = JSON.parse(body)['doctrine-git'].PreToolUse;
  const matcher = new RegExp(shellGuard.matcher, 'u');

  assert.equal(path, 'hooks.example.json');
  assert.equal(matcher.test('run_command'), true);
  assert.equal(matcher.test('Bash'), false);
  assert.equal(shellGuard.hooks[0].command, 'node "<absolute-pack-path>/scripts/hooks/git-guard.mjs" --host antigravity');
  assert.doesNotMatch(shellGuard.hooks[0].command, /PLUGIN_ROOT/);
});

test('Claude exec declarations use a separate interpreter and script argument and may share a script', async () => {
  const { PreToolUse, SessionStart } = (await readJson('hooks/hooks.json')).hooks;
  const gitGuard = PreToolUse.find(({ hooks }) =>
    hooks.some(({ args }) => args[0].endsWith('/git-guard.mjs')));
  assert.equal(gitGuard.hooks[0].command, 'node');
  assert.equal(gitGuard.hooks[0].args[0], '${CLAUDE_PLUGIN_ROOT}/scripts/hooks/git-guard.mjs');
  const startupArgs = SessionStart.flatMap(({ hooks }) => hooks.map(({ args }) => args));
  assert.equal(new Set(startupArgs.map(([script]) => script)).size, 1);
  assert.ok(startupArgs.length > 1);
  assert.equal(new Set(startupArgs.map((args) => JSON.stringify(args))).size, startupArgs.length);
});

test('no generated native registration for an unregistered host or a passive host', async () => {
  const codex = await loadHost('codex');
  const generic = await loadHost('generic');

  assert.deepEqual(hookFiles(generic), []);
  assert.deepEqual(hookFiles({ ...codex, hooks: { ...codex.hooks, mode: 'none' } }), []);
  assert.deepEqual(hookFiles({ ...codex, id: 'unknown-fixture-host' }), []);
});
