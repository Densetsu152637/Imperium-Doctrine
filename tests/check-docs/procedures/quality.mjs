import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { check } from '../../../scripts/check-docs.mjs';
import { collectAnchors, section } from '../../../scripts/check-docs/markdown.mjs';

const guidePath = 'guides/validation.md';
const reviewPath = 'skills/review-gates/SKILL.md';

function readRepo(path) {
  return readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
}

function body(path, heading) {
  const match = section(readRepo(path), heading);
  assert.ok(match, path + ' needs a section for ' + heading);
  return match.lines.join('\n');
}

test('a leaf reporting a guide validation result reaches the shared evidence and freshness instructions', () => {
  const index = body('workflows/AGENTS.leaf.md', 'Leaf index');
  assert.match(index, /^\| Running checks or reporting results \|[^\n]+guides\/validation\.md#shared-validation-rules/m);
  const shared = body(guidePath, 'Shared validation rules');
  assert.match(shared, /\]\(#evidence-for-acceptance\)/);
  assert.ok(collectAnchors(shared).has('evidence-for-acceptance'));
  const observations = body(guidePath, 'Claimed work-item observations');
  assert.match(observations, /task ID.*artifact path and digest.*revision.*validator identity and version.*current scope/i);
  assert.match(observations, /ownership changes while the bytes stay the same.*fresh authorized observation/);
});

test('root closing a material change reaches the critic brief and checks each open acceptance criterion', () => {
  const index = body('workflows/AGENTS.root.md', 'Owner index');
  assert.match(index, /^\| Before closing non-trivial implementation work[^\n]+doctrine:review-gates/m);
  const brief = body(reviewPath, 'Critic brief');
  assert.equal(collectAnchors(readRepo(guidePath)).has('evidence-for-acceptance'), true);
  assert.match(brief, /guides\/validation\.md#evidence-for-acceptance/);
  const acceptance = body(guidePath, 'Evidence for acceptance');
  assert.match(acceptance, /unrelated checks.*open risks.*missing observation/);
  assert.match(acceptance, /validator.*artifact path and digest.*current scope/);
  assert.match(acceptance, /Root records acceptance/);
});

test('the hosted-only ready-PR path uses immutable job evidence and reserves final review', () => {
  const hosted = body(guidePath, 'Hosted PR checks');
  assert.match(hosted, /complete required check set.*name.*status.*exact commit SHA.*evidence locator/);
  assert.match(hosted, /ready-PR fix held solely by named checks.*preliminary clearance.*authorized publisher.*passing exact-head results.*final review/);
  assert.match(hosted, /Failed results go to triage.*Missing, pending or stale results keep final acceptance open/);
  assert.doesNotMatch(hosted, /validator (?:identity|version)|task ID/);
  assert.match(hosted, /\]\(\.\.\/workflows\/review-changes\.js\)/);
  const workItem = body(guidePath, 'Claimed work-item observations');
  assert.match(workItem, /When current authority permits a validator for a claimed work item/);
  assert.match(workItem, /Reject a missing or substituted path even if a scoped checker returns success/);
  assert.match(workItem, /Reject a changed receipt whose fields or outcome disagree with that source/);
});


test('a changed outbound diff or provider exceeds the prior sanitized review approval', () => {
  const brief = body(reviewPath, 'Critic brief');
  assert.match(brief, /exact outbound material.*destination.*scope.*guides\/validation\.md#outside-provider-review/);
  const scope = body(guidePath, 'Outside-provider review');
  assert.match(scope, /sanitized diff.*sibling file.*different destination.*hold/);
  assert.match(scope, /sufficient prior authorization.*assigned independent critic/);
});

test('working-tree edits and incomplete supplied merge request exports leave evidence open', () => {
  const source = body(guidePath, 'Review input');
  assert.match(source, /staged and unstaged.*stale/);
  assert.match(source, /project.*base.*head.*missing pages.*unverified/i);
});

test('coverage comparison requires a common line scope even when two reports show the same rate', () => {
  const coverage = body(guidePath, 'Coverage and affected behavior');
  assert.match(coverage, /LCOV.*LH.*LF.*Cobertura.*lines-covered.*lines-valid/);
  assert.match(coverage, /45 of 50.*90 of 100.*different/);
  assert.match(coverage, /missing.*unreadable.*unrecognized.*unverified/);
  assert.match(coverage, /lockfile.*consumer.*hosted.*open/);
  assert.match(coverage, /rollback.*concurrent.*error/);
});

test('requirement and host maps expose omitted checks and mismatched requirements', () => {
  const maps = body(guidePath, 'Requirement and artifact maps');
  assert.match(maps, /stable criterion ID.*executable check.*evidence locator/);
  assert.match(maps, /add.*modify.*remove.*empty.*ambiguous/i);
  assert.match(maps, /canonical.*packaged.*host.*unsupported/);
});

test('a real documentation checker passes prior bytes, fails a changed link and passes a fresh repair', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'doctrine-quality-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'guides'));
  const artifact = 'guides/install.md';
  await writeFile(join(root, 'README.md'), '# Setup\n\n## Install\n\n## Upgrade\n');

  async function observe(link) {
    const bytes = '# Install\n\nRole: shared. Lane: core. Load when: installing.\n\n[Setup](../README.md#' + link + ')\n';
    await writeFile(join(root, artifact), bytes);
    const artifactDigest = createHash('sha256').update(bytes).digest('hex');
    const findings = await check({ root, paths: [artifact] });
    return { artifactDigest, findings };
  }

  const prior = await observe('install');
  assert.deepEqual(prior.findings, []);
  const changed = await observe('missing');
  assert.notEqual(changed.artifactDigest, prior.artifactDigest);
  assert.equal(changed.findings.length, 1);
  assert.equal(changed.findings[0].file, artifact);
  assert.equal(changed.findings[0].level, 'error');
  assert.match(changed.findings[0].msg, /missing/);
  const repaired = await observe('upgrade');
  assert.notEqual(repaired.artifactDigest, changed.artifactDigest);
  assert.deepEqual(repaired.findings, []);
});
