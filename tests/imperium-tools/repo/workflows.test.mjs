import '../../sandbox-home.mjs';
// Doctrine uses docs.yml for repository CI and ci.yml as a reusable hardware-trace workflow.
// The older Tools repository's standalone release workflow is equivalent to docs.yml's guarded dispatch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { JOBS } from '../../../.github/ci-scope.mjs';

const folder = new URL('../../../.github/workflows/', import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), 'utf8').replace(/\r\n/g, '\n');
const ci = read('ci.yml');
const docs = read('docs.yml');
const jobsOf = (workflow) => workflow.slice(workflow.indexOf('\njobs:\n'));
const jobBlock = (name) => jobsOf(docs).split(/\n(?=  [\w-]+:\n)/).find((block) => block.startsWith(`  ${name}:\n`)) ?? '';
const withoutComments = (workflow) => workflow.replace(/(^|\s)#.*$/gm, '$1');
/** The script of every `run:` step, on one line or in a block. */
const runScripts = (workflow) =>
  [...workflow.matchAll(/^( *)(?:- )?run:[ \t]*(\|\n(?:(?:\1 .*)?\n)+|.*\n)/gm)].map((match) => match[2]);

test('the supported repository and reusable workflows are present', () => {
  assert.ok(existsSync(new URL('docs.yml', folder)));
  assert.ok(existsSync(new URL('ci.yml', folder)));
  assert.doesNotMatch(docs, /release-check\.yml/);
  assert.match(ci, /workflow_call:/);
});

test('actions use supported first-party versions and the pinned uv action', () => {
  for (const workflow of [ci, docs]) {
    const uses = [...workflow.matchAll(/\buses:\s*(\S+)/g)].map((match) => match[1]);
    assert.ok(uses.length > 0);
    for (const action of uses) {
      assert.match(action, /^(?:actions\/[\w-]+@v\d+|astral-sh\/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951|\.\/\.github\/workflows\/[\w.-]+\.yml)$/);
    }
  }
  assert.match(ci, /astral-sh\/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951/);
});

test('workflow permissions are read-only and no secret is used', () => {
  for (const workflow of [ci, docs]) {
    assert.match(workflow, /\npermissions:\n  contents: read\n/);
    assert.doesNotMatch(workflow, /secrets\b|GITHUB_TOKEN|:\s*write\b/);
  }
});

test('workflow expressions stay out of shell scripts', () => {
  for (const workflow of [ci, docs]) {
    const scripts = runScripts(workflow);
    assert.equal(scripts.length, workflow.match(/\brun:/g).length);
    for (const script of scripts) assert.ok(!script.includes('${{'), script);
  }
});

test('checkouts do not retain credentials and executable jobs have time limits', () => {
  for (const workflow of [ci, docs]) {
    assert.equal(workflow.match(/actions\/checkout@/g).length, workflow.match(/persist-credentials: false/g).length);
  }
  assert.match(ci, /timeout-minutes: 10/);
  for (const name of JOBS) assert.ok(jobBlock(name), `${name} job is missing`);
  for (const name of ['scope', 'docs', 'tools-pin', 'xhost', 'ratio', 'gate']) {
    assert.match(jobBlock(name), /timeout-minutes: \d+/);
  }
});

test('repository CI is train-scoped and pull request retargeting reruns', () => {
  assert.match(docs, /branches: \['train\/\*\*'\]/);
  assert.match(docs, /branches-ignore: \['release\/\*\*'\]/);
  assert.match(docs, /types: \[opened, synchronize, reopened, edited\]/);
  assert.match(docs, /event\.changes\.base != null/);
  assert.match(docs, /workflow_dispatch:/);
});

test('the workflow gate requires every listed job and always runs', () => {
  const names = [...jobsOf(docs).matchAll(/^  ([\w-]+):$/gm)].map((match) => match[1]);
  assert.deepEqual(names, [...JOBS, 'gate']);
  assert.ok(jobBlock('gate').includes(`\n    needs: [${JOBS.join(', ')}]\n`));
  assert.match(jobBlock('gate'), /\n    if: \$\{\{ always\(\) \}\}\n/);
});

test('hosted jobs run the embedded Tools repository checks and pinned mirror check', () => {
  const lines = (block) => runScripts(`${block}\n`).flatMap((script) => script.split('\n').map((line) => line.trim())).filter((line) => line && line !== '|');
  const tools = lines(jobBlock('tools-pin'));
  assert.ok(tools.includes('node scripts/check-tools-repo.mjs'));
  assert.ok(tools.includes('node --test "tests/imperium-tools/**/*.test.mjs"'));
  assert.ok(tools.includes('node scripts/tools-sync.mjs --verify'));
  assert.match(jobBlock('xhost'), /fromJSON\(needs\.scope\.outputs\.os\)/);
});

test('the hardware-trace workflow uses pinned tooling and publishes nothing', () => {
  assert.match(ci, /uv run --no-project --python 3\.12/);
  assert.match(ci, /enable-cache: false/);
  const commands = withoutComments(ci);
  assert.doesNotMatch(commands, /\bgh\s|\bgit\s+(?:push|commit|tag)\b|api\.github\.com/);
});
