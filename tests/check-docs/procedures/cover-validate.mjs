import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accessSync, constants, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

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
  if (!locator || /^[a-z][a-z\d+.-]*:/i.test(locator) || isAbsolute(locator)) {
    return 'expected a local relative artifact path';
  }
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

function evidenceIssues(root, { required, observations }) {
  const verdicts = ['pass', 'friction', 'fail', 'blocked', 'unverified'];
  return required.flatMap(({ step, viewport, state }) => {
    const row = observations.find((entry) =>
      entry.step === step && entry.viewport === viewport && entry.state === state);
    const issue = !row || !row.observed?.trim() || !verdicts.includes(row.verdict)
      ? 'missing matching observation and verdict'
      : artifactIssue(root, row.artifact);
    return issue ? [step + ' / ' + viewport + ' / ' + state + ': ' + issue] : [];
  });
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
  assert.deepEqual(issues({ ...mobile, observed: ' ' }), [target + 'missing matching observation and verdict']);
  assert.deepEqual(issues(mobile), []);
});

test('journey bundle rejects paths beyond the bundle and leaves render judgment independent', (t) => {
  const { workspace, root, manifest, desktop, mobile } = journeyFixture(t);
  const outside = join(workspace, mobile.artifact);
  writeFileSync(outside, 'Synthetic state from a different bundle');
  const observations = [desktop, { ...mobile, artifact: '../' + mobile.artifact }];
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations }),
    ['apply-filter / mobile-390 / empty: artifact outside bundle']);

  const failedObservation = { ...mobile, observed: 'Reset filters overlaps the title', verdict: 'fail' };
  writeFileSync(join(root, mobile.artifact), 'Synthetic render observation');
  assert.deepEqual(evidenceIssues(root, { ...manifest, observations: [desktop, failedObservation] }), []);
  assert.equal(failedObservation.verdict, 'fail');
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
});

function compareBranchCoverage(before, after, revisions) {
  if (before.revision !== revisions.base || after.revision !== revisions.head) return 'wrong revisions';
  if (!before.run || !after.run) return 'missing hosted run';
  const { package: baselinePackage, runner, config, include, filters, total } = before;
  if (after.package !== baselinePackage || after.runner !== runner || after.include !== include
      || after.config !== config || after.filters !== filters || after.total !== total) return 'different coverage scope';
  return { before: before.covered + '/' + total, after: after.covered + '/' + total };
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
