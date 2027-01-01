import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkGate, decideScope, SYSTEMS } from '../../../.github/ci-scope.mjs';
import { openScope } from '../../../scripts/context/policy.mjs';
import { openStore } from '../../../scripts/context/store.mjs';
import { handleContext } from '../../../scripts/hooks/context-output.mjs';
import { buildSkillsPart, frontmatter } from '../../../scripts/hooks/lib/skills-index.mjs';
import { skillStubs } from '../../../scripts/hosts/adapters/skill-stubs.mjs';
import { makeContextTmp } from '../../hooks/context-fixture.mjs';
import { rmTmp } from '../../hooks/helpers.mjs';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('both role entrances load the GitHub Actions workflow guide for a missing check', () => {
  const instruction = read('AGENTS.md');
  assert.match(instruction, /\[root workflow\]\(workflows\/AGENTS\.root\.md\)/);
  assert.match(instruction, /\[leaf entrance\]\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read('workflows/AGENTS.leaf.md'), /^\| GitHub Actions [^|]+\| .doctrine:github-actions. \|$/m);

  const entry = /^- doctrine:github-actions: (.+)$/m.exec(buildSkillsPart({})?.full ?? '')?.[1];
  assert.match(entry ?? '', /GitHub Actions workflows/);

  const path = 'skills/github-actions/SKILL.md';
  const guide = read(path);
  const host = JSON.parse(read('hosts/generic/host.json'));
  const stubs = new Map(skillStubs(host, new Map([[path, Buffer.from(guide)]])));
  const stub = stubs.get('.agents/skills/github-actions/SKILL.md');
  assert.ok(stub);
  assert.equal(frontmatter(stub).description, entry);
  assert.match(stub, /\[skills\/github-actions\/SKILL\.md\]\(\.\.\/\.\.\/\.\.\/skills\/github-actions\/SKILL\.md\)/);
  assert.match(guide, /^Role: shared\..+Load when: .+diagnosing GitHub Actions workflows/m);
  assert.match(guide, /^## Diagnose hosted checks$/m);
});

test('an unrelated dependency advisory request has no GitHub Actions trigger in either route', () => {
  const entry = /^- doctrine:github-actions: (.+)$/m.exec(buildSkillsPart({})?.full ?? '')?.[1];
  const row = /^\| ([^|]+)\| .doctrine:github-actions. \|$/m.exec(read('workflows/AGENTS.leaf.md'))?.[1];
  assert.ok(entry && row);
  assert.doesNotMatch(entry + row, /dependency|advisory/i);
});

test('a docs-only PR traces its trigger, jobs, xhost scope and missing gate dependency', () => {
  const workflow = read('.github/workflows/docs.yml');
  const events = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
  const trigger = /\n  pull_request:\n((?: {4}[^\n]*\n)+)/.exec(events)?.[1] ?? '';
  const actions = /types: \[([^\]]+)\]/.exec(trigger)?.[1].split(', ') ?? [];
  assert.ok(actions.includes('synchronize'));
  assert.ok(actions.includes('edited'));
  assert.ok(!actions.includes('closed'));
  assert.doesNotMatch(trigger, /paths(?:-ignore)?:|branches:/);
  assert.match(trigger, /^ {4}branches-ignore: \['release\/\*\*'\]$/m);

  // Normalize only these workflow fields. Run scope and gate decisions through the production script.
  const entries = [...workflow.split('\njobs:\n')[1].matchAll(/^  ([\w-]+):\n((?: {4}[^\n]*\n|\n)*)/gm)];
  const jobs = new Map(entries.map(([, name, body]) => [name, body]));
  const runner = (name) => /^    runs-on: (.+)$/m.exec(jobs.get(name) ?? '')?.[1];
  const need = (name) => /^    needs: (.+)$/m.exec(jobs.get(name) ?? '')?.[1];
  assert.deepEqual([...jobs.keys()], ['scope', 'docs', 'hardware-trace', 'tools-pin', 'tools', 'xhost', 'ratio', 'gate']);
  assert.ok(['scope', 'docs', 'tools-pin', 'ratio'].every((name) => need(name) === undefined));
  assert.ok(['scope', 'docs', 'tools-pin', 'ratio', 'gate'].every((name) => runner(name) === 'ubuntu-latest'));
  assert.match(jobs.get('hardware-trace'), /uses: \.\/\.github\/workflows\/ci\.yml/);
  const hardwareTrace = read('.github/workflows/ci.yml');
  assert.match(hardwareTrace, /^on:\n  workflow_call:\n/m);
  assert.match(hardwareTrace, /os: \[ubuntu-latest, windows-latest\]/);
  assert.match(hardwareTrace, /uv python install 3\.12/);
  assert.match(hardwareTrace, /unittest discover -s \.\.\/\.\.\/\.\.\/tests\/hw_trace/);
  assert.doesNotMatch(hardwareTrace, /macos-latest|ubuntu-24\.04-arm/);
  const toolsWorkflow = read('.github/workflows/tools.yml');
  assert.match(toolsWorkflow, /^on:\n  workflow_call:/m);
  assert.match(toolsWorkflow, /node-version: 24/);
  assert.match(toolsWorkflow, /tests\/imperium-tools\/coverage\.test\.mjs/);
  assert.match(toolsWorkflow, /tests\/imperium-tools\/repo/);
  assert.match(toolsWorkflow, /tests\/cas\/removal\.py/);
  assert.match(toolsWorkflow, /tests\/cas\/real\.mjs/);
  assert.doesNotMatch(toolsWorkflow, /macos-latest|ubuntu-24\.04-arm/);
  assert.match(workflow, /release-inventory\.mjs .* --plugins \./);
  assert.match(workflow, /node --test tests\/check-docs/);
  assert.ok(read('tests/check-docs/tool-skills.test.mjs').length > 0);
  assert.match(jobs.get('tools-pin'), /run: node scripts\/check-tools-repo\.mjs\n/);
  assert.doesNotMatch(jobs.get('tools-pin'), /check-tools-repo\.mjs --release/);
  assert.match(jobs.get('tools-pin'), /node --test "tests\/imperium-tools\/\*\*\/\*\.test\.mjs"/);
  assert.match(jobs.get('tools-pin'), /node scripts\/tools-sync\.mjs --verify/);
  assert.equal(need('xhost'), 'scope');
  assert.equal(need('tools'), 'scope');
  assert.match(jobs.get('tools'), /uses: \.\/\.github\/workflows\/tools\.yml/);
  assert.match(runner('xhost') ?? '', /^\$\{\{ matrix\.os \}\}$/);
  assert.match(jobs.get('scope'), /os: \$\{\{ steps\.decide\.outputs\.os \}\}/);
  assert.match(jobs.get('scope'), /id: decide\n +env:\n +EVENT_NAME: \$\{\{ github\.event_name \}\}\n +BASE_REF: \$\{\{ github\.base_ref \}\}\n +run: node \.github\/ci-scope\.mjs scope/);
  assert.match(jobs.get('xhost'), /os: \$\{\{ fromJSON\(needs\.scope\.outputs\.os\) \}\}/);

  // The workflow ignores a release base, so scope runs only after a retarget; the script decision stays covered for both bases.
  const scope = decideScope({ eventName: 'pull_request', baseRef: 'release/0.19.0' });
  assert.deepEqual(SYSTEMS[scope], ['ubuntu-latest']);
  const retargeted = decideScope({ eventName: 'pull_request', baseRef: 'main' });
  assert.deepEqual(SYSTEMS[retargeted], ['ubuntu-latest', 'windows-latest']);
  const dependencies = need('gate')?.slice(1, -1).split(', ');
  assert.deepEqual(dependencies, [...jobs.keys()].filter((name) => name !== 'gate'));
  assert.match(jobs.get('gate'), /always\(\)/);
  assert.match(jobs.get('gate'), /NEEDS: \$\{\{ toJSON\(needs\) \}\}/);
  assert.match(jobs.get('gate'), /run: node \.github\/ci-scope\.mjs gate/);
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  for (const name of ['hardware-trace', 'tools']) {
    assert.match(jobs.get(name), /^    permissions:\n      contents: read\n/m);
  }
  assert.equal((workflow.match(/^    permissions:\n      contents: read$/gm) ?? []).length, 2);
  const needs = Object.fromEntries(dependencies.filter((job) => job !== 'tools-pin').map((job) => [job, { result: 'success' }]));
  assert.deepEqual(checkGate({ needs }), { ok: false, error: ['tools-pin: missing'] });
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
