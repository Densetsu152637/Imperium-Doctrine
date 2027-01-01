// The Docs workflow's scope decision and final gate (.github/ci-scope.mjs), and the workflow wiring that uses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOBS, SYSTEMS, checkGate, decideScope } from '../../.github/ci-scope.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, '.github/ci-scope.mjs');
const workflow = readFileSync(join(root, '.github/workflows/docs.yml'), 'utf8').replace(/\r\n/g, '\n');
const jobsText = workflow.slice(workflow.indexOf('\njobs:\n'));
const jobBlock = (name) => jobsText.split(/\n(?=  [\w-]+:\n)/).find((block) => block.startsWith(`  ${name}:\n`)) ?? '';
const needsOf = (results) => Object.fromEntries(Object.entries(results).map(([name, result]) => [name, { result }]));
const green = Object.fromEntries(JOBS.map((name) => [name, 'success']));
const run = (command, env) => spawnSync(process.execPath, [script, command], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', ...env } });

test('ci-scope: only a pull request into release/** is cheap', () => {
  assert.equal(decideScope({ eventName: 'pull_request', baseRef: 'release/0.17.1' }), 'cheap');
  const full = [
    { eventName: 'pull_request', baseRef: 'main' },
    { eventName: 'pull_request', baseRef: '' },
    { eventName: 'pull_request' },
    { eventName: 'pull_request', baseRef: 'release/' },
    { eventName: 'pull_request', baseRef: 'releases/1' },
    { eventName: 'pull_request', baseRef: 'feature/release/1' },
    { eventName: 'push', baseRef: 'release/0.17.1' },
    { eventName: 'workflow_dispatch', baseRef: 'release/0.17.1' },
    { eventName: 'pull_request_target', baseRef: 'release/0.17.1' },
    { eventName: '', baseRef: '' },
    {},
  ];
  for (const input of full) assert.equal(decideScope(input), 'full', JSON.stringify(input));
  assert.equal(decideScope(), 'full');
  assert.deepEqual(SYSTEMS.cheap, ['ubuntu-latest']);
  assert.deepEqual(SYSTEMS.full, ['ubuntu-latest', 'windows-latest']);
});

test('ci-scope: the gate passes only when every job that should run succeeded', () => {
  const passes = (scope, changes) => checkGate({ needs: needsOf({ ...green, ...changes }), scope }).ok;
  assert.ok(passes('full', {}));
  assert.ok(passes('cheap', {}));
  for (const name of JOBS) {
    for (const result of ['failure', 'cancelled', 'skipped']) assert.ok(!passes('cheap', { [name]: result }), `${name} ${result}`);
  }
  assert.ok(!passes('full', { added: 'skipped' }));
  assert.ok(!checkGate({ needs: {}, scope: 'full' }).ok);
  assert.ok(!checkGate({ needs: null, scope: 'full' }).ok);
});

test('ci-scope: the command line writes the outputs and fails the gate closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-scope-'));
  try {
    const output = join(dir, 'output');
    assert.equal(run('scope', { EVENT_NAME: 'pull_request', BASE_REF: 'release/1.2.3', GITHUB_OUTPUT: output }).status, 0);
    assert.equal(readFileSync(output, 'utf8'), 'scope=cheap\nos=["ubuntu-latest"]\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  for (const event of ['pull_request', 'push', 'workflow_dispatch']) {
    const result = run('scope', { EVENT_NAME: event, BASE_REF: 'main' });
    assert.equal(result.status, 0, event);
    assert.equal(result.stdout, 'scope=full\nos=["ubuntu-latest","windows-latest"]\n', event);
  }
  assert.equal(run('gate', { NEEDS: JSON.stringify(needsOf(green)), SCOPE: 'full' }).status, 0);
  for (const NEEDS of ['', 'not json', '{}', 'null']) assert.equal(run('gate', { NEEDS, SCOPE: 'cheap' }).status, 1, NEEDS);
  for (const command of ['nope', 'constructor']) assert.equal(run(command, {}).status, 2, command);
});

test('ci-scope: the workflow takes its systems from the script and gates every job', () => {
  const names = [...jobsText.matchAll(/^  ([\w-]+):$/gm)].map((match) => match[1]);
  assert.deepEqual(names, [...JOBS, 'gate']);
  assert.match(jobBlock('gate'), new RegExp(`\\n    needs: \\[${JOBS.join(', ')}\\]\\n`));
  assert.match(jobBlock('gate'), /\n    if: \$\{\{ always\(\) \}\}\n/);
  // The pinned copy is compared in every scope, and by the base branch's checker on a pull request.
  assert.doesNotMatch(jobBlock('tools-pin'), /\n    if:/);
  assert.match(jobBlock('tools-pin'), /\n        run: node scripts\/tools-sync\.mjs --verify\n/);
  assert.match(jobBlock('tools-pin'), /node "\$RUNNER_TEMP\/tools-sync\.mjs" --verify --root "\$GITHUB_WORKSPACE"/);
  assert.match(jobBlock('xhost'), /\n        os: \$\{\{ fromJSON\(needs\.scope\.outputs\.os\) \}\}\n/);
  assert.match(workflow, /\n    types: \[opened, synchronize, reopened, edited\]\n/);
  // Same-head events must not cancel: the cancelled run's failed check would stay on the head.
  assert.match(workflow, /\n  cancel-in-progress: >-\n    \$\{\{ github\.event_name == 'pull_request'\n        && \(github\.event\.action == 'synchronize' \|\| github\.event\.changes\.base != null\) \}\}\n/);
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  for (const name of ['hardware-trace', 'tools']) {
    assert.match(jobBlock(name), /\n    permissions:\n      contents: read\n/);
  }
  assert.equal((workflow.match(/^    permissions:\n      contents: read$/gm) ?? []).length, 2);
});
