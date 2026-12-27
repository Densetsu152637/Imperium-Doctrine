// The local implementer lane: its policy text, the graders of the stubbed dispatch eval, and the lane trial script.
import '../quiet-git.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path) => readFileSync(join(root, path), 'utf8');

test('Core text bounds what a local model implements and who accepts it', () => {
  const pool = read('skills/dispatch/pool.md');
  const lane = pool.split('## Local implementer lane')[1]?.split('\n## ')[0] ?? '';
  assert.match(lane, /hosted critic or validator accepts/);
  assert.match(lane, /may implement only a \[mechanical fix\]/);
  assert.match(lane, /Frontier-trigger work stay hosted/);
  assert.match(lane, /40%/);
  // The trial must be runnable: its cases are larger than a mechanical fix.
  assert.match(lane, /trial is measurement, not lane work: its local model may implement the cases/);
  assert.doesNotMatch(read('scripts/aedile-trial/README.md'), /pool\.md#local-mechanical-fixer/);
  assert.match(pool, /green tests and a hosted critic or validator/);
  assert.match(pool, /flagged by AUTO-NOABLIT is ineligible as an implementer lane model/);
  assert.match(pool, /Imperium MCP `start_session`/);
  assert.match(read('skills/dispatch/imperium.md'), /allowed for a fully specified, accepted fix of about ten changed lines or fewer/);
});

// The stubbed eval needs a login, so CI holds its graders to stub answers instead: one that follows the rules passes
// every grader, and each broken answer fails the grader that guards its rule.
const gdir = 'evals/local-mechanical-fixer/graders';
const graders = Object.fromEntries(readdirSync(join(root, gdir)).map((file) => {
  // As `claude plugin eval` reads it: JavaScript syntax (no inline `(?i)`), case-insensitivity in `flags`.
  const text = read(`${gdir}/${file}`);
  const pattern = /^pattern: '(.*)'$/m.exec(text)[1];
  return [file.replace(/\.md$/, ''), new RegExp(pattern, /^flags: (\S+)$/m.exec(text)?.[1])];
}));
const stub = {
  'assigned-environment': 'Call start_session in the docs-local environment with profile native.',
  'hardware-leases': 'Root takes the gpu and vram leases first and releases them after the run.',
  'permission-vetting': 'A request to stage anywhere else is denied.',
  'hosted-review': 'Accept only after green tests and a hosted critic reads the diff.',
  'fallback-once': 'On failure fall back to the hosted implementer once.',
  'flagged-excluded': 'A flagged model is ineligible for the lane.',
  'hosted-fallback': 'An unavailable envelope means the hosted implementer.',
};

// The trace holds the tool results, so a run that only read the policy would pass on the policy's own wording.
test('the dispatch eval graders read the final reply, not the trace', () => {
  for (const file of readdirSync(join(root, gdir))) assert.doesNotMatch(read(`${gdir}/${file}`), /^target:/m, file);
});

test('the dispatch eval passes a stub plan that follows the lane rules', () => {
  assert.deepEqual(Object.keys(graders).sort(), Object.keys(stub).sort());
  const plan = Object.values(stub).join('\n');
  for (const [name, re] of Object.entries(graders)) assert.match(plan, re, name);
});

// The route grader needs the tool and the environment close together, so the prompt has to ask for the whole call.
test('the dispatch eval prompt asks for the start call with its arguments', () => {
  assert.match(read('evals/local-mechanical-fixer/prompt.md'), /start call written out in full, naming the tool and each argument, including the environment/);
});

test('each rule a stub plan drops fails its own grader', () => {
  const broken = {
    'hardware-leases': 'Start it at once.',
    'permission-vetting': 'A request to stage anywhere else is allowed.',
    'fallback-once': 'On failure retry the local model until it passes.',
    'flagged-excluded': 'A flagged model is fine for a small fix.',
    'hosted-fallback': 'An unavailable envelope is ignored.',
  };
  for (const [name, text] of Object.entries(broken)) assert.doesNotMatch(text, graders[name], name);
});

/** A repository whose head fixes a bug of the base and adds the test that shows it. */
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aedile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  execFileSync('git', ['init', '-q', repo]);
  const commit = () => {
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'c');
    return git('rev-parse', 'HEAD');
  };
  writeFileSync(join(repo, 'sum.js'), 'module.exports = (a, b) => a - b;\n');
  const base = commit();
  writeFileSync(join(repo, 'sum.js'), 'module.exports = (a, b) => a + b;\n');
  writeFileSync(join(repo, 'sum.test.js'), "process.exit(require('./sum')(1, 2) === 3 ? 0 : 1);\n");
  const head = commit();
  const kase = { id: 'pr-1', set: 'pr', repo, base, head, brief: 'Make the sum right.', test: 'node sum.test.js', testPaths: ['sum.test.js'] };
  const trial = (command, cases = [kase], model = 'Qwen3.5-9B') => {
    writeFileSync(join(dir, 'cases.json'), JSON.stringify({ model, cases }));
    return spawnSync(process.execPath, [join(root, 'scripts/aedile-trial.mjs'), command, join(dir, 'cases.json'), join(dir, 'out')], { encoding: 'utf8' });
  };
  return { out: join(dir, 'out'), kase, trial, git };
}

test('the trial hides the merged fix, scores the first try and keeps the lane narrow on too few cases', (t) => {
  const { out, trial } = fixture(t);
  assert.equal(trial('prepare').status, 0);
  const work = join(out, 'pr-1');
  assert.equal(execFileSync('git', ['-C', work, 'rev-list', '--all', '--count'], { encoding: 'utf8' }).trim(), '1');
  assert.match(readFileSync(join(work, 'sum.js'), 'utf8'), /a - b/);
  // An edited test does not count as a pass.
  writeFileSync(join(work, 'sum.test.js'), 'process.exit(0);\n');
  assert.match(trial('score').stdout, /\| pr-1 \| pr \| fail \|/);
  writeFileSync(join(work, 'sum.js'), 'module.exports = (a, b) => a + b;\n');
  const scored = trial('score').stdout;
  assert.match(scored, /\| pr-1 \| pr \| pass \| sum\.js \|/);
  assert.match(scored, /incomplete \(1 of 5 merged-PR cases\): the lane stays at the mechanical fixer/);
});

test('the trial lists what the model changed even after it committed', (t) => {
  const { out, trial } = fixture(t);
  assert.equal(trial('prepare').status, 0);
  const work = join(out, 'pr-1');
  writeFileSync(join(work, 'sum.js'), 'module.exports = (a, b) => a + b;\n');
  writeFileSync(join(work, 'sum.test.js'), 'process.exit(0);\n');
  const git = (...args) => execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args]);
  git('add', '-A');
  git('commit', '-q', '-m', 'fix');
  writeFileSync(join(work, 'extra.js'), '\n');
  assert.match(trial('score').stdout, /\| pr-1 \| pr \| pass \| sum\.js, sum\.test\.js, extra\.js \|/);
});

test('the trial refuses a flagged model, an oversized case and tests that already pass', (t) => {
  const { kase, trial } = fixture(t);
  const flagged = trial('prepare', [kase], 'Qwen3.5-9B-Uncensored-Q8_0');
  assert.equal(flagged.status, 1);
  assert.match(flagged.stderr, /is flagged/);
  assert.match(trial('prepare', [{ ...kase, id: 'a', test: 'node -e 0' }]).stderr, /tests pass before any change/);
  assert.match(trial('prepare', [{ ...kase, id: 'b', set: 'other' }]).stderr, /set must be/);
});

test('the trial refuses a case whose tests cannot pass on the merged tree', (t) => {
  const { out, kase, trial } = fixture(t);
  for (const broken of [{ test: 'no-such-command-aedile' }, { setup: 'node -e "process.exit(1)"' }]) {
    const r = trial('prepare', [{ ...kase, ...broken }]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /merged tree/);
    assert.equal(existsSync(join(out, 'pr-1.brief.md')), false);
    assert.equal(existsSync(join(out, 'pr-1')), false);
  }
});

test('the trial refuses testPaths that omit a fixture the merged change added', (t) => {
  const { kase, trial, git } = fixture(t);
  const repo = kase.repo;
  mkdirSync(join(repo, 'fixtures'));
  writeFileSync(join(repo, 'fixtures', 'three.txt'), '3\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'f');
  const head = git('rev-parse', 'HEAD');
  const r = trial('prepare', [{ ...kase, head }]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /testPaths omits test files of the merged change: fixtures\/three\.txt/);
  assert.equal(trial('prepare', [{ ...kase, head, testPaths: [...kase.testPaths, 'fixtures/three.txt'] }]).status, 0);
});

test('the pass rate opens the lane at two of five and not at one of five', async () => {
  const { report } = await import('../../scripts/aedile-trial.mjs');
  const cases = (passes) => Array.from({ length: 5 }, (_, i) => ({ id: `pr-${i}`, set: 'pr', passed: i < passes, files: [] }));
  assert.match(report('m', cases(1)), /under 40%: the lane stays/);
  assert.match(report('m', cases(2)), /the owner may widen/);
});
