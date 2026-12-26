import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { check, collectAnchors, parseFrontmatter } from '../../../scripts/check-docs.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const writingPath = 'skills/coding/writing.md';
const readRepo = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const writing = readRepo(writingPath);

const setupFixture = (t) => {
  const path = mkdtempSync(join(tmpdir(), 'doctrine-content-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};

const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout?.trim() ?? '', stderr: result.stderr?.trim() ?? '' };
};

const mustGit = (cwd, args) => {
  const result = git(cwd, args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const specFixture = (t) => {
  const path = setupFixture(t);
  mustGit(path, ['init', '--quiet', '--template=']);
  mkdirSync(join(path, 'src'));
  writeFileSync(join(path, 'src', 'handler.txt'), 'status: ready\n');
  writeFileSync(join(path, 'src', 'retired.txt'), 'status: retired\n');
  mustGit(path, ['add', '--', 'src']);
  mustGit(path, [
    '-c', 'user.name=Docs fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '--quiet', '-m', 'Verified revision',
  ]);
  return { path, revision: mustGit(path, ['rev-parse', 'HEAD']) };
};

const documentedCommands = writing.split('\n').filter((line) => /^git (rev-parse|ls-tree|ls-files|diff) /.test(line));

const checkFreshness = (path, revision, inputs) => {
  assert.equal(documentedCommands.length, 4);
  return documentedCommands.map((line) => {
    const args = line.split(' ').slice(1).flatMap((arg) => {
      if (arg === '<inputs>') return inputs;
      return [arg.replace('<verified-revision>', revision)];
    });
    return git(path, args);
  });
};

test('root and leaf enter writing for a standalone documentation audit', () => {
  const entry = readRepo('AGENTS.md');
  assert.match(entry, /\(workflows\/AGENTS\.root\.md\)/);
  assert.match(entry, /\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(readRepo('workflows/AGENTS.root.md'), /Shared owners:.*\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(readRepo('workflows/AGENTS.leaf.md'), /\| Docs, specs, reports.*doctrine:coding.*\(writing; onboarding\)/);
  assert.match(readRepo('skills/coding/SKILL.md'), /\[writing\]\(writing\.md\)/);
  assert.match(writing, /Load when: writing or reviewing .+standalone read-only documentation audits/);
  assert.ok(collectAnchors(writing).has('documentation-audit-and-placement'));
  assert.ok(collectAnchors(writing).has('module-maps-and-tours'));
});

test('the documented Git procedure confirms the tracked inputs at the pinned revision', (t) => {
  const { path, revision } = specFixture(t);
  const inputs = ['src/handler.txt', 'src/retired.txt'];
  const results = checkFreshness(path, revision, inputs);
  assert.deepEqual(results.map((result) => result.status), [0, 0, 0, 0]);
  assert.equal(results[0].stdout, revision);
  assert.deepEqual(results[1].stdout.split(/\r?\n/), inputs);
  assert.deepEqual(results[2].stdout.split(/\r?\n/), inputs);
  assert.equal(results[3].stdout, '');
});

test('the same procedure exposes changed, deleted, new and untracked spec inputs', (t) => {
  const { path, revision } = specFixture(t);
  writeFileSync(join(path, 'src', 'handler.txt'), 'status: complete\n');
  writeFileSync(join(path, 'src', 'added.txt'), 'status: pending\n');
  writeFileSync(join(path, 'src', 'local.txt'), 'status: local\n');
  mustGit(path, ['rm', '--quiet', '--', 'src/retired.txt']);
  mustGit(path, ['add', '--', 'src/added.txt']);
  const inputs = ['src/added.txt', 'src/handler.txt', 'src/local.txt', 'src/retired.txt'];
  const results = checkFreshness(path, revision, inputs);
  assert.deepEqual(results.map((result) => result.status), [0, 0, 1, 0]);
  assert.deepEqual(results[1].stdout.split(/\r?\n/), ['src/handler.txt', 'src/retired.txt']);
  assert.match(results[2].stderr, /src\/local\.txt/);
  assert.deepEqual(results[3].stdout.split(/\r?\n/), [
    'A\tsrc/added.txt', 'M\tsrc/handler.txt', 'D\tsrc/retired.txt',
  ]);
  assert.notEqual(checkFreshness(path, 'missing-revision', inputs)[0].status, 0);
});

test('the documented tour and provenance links resolve with the existing checker', async () => {
  assert.match(writing, /\[setup section\]\(\.\.\/\.\.\/README\.md#setup\)/);
  assert.match(readRepo('scripts/check-docs.mjs'), /^export async function check\(/m);
  const findings = await check({ root, paths: [writingPath] });
  assert.deepEqual(findings, []);
});

test('the same checker reports a missing decision anchor without updating the reviewed document', async (t) => {
  const root = setupFixture(t);
  const doc = join(root, 'README.md');
  writeFileSync(join(root, 'decisions.md'), '# Decisions\n\n## Access rules\n');
  const valid = '# Handbook\n\nRead [the decision](decisions.md#access-rules).\n';
  const stale = valid.replace('#access-rules', '#old-rules');
  writeFileSync(doc, valid);
  assert.deepEqual(await check({ root, paths: ['README.md'] }), []);
  writeFileSync(doc, stale);
  const findings = await check({ root, paths: ['README.md'] });
  assert.deepEqual(findings.map(({ level, file, msg }) => ({ level, file, msg })), [
    { level: 'error', file: 'README.md', msg: 'anchor not found: decisions.md#old-rules' },
  ]);
  assert.equal(readFileSync(doc, 'utf8'), stale);
});


test('the generated reference starts with help from the recorded canonical CLI', () => {
  assert.match(writing, /printed by `node scripts\/check-docs\.mjs --help`/);
  const result = spawnSync(process.execPath, ['scripts/check-docs.mjs', '--help'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const options = new Set(result.stdout.match(/--[\w-]+/g));
  assert.ok(options.has('--paths'), 'the documented scope option is present in current help');
  assert.ok(!options.has('--path'), 'a near-match option would be stale');
});

test('the content fragment uses the Docs section', () => {
  const fragment = parseFrontmatter(readRepo('changelog.d/ecc-content.md'));
  assert.equal(fragment?.section, 'Docs');
});
