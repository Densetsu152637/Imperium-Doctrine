// The check's failure paths: a script that throws is a problem that names the labels it reached, the CLI prints a FAIL
// line and a summary and exits 1, a changed prompt fails its golden, and the usage errors exit 2. The failing cases run
// in a temporary copy of the library, so the repository's own orchestrations are never changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import annotations from '../../.github/orchestration-annotations.mjs';
import { checkOrchestration } from '../../scripts/orchestrations/contracts.mjs';
import { copyLibrary, editCopy, root } from './library.mjs';

const BROKEN = 'broken';
const brokenContract = {
  name: BROKEN,
  source: `workflows/${BROKEN}.js`,
  description: 'a script that throws after it asks for an agent the fixture does not hold',
  tiers: [1],
  phases: ['Plan'],
  roles: { explorer: { profile: 'doctrine:explorer', phases: ['Plan'] } },
  args: { type: 'object', properties: {} },
  returns: { type: 'object', properties: {} },
  tierRules: { 1: 'one explorer' },
  maxAgents: { 1: 3 },
  effects: { writes: 'none', pushes: false, merges: false, opensPrs: false },
};
const brokenSource = `export const meta = {
  name: 'broken',
  description: 'a script that throws after it asks for an agent the fixture does not hold',
  phases: [{ title: 'Plan', detail: 'one explorer' }],
}
phase('Plan')
const found = await agent('look', { label: 'gone', phase: 'Plan', agentType: 'doctrine:explorer' })
return { findings: found.findings }
`;

/** A temporary copy of the library with one broken orchestration added. The caller removes it. */
function tempLibrary() {
  const dir = copyLibrary();
  mkdirSync(join(dir, 'orchestrations', BROKEN), { recursive: true });
  writeFileSync(join(dir, 'orchestrations', BROKEN, 'contract.json'), JSON.stringify(brokenContract));
  writeFileSync(join(dir, 'orchestrations', BROKEN, 'fixture.json'), JSON.stringify({ args: {}, agents: {}, workflows: {} }));
  writeFileSync(join(dir, 'workflows', `${BROKEN}.js`), brokenSource);
  return dir;
}

const cli = (library, args) => spawnSync(process.execPath, [join(library, 'scripts', 'workflow-trace.mjs'), ...args], { encoding: 'utf8' });

test('a script that throws is a problem that names the error and the gap, and the check returns instead of throwing', async () => {
  const library = tempLibrary();
  try {
    const { problems } = await checkOrchestration(library, BROKEN);
    assert.ok(problems.some((p) => /tier 1: the script stopped with an error: Cannot read properties of null/.test(p)), problems.join('\n'));
    assert.ok(problems.includes('tier 1: the fixture has no agent gone'), problems.join('\n'));
    assert.ok(problems.some((p) => /labels reached: gone$/.test(p)), problems.join('\n'));
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('the CLI prints a FAIL line, the problems and a summary for a throwing script, then exits 1', () => {
  const library = tempLibrary();
  try {
    const run = cli(library, [BROKEN]);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /^FAIL broken$/m);
    assert.match(run.stdout, /the script stopped with an error/);
    assert.match(run.stdout, /labels reached: gone/);
    assert.match(run.stdout, /0 of 1 orchestration\(s\) pass/);
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('--write does not write a golden for a script that fails its check, and exits 1', () => {
  const library = tempLibrary();
  try {
    const run = cli(library, ['--write', BROKEN]);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /0 of 1 orchestration\(s\) written/);
    assert.equal(existsSync(join(library, 'orchestrations', BROKEN, 'trace.golden.json')), false);
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('the CLI passes an unchanged copy of a real orchestration, then fails the same copy once one prompt changes', () => {
  const name = 'review-changes';
  const library = copyLibrary();
  try {
    const clean = cli(library, [name]);
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /^ok review-changes$/m);
    editCopy(library, `workflows/${name}.js`, 'Critic gate on', 'Independent critic gate on');
    const run = cli(library, [name]);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /^FAIL review-changes$/m);
    assert.match(run.stdout, /tier 1 event 1 differs from the golden trace/);
    assert.match(run.stdout, /0 of 1 orchestration\(s\) pass/);
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('the CLI usage errors exit 2: an unknown option, --write without names, and an unknown name', () => {
  const unknownOption = cli(root, ['--bogus']);
  assert.equal(unknownOption.status, 2);
  assert.match(unknownOption.stderr, /unknown option --bogus/);
  const writeAll = cli(root, ['--write']);
  assert.equal(writeAll.status, 2);
  assert.match(writeAll.stderr, /--write needs the orchestration names/);
  const unknownName = cli(root, ['no-such-orchestration']);
  assert.equal(unknownName.status, 2);
  assert.match(unknownName.stderr, /no orchestration named no-such-orchestration/);
});

async function annotationsFor(events) {
  const output = [];
  for await (const annotation of annotations(events)) output.push(annotation);
  return output;
}

test('failure annotations use only a validated test location and a fixed title', async () => {
  const file = join(root, 'tests', 'orchestrations', 'contracts.mjs');
  const data = { file, line: 224, name: 'land-chain: fixture PrivateFixture123', details: { error: 'PRIVATE ERROR' } };
  const events = [
    { type: 'test:diagnostic', data: { ...data, message: 'PRIVATE LOG' } },
    { type: 'test:pass', data },
    { type: 'test:fail', data: { ...data, todo: true } },
    { type: 'test:fail', data: { ...data, line: 0 } },
    { type: 'test:fail', data: { ...data, line: '224' } },
    { type: 'test:fail', data: { ...data, file: join(root, 'tests', 'private.mjs') } },
    { type: 'test:fail', data: { ...data, file: file + '\n' } },
    { type: 'test:fail', data },
    { type: 'test:fail', data: { ...data, name: 'PrivateFixture123' } },
    { type: 'test:fail', data: { ...data, name: 'land-chain-extra: PrivateFixture123' } },
    { type: 'test:fail', data: { ...data, file: new URL('./contracts.mjs', import.meta.url).href,
      name: 'land-chain: ::warning::%0Atoken=PRIVATE\r\n/private/runner/path' } },
  ];
  assert.deepEqual(await annotationsFor(events), [
    '::error file=tests/orchestrations/contracts.mjs,line=224,title=land-chain::Orchestration test failed.\n',
    '::error file=tests/orchestrations/contracts.mjs,line=224,title=Orchestration test failed::Orchestration test failed.\n',
    '::error file=tests/orchestrations/contracts.mjs,line=224,title=Orchestration test failed::Orchestration test failed.\n',
    '::error file=tests/orchestrations/contracts.mjs,line=224,title=land-chain::Orchestration test failed.\n',
  ]);
});

test('failure annotations cap the number of commands under repeated failures', async () => {
  const file = join(root, 'tests', 'orchestrations', 'contracts.mjs');
  const data = { file, line: 224, name: 'land-chain: ' + 'a'.repeat(200) };
  const output = await annotationsFor(Array.from({ length: 15 }, () => ({ type: 'test:fail', data })));
  assert.equal(output.length, 10);
  assert.ok(output.every((line) => line.includes('title=land-chain::')));
});
