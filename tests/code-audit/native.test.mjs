import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import createRulePack, { guideCapabilities } from '../../scripts/code-audit/rules/native/index.mjs';
import { defineRulePack, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

const pack = defineRulePack(createRulePack);
const fixtures = [
  ['blood', 'blood', 'crypto.hash(value)', '// crypto.hash(value)\n"tls.connect()"'],
  ['go', 'go', 'result, _ := read()\n', 'result, err := read()\nif err != nil { return err }'],
  ['crystal', 'crystal', 'value.not_nil!\n', '# value.not_nil!\n"value.as(String)"'],
  ['julia', 'julia', '@inbounds values[i]\n', '# @inbounds values[i]\n"@inbounds"'],
  ['r', 'r', 'for (i in 1:length(items)) {}\n', '# 1:length(items)\n"1:length(items)"'],
  ['matlab-octave', 'matlab-octave', 'value = eval(expression);\n', '% eval(expression)\ntext = "eval(x)";'],
  ['fortran', 'fortran', 'real*8 :: value\n', '! real*8 :: value\ncharacter(*) :: note = "real*8"\n'],
  ['cobol', 'cobol', '           GO TO NEXT-STEP.\n', '           GO TO EXIT-PARAGRAPH.\n      *> GO TO SKIPPED.\n'],
];

function outcome(rule, file) {
  const files = [file];
  const result = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
  validateRuleOutcome(pack.id, rule.id, result, files, rule.languages);
  return result;
}

test('native guide rules declare five capability statuses and guide references', () => {
  assert.equal(pack.rules.length, fixtures.length);
  for (const [guide] of fixtures) {
    const rule = pack.rules.find((item) => item.guide === guide);
    assert.ok(rule, `${guide} rule is present`);
    assert.equal(rule.reference.length > 0, true);
    assert.deepEqual(guideCapabilities[guide], pack.capabilities);
    for (const capability of ['class', 'interface', 'inheritance', 'standards', 'dependencies']) assert.ok(guideCapabilities[guide][capability].reason);
  }
});

for (const [guide, language, positive, closeNegative] of fixtures) {
  test(`${guide} rule finds its guide pattern and ignores comments and literals`, () => {
    const rule = pack.rules.find((item) => item.guide === guide);
    const bad = outcome(rule, { path: `${guide}.src`, source: positive, language });
    assert.equal(bad.findings.length, 1);
    assert.equal(bad.findings[0].path, `${guide}.src`);
    assert.equal(bad.findings[0].line, 1);
    assert.ok(bad.findings[0].correction);
    const good = outcome(rule, { path: `${guide}-clean.src`, source: closeNegative, language });
    assert.equal(good.findings.length, 0);
    assert.equal(good.applicable, true);
    assert.equal(outcome(rule, { path: 'other.src', source: positive, language: 'unknown' }).applicable, false);
    const uncertain = outcome(rule, { path: `${guide}-broken.src`, source: '"unterminated\n', language });
    assert.equal(uncertain.applicable, false);
    assert.equal(uncertain.abstentions[0].path, `${guide}-broken.src`);
  });
}

test('native rules abstain on incomplete lexical input and preserve exact finding lines', () => {
  const rule = pack.rules.find((item) => item.guide === 'go');
  const malformed = outcome(rule, { path: 'broken.go', source: '"unterminated\n_, err := read()\n', language: 'go' });
  assert.equal(malformed.applicable, false);
  assert.equal(malformed.findings.length, 0);
  assert.equal(malformed.abstentions[0].path, 'broken.go');
  const precise = outcome(rule, { path: 'lines.go', source: '// _, err := comment()\nvalue := "_, err := literal()"\n_, err := read()\n', language: 'go' });
  assert.equal(precise.findings.length, 1);
  assert.equal(precise.findings[0].line, 3);
});

test('Julia docstrings mask decoys while preserving later finding lines', () => {
  const rule = pack.rules.find((item) => item.guide === 'julia');
  const valid = outcome(rule, { path: 'docstring.jl', source: '"""Documentation mentions @inbounds as text.\nIt continues on another line."""\n@inbounds values[i]\n', language: 'julia' });
  assert.equal(valid.applicable, true);
  assert.equal(valid.findings.length, 1);
  assert.equal(valid.findings[0].line, 3);
  const malformed = outcome(rule, { path: 'open-docstring.jl', source: '"""Unterminated documentation @inbounds\ncontinued text\n', language: 'julia' });
  assert.equal(malformed.applicable, false);
  assert.equal(malformed.findings.length, 0);
  assert.equal(malformed.abstentions[0].path, 'open-docstring.jl');
});

test('Go raw strings mask multiline decoys and preserve later finding lines', () => {
  const rule = pack.rules.find((item) => item.guide === 'go');
  const result = outcome(rule, { path: 'raw-string.go', source: 'text := `_, err := documentation()\ncontinued text`\n_, err := read()\n', language: 'go' });
  assert.equal(result.applicable, true);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].line, 3);
});

test('Go raw strings do not escape closing backticks and still abstain when unterminated', () => {
  const rule = pack.rules.find((item) => item.guide === 'go');
  const closed = outcome(rule, { path: 'raw-backslash.go', source: 'text := `trailing\\`\n_, err := read()\n', language: 'go' });
  assert.equal(closed.applicable, true);
  assert.equal(closed.findings.length, 1);
  assert.equal(closed.findings[0].line, 2);
  const open = outcome(rule, { path: 'raw-open.go', source: 'text := `_, err := documentation()\nstill in raw text\n', language: 'go' });
  assert.equal(open.applicable, false);
  assert.equal(open.findings.length, 0);
  assert.equal(open.abstentions[0].path, 'raw-open.go');
});
