import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import {
  accessSync, constants, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';

const codingGuide = 'skills/coding/SKILL.md';
const walkthrough = 'skills/user-journeys/walkthrough.md';

function exampleFrom(path, heading) {
  const url = new URL('../../../' + path, import.meta.url);
  const markdown = readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
  const section = markdown.split('\n' + heading + '\n')[1]?.split(/\n#{1,4} /)[0];
  const json = section?.match(/\x60\x60\x60json\n([\s\S]+?)\n\x60\x60\x60/)?.[1];
  assert.ok(json, 'missing worked fixture in ' + path + ' under ' + heading);
  return JSON.parse(json);
}

function isInside(root, path) {
  const child = relative(root, path);
  return child !== '' && child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child);
}

function artifactIssue(root, locator) {
  if (typeof locator !== 'string' || !locator.trim() || locator !== locator.trim()
      || /^[a-z][a-z\d+.-]*:/i.test(locator) || isAbsolute(locator) || win32.isAbsolute(locator)) {
    return 'expected a local relative artifact path';
  }
  if (locator.split(/[\\/]/).includes('..')) return 'artifact path contains a parent component';
  const candidate = resolve(root, locator);
  if (!isInside(root, candidate)) return 'artifact outside bundle';
  try {
    const path = realpathSync(candidate);
    if (!isInside(root, path)) return 'artifact outside bundle';
    const artifact = statSync(path);
    if (!artifact.isFile() || artifact.size === 0) return 'expected a nonempty regular file';
    accessSync(path, constants.R_OK);
    return null;
  } catch (error) {
    return 'artifact unavailable (' + error.code + ')';
  }
}

function sameVariant(left, right) {
  return left.step === right.step && left.viewport === right.viewport && left.state === right.state;
}

function observationLabel({ step, viewport, state }) {
  return [step, viewport, state].join(' / ');
}

function observationIssues(root, row) {
  const verdicts = ['pass', 'friction', 'fail', 'blocked', 'unverified'];
  const textFields = [row.step, row.viewport, row.state, row.observed];
  const complete = textFields.every((value) => typeof value === 'string' && value.trim() !== '')
    && verdicts.includes(row.verdict);
  const issues = [complete ? null : 'incomplete observation fields or verdict', artifactIssue(root, row.artifact)];
  return issues.filter(Boolean).map((issue) => observationLabel(row) + ': ' + issue);
}

function evidenceIssues(root, { required, observations }) {
  const missing = required.filter((variant) => !observations.some((row) => sameVariant(row, variant)));
  return [
    ...missing.map((variant) => observationLabel(variant) + ': missing matching observation and verdict'),
    ...observations.flatMap((row) => observationIssues(root, row)),
  ];
}

function journeyFixture(t) {
  const manifest = exampleFrom(walkthrough, '### Validate a local evidence bundle');
  const workspace = mkdtempSync(join(tmpdir(), 'cover-validate-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const root = join(realpathSync(workspace), 'bundle');
  mkdirSync(root);
  const [desktop, mobile] = manifest.observations;
  writeFileSync(join(root, desktop.artifact), 'Synthetic desktop state');
  return { workspace, root, manifest, desktop, mobile };
}

test('journey bundle rejects missing, remote, empty and mismatched mobile evidence', (t) => {
  const { root, manifest, desktop, mobile } = journeyFixture(t);
  const issues = (row) => evidenceIssues(root, { ...manifest, observations: [desktop, row] });
  const target = 'apply-filter / mobile-390 / empty: ';

  assert.deepEqual(issues(mobile), [target + 'artifact unavailable (ENOENT)']);
  assert.deepEqual(issues({ ...mobile, artifact: 'https://example.test/mobile.txt' }),
    [target + 'expected a local relative artifact path']);
  const mobileArtifact = join(root, mobile.artifact);
  writeFileSync(mobileArtifact, '');
  assert.deepEqual(issues(mobile), [target + 'expected a nonempty regular file']);
  writeFileSync(mobileArtifact, 'Synthetic mobile state');
  assert.deepEqual(issues({ ...mobile, state: 'populated' }), [target + 'missing matching observation and verdict']);
  assert.deepEqual(issues({ ...mobile, observed: ' ' }), [target + 'incomplete observation fields or verdict']);
  assert.deepEqual(issues(mobile), []);
  mkdirSync(join(root, 'captures'));
  const nestedArtifact = 'captures/' + mobile.artifact;
  writeFileSync(join(root, nestedArtifact), 'Synthetic nested mobile capture');
  assert.deepEqual(issues({ ...mobile, artifact: nestedArtifact }), []);
});

test('journey bundle rejects paths beyond the bundle and leaves render judgment independent', (t) => {
  const { workspace, root, manifest, desktop, mobile } = journeyFixture(t);
  const outside = join(workspace, mobile.artifact);
  writeFileSync(outside, 'Synthetic state from a different bundle');
  const observations = [desktop, { ...mobile, artifact: '../' + mobile.artifact }];
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations }),
    ['apply-filter / mobile-390 / empty: artifact path contains a parent component']);

  const failedObservation = { ...mobile, observed: 'Reset filters overlaps the title', verdict: 'fail' };
  writeFileSync(join(root, mobile.artifact), 'Synthetic render observation');
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations: [desktop, failedObservation] }), []);
  assert.equal(failedObservation.verdict, 'fail');
});

test('journey bundle checks all observations after required variants have valid captures', (t) => {
  const { workspace, root, manifest, desktop, mobile } = journeyFixture(t);
  writeFileSync(join(root, mobile.artifact), 'Synthetic mobile state');
  writeFileSync(join(workspace, 'outside.txt'), 'Synthetic observation from another bundle');
  const extraMobile = { ...mobile, artifact: '../outside.txt' };
  const extraDesktop = { ...desktop, state: 'populated', artifact: 'missing.txt' };
  const observations = [desktop, mobile, extraMobile, extraDesktop];
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations }), [
    'apply-filter / mobile-390 / empty: artifact path contains a parent component',
    'apply-filter / desktop-1440 / populated: artifact unavailable (ENOENT)',
  ]);
});

test('journey bundle rejects a linked capture outside its root', (t) => {
  const { workspace, root, manifest, desktop, mobile } = journeyFixture(t);
  const adjacent = join(workspace, 'adjacent');
  mkdirSync(adjacent);
  writeFileSync(join(adjacent, mobile.artifact), 'Synthetic state from a different bundle');
  try {
    symlinkSync(adjacent, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    t.skip('Windows does not allow this process to create the link');
    return;
  }
  const observations = [desktop, { ...mobile, artifact: 'linked/' + mobile.artifact }];
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations }),
    ['apply-filter / mobile-390 / empty: artifact outside bundle']);
  writeFileSync(join(root, mobile.artifact), 'Synthetic state inside the bundle');
  writeFileSync(join(workspace, mobile.artifact), 'Synthetic state outside the bundle');
  const observationsWithParent = [desktop, { ...mobile, artifact: 'linked/../' + mobile.artifact }];
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations: observationsWithParent }),
    ['apply-filter / mobile-390 / empty: artifact path contains a parent component']);
});

const coverageScopeFields = ['package', 'runner', 'config', 'include', 'filters', 'metric', 'scopeDigest'];

function hasCoverageIdentity(report) {
  const namedScope = coverageScopeFields.every((field) => typeof report[field] === 'string' && report[field].trim());
  const validCounts = Number.isSafeInteger(report.total) && report.total > 0
    && Number.isSafeInteger(report.covered) && report.covered >= 0 && report.covered <= report.total;
  return namedScope && validCounts && Array.isArray(report.exclude)
    && report.exclude.every((pattern) => typeof pattern === 'string' && pattern.trim())
    && /^sha256:[a-f\d]{64}$/.test(report.scopeDigest);
}

function compareBranchCoverage(before, after, revisions) {
  if (before.revision !== revisions.base || after.revision !== revisions.head) return 'wrong revisions';
  if (!before.run || !after.run) return 'missing hosted run';
  if (!hasCoverageIdentity(before) || !hasCoverageIdentity(after)) return 'missing coverage scope';
  const sameScope = coverageScopeFields.every((field) => before[field] === after[field]);
  if (!sameScope || before.metric !== 'branches' || after.total !== before.total
      || !isDeepStrictEqual(before.exclude, after.exclude)) return 'different coverage scope';
  return { before: before.covered + '/' + before.total, after: after.covered + '/' + after.total };
}

function applyCoupon(coupon, now, onExpired) {
  if (coupon.expiresAt <= now) {
    onExpired();
    return 'expired';
  }
  return 'applied';
}

test('coverage repair detects an expired coupon accepted by an assertion-free execution', () => {
  const { coupon, now, expected } = exampleFrom(codingGuide, '#### Repair a coverage gap');
  const brokenCheckout = (candidate, clock, onExpired) => {
    const result = applyCoupon(candidate, clock, onExpired);
    return result === 'expired' ? 'applied' : result;
  };
  let branchHits = 0;
  const recordExpiredBranch = () => { branchHits += 1; };
  assert.doesNotThrow(() => brokenCheckout(coupon, now, recordExpiredBranch));
  assert.equal(branchHits, 1, 'execution alone reached the reported branch');

  const assertExpiredCoupon = (checkout) => {
    assert.equal(checkout(coupon, now, recordExpiredBranch), expected, 'checkout rejects an expired coupon');
  };
  assert.throws(() => assertExpiredCoupon(brokenCheckout), /checkout rejects an expired coupon/);
  assertExpiredCoupon(applyCoupon);
  assert.equal(applyCoupon({ ...coupon, expiresAt: now + 1 }, now, recordExpiredBranch), 'applied');
});

test('coverage repair compares matching hosted report fixtures and rejects misleading denominators', () => {
  const { before, after } = exampleFrom(codingGuide, '#### Repair a coverage gap');
  const revisions = { base: 'approved-base', head: 'test-head' };
  assert.equal(before.expiredBranchHits, 0);
  assert.ok(after.expiredBranchHits > 0);
  assert.deepEqual(compareBranchCoverage(before, after, revisions), { before: '11/12', after: '12/12' });

  const easierRun = { ...after, covered: 10, total: 10 };
  assert.equal(compareBranchCoverage(before, easierRun, revisions), 'different coverage scope');
  assert.equal(compareBranchCoverage(before, { ...after, include: 'checkout/coupons.js' }, revisions),
    'different coverage scope');
  assert.equal(compareBranchCoverage(before, { ...after, revision: 'previous-head' }, revisions), 'wrong revisions');
  assert.equal(compareBranchCoverage(before, { ...after, run: '' }, revisions), 'missing hosted run');
});

test('coverage repair rejects metric, exclusion and branch inventory drift at the same denominator', () => {
  const { before, after } = exampleFrom(codingGuide, '#### Repair a coverage gap');
  const revisions = { base: 'approved-base', head: 'test-head' };
  const drifts = [
    { metric: 'lines' },
    { exclude: ['checkout/gift-cards.js'] },
    { scopeDigest: 'sha256:' + 'a'.repeat(64) },
  ];
  for (const drift of drifts) {
    assert.equal(compareBranchCoverage(before, { ...after, ...drift }, revisions), 'different coverage scope');
  }
  const withoutExclusions = { ...after, exclude: undefined };
  assert.equal(compareBranchCoverage(before, withoutExclusions, revisions), 'missing coverage scope');
  assert.equal(compareBranchCoverage(before, { ...after, scopeDigest: '' }, revisions), 'missing coverage scope');
  assert.equal(compareBranchCoverage(before, { ...after, config: '' }, revisions), 'missing coverage scope');
});

function normalizeBase(csv) {
  return csv.split(/\r?\n/).filter((line) => line !== '')
    .map((line) => line.slice(1, -1).replaceAll('""', '"'));
}

function normalizeRow(line) {
  return line.slice(1, -1).replaceAll('""', '"');
}

function normalizeHead(csv) {
  return csv.split(/\r?\n/).filter((line) => line !== '').map(normalizeRow);
}

test('CSV refactor replays the base observations and rejects head-inferred expectations', () => {
  const { input, observed } = exampleFrom(codingGuide, '### Characterize behavior before a refactor');
  const assertContract = (normalize) => assert.deepEqual(normalize(input), observed, 'preserve the observed CSV rows');
  assertContract(normalizeBase);
  assertContract(normalizeHead);

  const brokenHead = (csv) => normalizeHead(csv).filter((row) => row !== '');
  const inferredFromHead = brokenHead(input);
  assert.deepEqual(brokenHead(input), inferredFromHead);
  assert.notDeepEqual(inferredFromHead, normalizeBase(input));
  assert.throws(() => assertContract(brokenHead), /preserve the observed CSV rows/);
});
