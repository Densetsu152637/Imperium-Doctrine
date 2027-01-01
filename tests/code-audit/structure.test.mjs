import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import createRulePack from '../../scripts/code-audit/structure/index.mjs';
import { defineRulePack, helpers, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

const pack = defineRulePack(createRulePack);
const rules = new Map(pack.rules.map((rule) => [rule.id, rule]));

function file(path, source, language = 'javascript-family') {
  return { path, source, bytes: Buffer.byteLength(source), language };
}

function analyze(ruleId, files) {
  const rule = rules.get(ruleId);
  const outcome = rule.analyze({ files, graph: { edges: [], unresolved: [], cycles: [] }, helpers, options: {} });
  validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
  return outcome;
}

test('structure pack metadata maps the JavaScript guide and declares bounded evidence', () => {
  assert.equal(pack.id, 'structure');
  assert.equal(pack.rules.length, 3);
  for (const rule of pack.rules) {
    assert.equal(rule.guide, 'typescript-javascript');
    assert.ok(rule.reference.length > 0);
    assert.deepEqual(rule.languages, ['javascript-family']);
  }
  for (const capability of ['class', 'interface', 'inheritance', 'standards', 'dependencies']) {
    assert.ok(pack.capabilities[capability].status);
    assert.ok(pack.capabilities[capability].reason.length > 0);
  }
});

test('typed cohesive function groups report a class review signal and ignore utility, comment, string, and other-language near misses', () => {
  const positive = file('cohesive.ts', [
    'function load(state: WidgetState) { return state.name + state.count; }',
    'function save(state: WidgetState) { return state.name + state.count; }',
    'function reset(state: WidgetState) { return state.name + state.count; }',
  ].join('\n'));
  const close = file('utilities.ts', [
    'function first(state: WidgetState) { return state.name + state.count; }',
    'function second(state: WidgetState) { return state.name + state.count; }',
    'function unrelated(state: OtherState) { return state.left + state.right; }',
    'const example = "function fake(state: WidgetState) { return state.name + state.count; }";',
    '// function hidden(state: WidgetState) { return state.name + state.count; }',
  ].join('\n'));
  const malformed = file('unsupported.ts', 'const rendered = `${value}`;\n');
  const other = file('script.py', 'def load(state): return state.name + state.count\n', 'python');
  const result = analyze('cohesive-typed-functions', [positive, close, malformed, other]);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].path, 'cohesive.ts');
  assert.equal(result.findings[0].line, 1);
  assert.equal(result.perFileApplicability[1].applicable, true);
  assert.ok(result.abstentions.some((item) => item.path === 'unsupported.ts'));
  assert.equal(result.perFileApplicability[3].applicable, false);
});

test('shared interfaces require a concrete union consumer and multiple shared class methods', () => {
  const positive = file('consumer.ts', [
    'class Reader { open() {} close() {} }',
    'class Writer { open() {} close() {} }',
    'function use(value: Reader | Writer) { value.open(); }',
  ].join('\n'));
  const close = file('near-miss.ts', [
    'class One { open() {} }',
    'class Two { open() {} close() {} }',
    'function use(value: One | Two) { value.open(); }',
    'class Three { open() {} close() {} }',
    'function unrelated(value: Three) { value.open(); }',
  ].join('\n'));
  const ignored = file('quoted.ts', [
    'const sample = "class Reader { open() {} close() {} } function use(value: Reader | Writer) {}";',
    '// function use(value: Reader | Writer) {}',
  ].join('\n'));
  const malformed = file('broken.ts', 'function use(value: Reader | Writer) {\n');
  const result = analyze('shared-consumer-seam', [positive, close, ignored, malformed]);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].path, 'consumer.ts');
  assert.equal(result.findings[0].line, 3);
  assert.ok(result.abstentions.some((item) => item.path === 'broken.ts'));
});

test('deep inheritance needs a uniquely resolved chain and abstains on unknown or cyclic bases', () => {
  const deep = file('tree.ts', [
    'class Root {}',
    'class Branch extends Root {}',
    'class Stem extends Branch {}',
    'class Leaf extends Stem {}',
  ].join('\n'));
  const close = file('shallow.ts', 'class Base {}\nclass Child extends Base {}\nclass Grandchild extends Child {}\n');
  const unknown = file('unknown.ts', 'class ExternalChild extends MissingBase {}\n');
  const cycle = file('cycle.ts', 'class Alpha extends Beta {}\nclass Beta extends Alpha {}\n');
  const textOnly = file('text.ts', 'const note = "class A extends B {} class B extends C {}";\n// class X extends Y {}\n');
  const malformed = file('malformed.ts', 'class Open extends Base {\n');
  const result = analyze('verified-inheritance-depth', [deep, close, unknown, cycle, textOnly, malformed]);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].path, 'tree.ts');
  assert.equal(result.findings[0].line, 4);
  assert.ok(result.abstentions.some((item) => item.path === 'unknown.ts' && /not verified/.test(item.reason)));
  assert.ok(result.abstentions.some((item) => item.path === 'cycle.ts' && /cycle/.test(item.reason)));
  assert.ok(result.abstentions.some((item) => item.path === 'malformed.ts'));
});
