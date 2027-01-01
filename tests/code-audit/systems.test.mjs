import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import createRulePack, { guideCapabilities, guideExtensions } from '../../scripts/code-audit/rules/systems/index.mjs';
import { defineRulePack, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';
import { cases } from './rules/systems/cases.mjs';

const pack = defineRulePack(createRulePack);

test('systems pack exposes one documented, language-scoped check per guide', () => {
  assert.equal(pack.id, 'guide-systems');
  assert.equal(pack.rules.length, cases.length);
  for (const fixture of cases) {
    const rule = pack.rules.find((candidate) => candidate.guide === fixture.guide);
    assert.ok(rule, `missing ${fixture.guide} rule`);
    assert.deepEqual(rule.languages, [fixture.guide]);
    assert.ok(guideExtensions[fixture.guide].includes(fixture.extension));
    assert.ok(rule.reference.length > 0);
    assert.equal(guideCapabilities[fixture.guide].standards.status, 'partial');
    for (const capability of ['class', 'interface', 'inheritance', 'standards', 'dependencies']) {
      assert.ok(guideCapabilities[fixture.guide][capability].reason.length > 0);
    }
  }
});

for (const fixture of cases) {
  test(`${fixture.guide} rule reports precise evidence and ignores comments or literals`, () => {
    const rule = pack.rules.find((candidate) => candidate.guide === fixture.guide);
    const files = [
      { path: `positive${fixture.extension}`, source: fixture.positive, bytes: Buffer.byteLength(fixture.positive), language: fixture.guide },
      { path: `negative${fixture.extension}`, source: fixture.negative, bytes: Buffer.byteLength(fixture.negative), language: fixture.guide },
      { path: `malformed${fixture.extension}`, source: fixture.malformed, bytes: Buffer.byteLength(fixture.malformed), language: fixture.guide },
      { path: 'other.js', source: fixture.positive, bytes: Buffer.byteLength(fixture.positive), language: 'javascript-family' },
    ];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 1);
    assert.equal(outcome.findings[0].path, `positive${fixture.extension}`);
    assert.equal(outcome.findings[0].line, fixture.guide === 'cpp' ? 2 : fixture.guide === 'c' ? 2 : fixture.guide === 'assembly' ? 3 : 1);
    assert.ok(outcome.findings[0].evidence.length > 0);
    assert.ok(outcome.findings[0].correction.length > 0);
    assert.equal(outcome.perFileApplicability.find((item) => item.path === 'negative' + fixture.extension).applicable, true);
    assert.equal(outcome.perFileApplicability.find((item) => item.path === 'other.js').applicable, false);
    assert.equal(outcome.perFileApplicability.find((item) => item.path === 'malformed' + fixture.extension).applicable, false);
    assert.equal(outcome.abstentions[0].path, `malformed${fixture.extension}`);
  });

  for (const [index, source] of (fixture.regressions ?? []).entries()) {
    test(`${fixture.guide} rule respects nested or routine-scoped syntax regression ${index + 1}`, () => {
      const rule = pack.rules.find((candidate) => candidate.guide === fixture.guide);
      const file = { path: `regression${fixture.extension}`, source, bytes: Buffer.byteLength(source), language: fixture.guide };
      const outcome = rule.analyze({ files: [file], graph: { edges: [] }, helpers: {}, options: {} });
      validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
      assert.equal(outcome.findings.length, fixture.guide === 'assembly' ? 1 : 0);
      if (fixture.guide === 'assembly') assert.equal(outcome.findings[0].line, 8);
    });
  }

  for (const [index, source] of (fixture.malformedRegressions ?? []).entries()) {
    test(`${fixture.guide} rule abstains on unsupported raw string ${index + 1}`, () => {
      const rule = pack.rules.find((candidate) => candidate.guide === fixture.guide);
      const file = { path: `unsupported${fixture.extension}`, source, bytes: Buffer.byteLength(source), language: fixture.guide };
      const outcome = rule.analyze({ files: [file], graph: { edges: [] }, helpers: {}, options: {} });
      validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
      assert.equal(outcome.applicable, false);
      assert.deepEqual(outcome.findings, []);
      assert.equal(outcome.abstentions[0].path, file.path);
    });
  }
}
