import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { hookFiles } from '../../../scripts/hosts/adapters/hooks.mjs';
import { parse } from '../../../scripts/hooks/lib/events.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFile(new URL(path, repo), 'utf8');
const readJson = async (path) => JSON.parse(await read(path));
const loadHost = (host) => readJson(`hosts/${host}/host.json`);

const skillPath = 'skills/environment-configuration/SKILL.md';
const hookGuide = 'hooks/README.md';

function section(text, heading) {
  const start = text.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, heading);
  const body = text.slice(start + heading.length + 2);
  const end = body.indexOf('\n## ');
  return end === -1 ? body : body.slice(0, end);
}

for (const hostId of ['claude-code', 'codex', 'antigravity', 'generic']) {
  test(`${hostId} installed root and leaf routes reach hook inspection through the shared owner`, () => {
    const { hosts, errors } = loadRegistry(DEFAULT_ROOT);
    assert.deepEqual(errors, []);
    const host = hosts.find(({ id }) => id === hostId);
    assert.ok(host, hostId);
    const { contents } = renderPackage(host, { root: DEFAULT_ROOT });
    const packaged = (path) => {
      assert.ok(contents.has(path), `${hostId} package omits ${path}`);
      return contents.get(path).toString('utf8');
    };

    const hostEntry = packaged(host.entry.file);
    if (hostId === 'claude-code') {
      assert.match(hostEntry, /^@AGENTS\.md$/m);
      assert.match(hostEntry, /\]\(hosts\/claude-code\.md#root\)/);
      assert.match(hostEntry, /\]\(hosts\/claude-code\.md#leaf\)/);
    }
    const entry = packaged('AGENTS.md');
    assert.match(entry, /\]\(workflows\/AGENTS\.root\.md\)/);
    assert.match(entry, /\]\(workflows\/AGENTS\.leaf\.md\)/);
    const root = section(packaged('workflows/AGENTS.root.md'), '## Owner index');
    const leaf = section(packaged('workflows/AGENTS.leaf.md'), '## Leaf index');
    assert.match(root, /^Shared owners: .*\]\(AGENTS\.leaf\.md#leaf-index\)/m);
    assert.match(leaf, /^\| Configuration or secrets \| `doctrine:environment-configuration` \|$/m);
    if (hostId !== 'claude-code') {
      const stub = packaged('.agents/skills/environment-configuration/SKILL.md');
      assert.ok(stub.includes(`(../../../${skillPath})`));
    }

    const procedure = section(packaged(skillPath), '## Inspect hook declarations');
    assert.match(procedure, /\]\(\.\.\/\.\.\/hosts\/README\.md#adapter-documents\)/);
    assert.match(procedure, /`unknown`/);
    const nativeManifest = hostId === 'antigravity' ? 'hooks.example.json' : 'hooks/hooks.json';
    if (hostId === 'generic') {
      assert.equal(host.hooks.mode, 'none');
      assert.equal(contents.has(nativeManifest), false);
      assert.equal(contents.has('hooks.example.json'), false);
      assert.match(procedure, /\bunsupported\b/);
    } else {
      assert.equal(host.hooks.mode, 'native');
      assert.ok(procedure.includes(`\`${nativeManifest}\``));
      assert.ok(JSON.parse(packaged(nativeManifest)));
    }
    if (hostId === 'claude-code') {
      const guide = packaged(hookGuide);
      assert.ok(guide.includes(`(../${skillPath}#inspect-hook-declarations)`));
      const startup = section(guide, '## Session start loader');
      assert.match(startup, /session-start loading, including `CLAUDE\.md` pointers after clear, compact, resume and fork/);
      assert.match(startup, /No other plugin should inject the workflow or `CLAUDE\.md`\./);
      assert.match(startup, /deletes the .*intake marker.* on compact, clear and resume/);
    } else {
      assert.equal(contents.has(hookGuide), false);
    }
  });
}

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
