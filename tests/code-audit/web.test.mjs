import '../sandbox-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import createWebPack, { guideCapabilities } from '../../scripts/code-audit/rules/web/index.mjs';
import { defineRulePack, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';
import { cases } from './rules/web/fixtures.mjs';

const pack = defineRulePack(createWebPack);
const ruleFor = (guide) => pack.rules.find((rule) => rule.guide === guide);
const record = (item, source) => ({ path: item.path, source, bytes: Buffer.byteLength(source), language: item.language });

test('web guide pack advertises all five capabilities per guide', () => {
  assert.deepEqual(Object.keys(guideCapabilities).sort(), cases.map((item) => item.guide).sort());
  for (const capability of Object.values(guideCapabilities)) assert.deepEqual(Object.keys(capability).sort(), ['class', 'dependencies', 'inheritance', 'interface', 'standards']);
});

for (const item of cases) {
  test(`${item.guide} rule finds positive evidence and precise line`, () => {
    const rule = ruleFor(item.guide); const files = [record(item, `// first line\n${item.positive}`)];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 1); assert.equal(outcome.findings[0].line, 2); assert.ok(outcome.findings[0].correction);
  });
  test(`${item.guide} rule ignores close negative and comments or literals`, () => {
    const rule = ruleFor(item.guide); const files = [record(item, item.negative)];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 0);
  });
  test(`${item.guide} rule abstains on malformed syntax`, () => {
    const rule = ruleFor(item.guide); const files = [record(item, item.malformed)];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 0); assert.equal(outcome.abstentions.length, 1);
  });
}

test('React rule abstains on a JavaScript-family file outside JSX and TSX paths', () => {
  const rule = ruleFor('react'); const files = [{ path: 'src/effect.js', source: 'useEffect(async () => {});', bytes: 25, language: 'javascript-family' }];
  const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
  validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
  assert.equal(outcome.applicable, false); assert.equal(outcome.findings.length, 0);
});
