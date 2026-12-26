import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkGate, decideScope, SYSTEMS } from '../../../.github/ci-scope.mjs';
import { openScope } from '../../../scripts/context/policy.mjs';
import { openStore } from '../../../scripts/context/store.mjs';
import { handleContext } from '../../../scripts/hooks/context-output.mjs';
import { makeContextTmp } from '../../hooks/context-fixture.mjs';
import { rmTmp } from '../../hooks/helpers.mjs';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('root and assigned workflow writers reach the existing shared GitHub Actions skill', () => {
  assert.match(read('AGENTS.md'), /\[root workflow\]\(workflows\/AGENTS\.root\.md\)/);
  assert.match(read('AGENTS.md'), /\[leaf entrance\]\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);

  const leaf = read('workflows/AGENTS.leaf.md');
  assert.match(leaf, /^\| GitHub Actions workflows[^|]+\| .doctrine:github-actions. \|$/m);
  assert.doesNotMatch(leaf, /^\|[^|\n]*Dependency advisory[^|\n]*\|[^|\n]*doctrine:github-actions/m);

  const guide = read('skills/github-actions/SKILL.md');
  assert.match(guide, /^Role: shared\..+Load when: .+diagnosing GitHub Actions workflows/m);
  assert.match(guide, /^## Diagnose hosted checks$/m);
});

test('a docs-only train PR still reaches every Docs gate dependency', () => {
  const workflow = read('.github/workflows/docs.yml');
  const events = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
  const pullRequest = events.match(/\n  pull_request:\n((?: {4}[^\n]*\n)+)/)?.[1];
  assert.match(pullRequest ?? '', /types: \[opened, synchronize, reopened, edited\]/);
  assert.doesNotMatch(pullRequest ?? '', /paths(?:-ignore)?:/);

  const gate = workflow.slice(workflow.indexOf('\n  gate:'));
  const dependencies = /needs: \[([^\]]+)\]/.exec(gate)?.[1].split(', ') ?? [];
  assert.ok(dependencies.includes('tools-pin'));
  assert.match(gate, /always\(\)/);
  assert.deepEqual(workflow.match(/^ *permissions:[^\n]*\n(?: +[^\n]+\n)*/gm), ['permissions:\n  contents: read\n']);
  assert.match(gate, /run: node \.github\/ci-scope\.mjs gate/);

  const event = { eventName: 'pull_request', baseRef: 'release/2.4.0', changedPaths: ['guides/validation.md'] };
  const scope = decideScope(event);
  const needs = Object.fromEntries(dependencies.map((job) => [job, { result: 'success' }]));
  assert.deepEqual(SYSTEMS[scope], ['ubuntu-latest']);
  assert.equal(checkGate({ needs, scope }).ok, true);

  const incomplete = Object.fromEntries(Object.entries(needs).filter(([job]) => job !== 'tools-pin'));
  assert.deepEqual(checkGate({ needs: incomplete, scope }), { ok: false, error: ['tools-pin: missing'] });
  assert.deepEqual(checkGate({ needs: { ...needs, xhost: { result: 'skipped' } }, scope }), { ok: false, error: ['xhost: skipped'] });
  const retargeted = decideScope({ ...event, baseRef: 'main' });
  assert.ok(SYSTEMS[retargeted].includes('windows-latest'));
  assert.ok(SYSTEMS[retargeted].includes('macos-latest'));
});

for (const [tool, command] of [
  ['Bash', 'git show HEAD:guides/validation.md'],
  ['PowerShell', 'Get-Content -LiteralPath guides/validation.md'],
]) {
  test('Codex ' + tool + ' retains the eligible read with unknown exit status', (context) => {
    const dir = makeContextTmp('doctrine-checks-evidence-');
    context.after(() => rmTmp(dir));
    const env = { DOCTRINE_DATA_DIR: dir };
    const sentinel = tool + ' supplied read excerpt';
    const input = {
      hook_event_name: 'PostToolUse',
      cwd: join(dir, 'checkout'),
      session_id: 'checks-shell',
      tool_use_id: 'approved-read',
      tool_name: tool,
      tool_input: { command },
      tool_response: sentinel + '\n' + 'Ordinary example job summary.\n'.repeat(200),
    };

    const receipt = handleContext(input, env);
    assert.match(receipt?.stopReason ?? '', /^Exit status unavailable from hook\./);
    const locator = /--scope ([a-f0-9]+) --host codex --id ([a-f0-9]+) --part 0/.exec(receipt.stopReason);
    assert.ok(locator, 'capture returns a resolvable reference');
    const [, scopeKey, sourceId] = locator;
    const scope = openScope(scopeKey, env);
    assert.ok(scope);
    const store = openStore(scope, { readOnly: true });
    try {
      assert.ok(store.read(sourceId, 0)?.text.startsWith(sentinel));
      assert.deepEqual(store.list().map(({ id }) => id), [sourceId]);
    } finally {
      store.close();
    }

    const adjacent = { ...input, tool_use_id: 'adjacent-status', tool_input: { command: 'git status --short' } };
    assert.equal(handleContext(adjacent, env), null);
    const running = {
      ...input,
      tool_use_id: 'incomplete-read',
      tool_response: { stdout: input.tool_response, exit_code: 0, session_id: 117 },
    };
    assert.equal(handleContext(running, env), null);
  });
}
