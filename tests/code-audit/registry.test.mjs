import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { GUIDE_INVENTORY } from '../../scripts/code-audit/core/guide-coverage.mjs';
import { guideCoverage, rulePacks, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

test('every coding language guide has an explicit guide-aware registry disposition', async () => {
  const guideRoot = path.resolve('skills/coding/languages');
  const guideFiles = (await readdir(guideRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
    .map((entry) => entry.name.slice(0, -3))
    .sort();
  assert.deepEqual([...GUIDE_INVENTORY].sort(), guideFiles);

  const coverage = guideCoverage();
  assert.equal(coverage.length, guideFiles.length);
  for (const item of coverage) {
    assert.ok(item.reason.length > 0, `${item.guide} needs a coverage explanation`);
    assert.ok(['partial', 'unsupported'].includes(item.status), `${item.guide} needs an honest support status`);
    if (item.status === 'unsupported') assert.equal(item.rules.length, 0);
    else assert.ok(item.rules.length > 0);
    for (const source of item.packCapabilities) {
      assert.ok(source.packId.length > 0);
      for (const capability of Object.values(source.capabilities)) {
        assert.ok(['supported', 'partial', 'unsupported', 'not-applicable'].includes(capability.status));
        assert.ok(capability.reason.length > 0);
      }
    }
    for (const rule of item.rules) {
      const registered = rulePacks.find((pack) => pack.id === rule.packId)?.rules.find((candidate) => candidate.id === rule.ruleId);
      assert.equal(registered?.guide, item.guide, `${item.guide} mapping must point to its registered factory rule`);
    }
  }
});

test('reported issue locations cannot escape the scanned root', () => {
  const path = '../outside.js';
  const files = [{ path, source: 'one\n', language: 'javascript-family' }];
  const outcome = {
    applicable: true,
    reason: 'checked',
    perFileApplicability: [{ path, applicable: true, reason: 'supported' }],
    findings: [{ path, line: 1, reason: 'evidence', evidence: 'bounded source fact' }],
    abstentions: [],
  };
  assert.throws(() => validateRuleOutcome('fixture', 'issue-location', outcome, files, ['javascript-family']), /source bounds/);
});
