// Quick checks before a push: the sentence, its copies, no blanket ban, and the local-proof branch command of validate-queue.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadOrchestration } from '../../scripts/orchestrations/contracts.mjs';
import { runWorkflow } from '../../scripts/orchestrations/trace.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const QUICK = "Before each push, or before handing back a commit you may not push, run the repository's quick checks (format, docs, changelog, golden files, single-file lint: the cheap CI job's commands that need no build, seconds; a linter that compiles, such as clippy, is not one) and report them.";
// A ban on running formatters or single-file linters; "compiling linters" may still be banned.
const BAN = /including formatters|\b(?:do not|don't|never)\b[^.]*\brun\b[^.]*\b(?:formatters|actionlint|(?<!compiling )linters)\b/i;

const shipped = () => execFileSync('git', ['ls-files', '-z', '--', 'AGENTS*.md', 'IMPERIUM.md', 'agents', 'commands', 'guides', 'hooks', 'hosts', 'orchestrations', 'skills', 'templates', 'workflows', 'profiles'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter((file) => /\.(?:md|js|mjs|json|ratio)$/.test(file) && !file.endsWith('.golden.json'));

test('no shipped text or script forbids formatters or single-file linters', () => {
  const found = shipped().flatMap((file) => read(file).split('\n').flatMap((line, i) => (BAN.test(line) ? [`${file}:${i + 1}`] : [])));
  assert.deepEqual(found, []);
});

test('every copy of the quick-check sentence is identical to the one in the CI skill', () => {
  for (const file of ['skills/ci-and-hardware/SKILL.md', 'workflows/implement-node.js', 'workflows/fix-round.js', 'orchestrations/implement-node/main.ratio']) {
    assert.ok(read(file).replaceAll("\\'", "'").includes(QUICK), file);
  }
});

async function prompts(name, args, agents = {}) {
  const { source, fixture } = loadOrchestration(root, name);
  const seen = [];
  const run = await runWorkflow({
    source, args: { ...fixture.args, ...args }, tier: 2, fixture,
    dispatch: (prompt, options) => { seen.push({ prompt, label: options.label }); return { ...fixture.agents, ...agents }[options.label] ?? null; },
  });
  return Object.assign(seen, { run });
}

for (const noBuilds of [false, true]) {
  test(`the implement-node writer brief has the quick-check sentence and no blanket ban (noBuilds ${noBuilds})`, async () => {
    const [{ prompt }] = await prompts('implement-node', { noBuilds });
    assert.ok(prompt.includes(QUICK), prompt);
    assert.doesNotMatch(prompt, BAN);
    assert.equal(prompt.includes('needs proof'), !noBuilds);
  });
}

test('a commit-only writer brief never queues on a refused lease', async () => {
  const [{ prompt }] = await prompts('implement-node', { commitOnly: true, noBuilds: false });
  assert.ok(prompt.includes(QUICK), prompt);
  assert.ok(prompt.includes('on refusal return "needs proof"'), prompt);
  assert.ok(prompt.includes('a compile or the narrowest test of your change'), prompt);
  assert.doesNotMatch(prompt, /queue on refusal/);
});

const COMMAND = 'cargo test -p marker';

test('implement-node returns a needs-proof writer result and tells its critic the proof is pending', async () => {
  const { fixture } = loadOrchestration(root, 'implement-node');
  const label = 'implement:EX-NODE/1';
  const seen = await prompts('implement-node', { noBuilds: false }, { [label]: { ...fixture.agents[label], needsProof: [COMMAND] } });
  assert.deepEqual(seen.run.result.needsProof, [COMMAND]);
  assert.deepEqual(seen.run.result.handoff.needsProof, [COMMAND]);
  const critic = seen.find((call) => call.label.startsWith('critic:')).prompt;
  assert.ok(critic.includes(COMMAND) && critic.includes('Merge evidence is pending'), critic);
  assert.doesNotMatch(critic, /missing or rejected receipt is a finding/);
});

test('fix-round returns a needs-proof writer result as unverified', async () => {
  const fix = { worktree: '/w', branch: 'fix/lock-release', commit: '2'.repeat(40), summary: 'needs proof', needsProof: [COMMAND] };
  const seen = await prompts('fix-round', { standalone: true, pr: null, noBuilds: false }, { 'fix:r1': fix, 'critic:r1': { findings: [] } });
  assert.equal(seen.run.result.status, 'unverified');
  assert.deepEqual(seen.run.result.needsProof, [COMMAND]);
  assert.ok(seen.run.result.ciMustCover.includes(COMMAND));
  const critic = seen.find((call) => call.label === 'critic:r1').prompt;
  assert.ok(critic.includes('Merge evidence is pending'), critic);
  assert.doesNotMatch(critic, /missing or rejected receipt is a finding/);
});

test('validate-queue with a local-proof command yields a receipt that verify accepts', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-checks-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const repo = path.join(temp, 'repo');
  const tree = path.join(temp, 'validate-a');
  const receipt = path.join(temp, 'a.receipt.json');
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'train');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('switch', '-q', '-c', 'node/a');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'a');
  const tool = `"${process.execPath}" "${path.join(root, 'scripts/local-proof.mjs')}"`;
  const command = `${tool} run --out "${receipt}" --base train --affected "a: added" --non-rust -- node -e 0`;
  const [{ prompt }] = await prompts('validate-queue', { branches: [{ repo, ref: 'node/a', label: 'a', commands: [command], nonRustCommands: [1] }] });
  assert.ok(prompt.includes(command));
  // What the holder is told to do: a detached worktree of the ref, the command inside it, then the worktree removed.
  git('worktree', 'add', '-q', '--detach', tree, 'node/a');
  const run = spawnSync(command, { cwd: tree, shell: true, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  git('worktree', 'remove', tree);
  const verify = spawnSync(`${tool} verify "${receipt}" --head ${git('rev-parse', 'node/a')}`, { cwd: repo, shell: true, encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stdout + verify.stderr);
  assert.match(read('skills/ci-and-hardware/SKILL.md'), /`local-proof\.mjs run`[^\n]*branch command/);
});
