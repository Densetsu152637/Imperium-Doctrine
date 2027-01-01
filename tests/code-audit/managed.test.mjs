import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineRulePack, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';
import createManagedPack, { guideCapabilities } from '../../scripts/code-audit/rules/managed/index.mjs';

const pack = defineRulePack(createManagedPack);

const cases = [
  { guide: 'csharp', path: 'Sample.cs', source: '// task.Wait();\nvar text = "task.Result";\nvar result = task.Result;\n', line: 3 },
  { guide: 'java', path: 'Sample.java', source: '/* new ObjectInputStream(input); */\nString note = "new ObjectInputStream(input)";\nvar input = new ObjectInputStream(stream);\n', line: 3 },
  { guide: 'kotlin', path: 'Sample.kt', source: '// item!!\nval note = "item!!"\nval value = item!!\n', line: 3 },
  { guide: 'scala', path: 'Sample.scala', source: '// null\nval note = "null"\nval value: String = null\n', line: 3 },
  { guide: 'groovy', path: 'build.gradle', source: '// tasks.create("fake")\ndef note = "tasks.create(fake)"\ndef slashy = /tasks.create("fake")/\ndef dollar = $/tasks.create("fake")/$\ntasks.create("compile")\n', line: 5 },
  { guide: 'dart', path: 'sample.dart', source: '// item!.field\nfinal note = "item!.field";\nprint(item!.field);\n', line: 3 },
  { guide: 'swift', path: 'Sample.swift', source: '// try! load()\nlet note = "try! load()"\nlet regex = /try!/\nlet value = try! load()\n', line: 4 },
  { guide: 'objective-c', path: 'Sample.m', source: '// @property (strong) NSString *ignored;\nNSString *note = @"@property (strong) NSString *ignored;";\n@property (nonatomic, strong) NSString *name;\n@property (nonatomic, copy) NSString *label;\n', line: 3 },
  { guide: 'vbnet', path: 'Sample.vb', source: "' Option Strict Off\nDim note = \"Option Strict Off\"\nOption Strict Off\n", line: 3 },
];

function analyze(rule, file) {
  const outcome = rule.analyze({ files: [file], graph: { edges: [] }, helpers: {}, options: {} });
  validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
  return outcome;
}

test('managed guide checks expose all five capability entries and exact guide references', () => {
  assert.deepEqual(Object.keys(guideCapabilities).sort(), cases.map(({ guide }) => guide).sort());
  assert.equal(pack.rules.length, cases.length);
  for (const rule of pack.rules) {
    assert.ok(rule.guide);
    assert.ok(rule.reference.includes(`languages/${rule.guide}.md#`));
    assert.ok(guideCapabilities[rule.guide]);
    assert.deepEqual(Object.keys(guideCapabilities[rule.guide]).sort(), ['class', 'dependencies', 'inheritance', 'interface', 'standards']);
  }
});

test('each managed guide rule reports its positive line and ignores comments and literals', () => {
  for (const item of cases) {
    const rule = pack.rules.find((candidate) => candidate.guide === item.guide);
    const file = { path: item.path, source: item.source, bytes: Buffer.byteLength(item.source), language: item.guide };
    const outcome = analyze(rule, file);
    assert.equal(outcome.applicable, true, item.guide);
    assert.deepEqual(outcome.findings.map(({ line }) => line), [item.line], item.guide);
    assert.ok(outcome.findings[0].reason.length > 0);
    assert.ok(outcome.findings[0].evidence.length > 0);
    assert.ok(outcome.findings[0].correction.length > 0);
  }
});

test('nearby safe forms do not trigger managed guide rules', () => {
  const safeSources = [
    'var result = await task;\n',
    'var input = jsonReader.read(stream);\n',
    'val value = item ?: return\n',
    'val value: Option[String] = None\n',
    'tasks.register("compile")\n',
    'print(item?.field);\n',
    'let value = try load()\n',
    '@property (nonatomic, copy) NSString *name;\n',
    'Option Strict On\n',
  ];
  for (const [index, item] of cases.entries()) {
    const rule = pack.rules.find((candidate) => candidate.guide === item.guide);
    const file = { path: item.path, source: safeSources[index], bytes: Buffer.byteLength(safeSources[index]), language: item.guide };
    assert.deepEqual(analyze(rule, file).findings, [], item.guide);
  }
});

test('each managed guide abstains on malformed literals and unrelated language records', () => {
  for (const item of cases) {
    const rule = pack.rules.find((candidate) => candidate.guide === item.guide);
    const malformed = { path: item.path, source: 'var note = "unfinished\n', bytes: 23, language: item.guide };
    const result = analyze(rule, malformed);
    assert.equal(result.applicable, false, item.guide);
    assert.equal(result.findings.length, 0, item.guide);
    assert.equal(result.abstentions.length, 1, item.guide);
    const unrelated = { path: 'sample.js', source: 'ignored();\n', bytes: 11, language: 'javascript-family' };
    const other = analyze(rule, unrelated);
    assert.equal(other.applicable, false, item.guide);
    assert.deepEqual(other.findings, [], item.guide);
  }
  const rule = pack.rules.find((candidate) => candidate.guide === 'csharp');
  const mixed = [
    { path: 'Valid.cs', source: 'task.Wait();\n', bytes: 13, language: 'csharp' },
    { path: 'Unknown.java', source: 'unknown();\n', bytes: 11, language: 'java' },
  ];
  const partial = rule.analyze({ files: mixed, graph: { edges: [] }, helpers: {}, options: {} });
  validateRuleOutcome(pack.id, rule.id, partial, mixed, rule.languages);
  assert.equal(partial.applicable, true);
  assert.deepEqual(partial.perFileApplicability.map(({ applicable }) => applicable), [true, false]);
});

test('Gradle-only Groovy rule abstains for ordinary Groovy files', () => {
  const rule = pack.rules.find((candidate) => candidate.guide === 'groovy');
  const file = { path: 'src/BuildLogic.groovy', source: 'tasks.create("compile")\n', bytes: 24, language: 'groovy' };
  const outcome = analyze(rule, file);
  assert.equal(outcome.applicable, false);
  assert.deepEqual(outcome.findings, []);
});

test('Groovy slashy literals are masked while division and task creation remain distinguishable', () => {
  const rule = pack.rules.find((candidate) => candidate.guide === 'groovy');
  const file = { path: 'build.gradle', source: 'def ratio = total / divisor\ndef joined = "prefix" + /tasks.create(fake)/\ndef pattern = /tasks.create(fake)/\ndef template = $/tasks.create(fake)/$\ntasks.create("real")\n', bytes: 160, language: 'groovy' };
  const outcome = analyze(rule, file);
  assert.deepEqual(outcome.findings.map(({ line }) => line), [5]);
  for (const source of ['def pattern = /unterminated', 'def template = $/unterminated']) {
    const malformed = { path: 'build.gradle', source, bytes: Buffer.byteLength(source), language: 'groovy' };
    const result = analyze(rule, malformed);
    assert.equal(result.applicable, false);
    assert.equal(result.findings.length, 0);
    assert.equal(result.abstentions.length, 1);
  }
});

test('other managed string syntaxes are masked or explicitly abstained', () => {
  const csharp = pack.rules.find((candidate) => candidate.guide === 'csharp');
  const rawSource = 'var text = """task.Result""";\n';
  const raw = analyze(csharp, { path: 'Raw.cs', source: rawSource, bytes: Buffer.byteLength(rawSource), language: 'csharp' });
  assert.equal(raw.applicable, false);
  assert.equal(raw.findings.length, 0);
  assert.equal(raw.abstentions.length, 1);

  const swift = pack.rules.find((candidate) => candidate.guide === 'swift');
  const extendedSource = 'let regex = #/try!/#\n';
  const extended = analyze(swift, { path: 'Extended.swift', source: extendedSource, bytes: Buffer.byteLength(extendedSource), language: 'swift' });
  assert.equal(extended.applicable, false);
  assert.equal(extended.findings.length, 0);
  assert.equal(extended.abstentions.length, 1);
});
