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

test('SQL and GDScript comments do not make valid literals look malformed', () => {
  for (const [guide, file] of [
    ['sql', { path: 'db/comment.sql', source: "-- owner's note\nSELECT * FROM accounts;", language: 'sql' }],
    ['godot-scene', { path: 'game/comment.gd', source: "# owner's subscription\nsignal.connect(_on_signal)", language: 'godot-scene' }],
  ]) {
    const rule = ruleFor(guide); const files = [{ ...file, bytes: Buffer.byteLength(file.source) }];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.abstentions.length, 0); assert.equal(outcome.findings.length, 1);
  }
});

test('SQL SELECT star ignores multiline block comments and preserves string delimiters', () => {
  const rule = ruleFor('sql');
  const scenarios = [
    { source: '/* historical query\nSELECT * FROM old_table;\nstill comment */\nSELECT id FROM accounts;', count: 0 },
    { source: "SELECT '/* this is a string */' AS note;\nSELECT * FROM accounts;", count: 1, line: 2 },
    { source: '/* setup */\nSELECT * FROM accounts;', count: 1, line: 2 },
  ];
  for (const [index, scenario] of scenarios.entries()) {
    const files = [{ path: `db/sql-${index}.sql`, source: scenario.source, bytes: Buffer.byteLength(scenario.source), language: 'sql' }];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, scenario.count);
    if (scenario.line) assert.equal(outcome.findings[0].line, scenario.line);
  }
});

test('Godot disconnect must match the connected signal owner and callable', () => {
  const rule = ruleFor('godot-scene');
  for (const source of [
    'EventBus.ready.connect(_on_ready)\nOtherBus.ready.disconnect(_on_ready)',
    'EventBus.ready.connect(_on_ready)\nEventBus.ready.disconnect(_on_other)',
  ]) {
    const files = [{ path: 'game/mismatched.gd', source, bytes: Buffer.byteLength(source), language: 'godot-scene' }];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 1); assert.match(outcome.findings[0].reason, /without a matching disconnect/);
  }
});
