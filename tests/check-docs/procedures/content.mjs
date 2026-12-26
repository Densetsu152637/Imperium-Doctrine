import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const documentedCommands = writing.split('\n').filter((line) => /^git (rev-parse|--literal-pathspecs|hash-object|ls-tree|ls-files|diff) /.test(line));

const checkFreshness = (path, revision, inputs) => {
  assert.equal(documentedCommands.length, 5);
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
  assert.deepEqual(results.map((result) => result.status), [0, 0, 0, 0, 0]);
  assert.equal(results[0].stdout, revision);
  assert.deepEqual(results[1].stdout.split(/\r?\n/), inputs);
  assert.deepEqual(results[2].stdout.split(/\r?\n/), inputs);
  assert.equal(results[4].stdout, '');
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
  assert.deepEqual(results.map((result) => result.status === 0), [true, true, false, false, true]);
  assert.deepEqual(results[1].stdout.split(/\r?\n/), ['src/handler.txt', 'src/retired.txt']);
  assert.match(results[2].stderr, /src\/local\.txt/);
  assert.deepEqual(results[4].stdout.split(/\r?\n/), [
    'A\tsrc/added.txt', 'M\tsrc/handler.txt', 'D\tsrc/retired.txt',
  ]);
  assert.notEqual(checkFreshness(path, 'missing-revision', inputs)[0].status, 0);
});

test('a sparse checkout leaves a declared input tracked but unavailable', (t) => {
  const { path, revision } = specFixture(t);
  const input = 'src/retired.txt';
  mustGit(path, ['sparse-checkout', 'set', '--no-cone', '/src/handler.txt']);
  assert.equal(mustGit(path, ['ls-files', '-t', '--', input]), 'S src/retired.txt');
  assert.equal(existsSync(join(path, input)), false);

  const [resolved, previous, tracked, readable, diff] = checkFreshness(path, revision, [input]);
  assert.equal(resolved.stdout, revision);
  assert.equal(previous.stdout, input);
  assert.equal(tracked.stdout, input);
  assert.notEqual(readable.status, 0);
  assert.match(readable.stderr, /src\/retired\.txt/);
  assert.equal(diff.status, 0);
  assert.equal(diff.stdout, '');
  assert.match(writing, /If the read fails, check each file individually to locate every unavailable input\. Report those paths and leave freshness unverified\./);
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

test('a read-only reference audit reports drift against the canonical CLI and keeps the candidate', (t) => {
  assert.match(writing, /When a standalone audit finds stale output, report the precise difference and the owning section\. Regenerate only when the task authorizes updates\./);
  const fixture = setupFixture(t);
  const reference = join(fixture, 'reference.md');
  const guideSection = '## Scope options';
  const result = spawnSync(process.execPath, ['scripts/check-docs.mjs', '--help'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const canonicalOptions = new Set(result.stdout.match(/--[\w-]+/g));
  const unsupportedOptions = () => {
    const text = readFileSync(reference, 'utf8');
    const candidates = text.match(/--[\w-]+/g) ?? [];
    assert.ok(text.includes(guideSection));
    return candidates.filter((option) => !canonicalOptions.has(option));
  };

  const currentReference = guideSection + '\n\nUse --paths to scope the docs check.\n';
  writeFileSync(reference, currentReference);
  assert.deepEqual(unsupportedOptions(), []);
  assert.equal(readFileSync(reference, 'utf8'), currentReference);

  const staleReference = currentReference.replace('--paths', '--path');
  writeFileSync(reference, staleReference);
  assert.deepEqual(unsupportedOptions(), ['--path']);
  assert.equal(readFileSync(reference, 'utf8'), staleReference, 'report the drift at reference.md#scope-options');
  assert.equal(existsSync(join(fixture, 'generated-reference.md')), false);
});

test('a read-only role audit reports a required missing path and honors an intentional omission', async (t) => {
  assert.match(writing, /Report a required missing path or dead anchor as a mechanical finding/);
  assert.match(writing, /Honor intentional omissions\./);
  assert.match(writing, /When asked for an audit, leave edits and new artifacts to a separately authorized implementation scope\./);
  const root = setupFixture(t);
  const decisionPath = join(root, 'decisions.md');
  const roleMapPath = join(root, 'README.md');
  const roleMap = [
    '# Documentation roles',
    '',
    '- Decision index: required at [decisions.md](decisions.md).',
    '- Release history: intentionally omitted. The sample has no published releases.',
    '',
  ].join('\n');
  writeFileSync(roleMapPath, roleMap);

  // The existing checker observes the file link. The role status is part of the reviewed map.
  const findings = await check({ root, paths: ['README.md'] });
  assert.deepEqual(findings.map(({ level, file, line, msg }) => ({ level, file, line, msg })), [
    { level: 'error', file: 'README.md', line: 3, msg: 'link target not found: decisions.md' },
  ]);
  assert.equal(readFileSync(roleMapPath, 'utf8'), roleMap);
  assert.equal(existsSync(decisionPath), false);
  assert.equal(existsSync(join(root, 'releases.md')), false);

  const decisions = '# Decisions\n';
  writeFileSync(decisionPath, decisions);
  assert.deepEqual(await check({ root, paths: ['README.md'] }), []);
  assert.equal(readFileSync(decisionPath, 'utf8'), decisions);
});

test('the content fragment uses the Docs section', () => {
  const fragment = parseFrontmatter(readRepo('changelog.d/ecc-content.md'));
  assert.equal(fragment?.section, 'Docs');
});
