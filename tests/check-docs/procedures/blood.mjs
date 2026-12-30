import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertTestEvidence, checkExamples, exampleWorkspaceFiles, extractExamples, parseTestSummary, validateExamples,
  validateVersionOutput,
} from '../../../scripts/check-blood-examples.mjs';

const sample = 'namespace demo\npub fn greet(name: str) -> str { "hello, ${name}" }\ntest "greets" { assert greet("blood") == "hello, blood" }\n';
const secondSample = 'namespace count\ntest "ready" { assert true }\n';

test('extracts each Blood fence and validates a discoverable test', () => {
  const examples = extractExamples(`text\n\`\`\`blood\n${sample}\`\`\`\n\n\`\`\`blood\n${sample}\`\`\`\n`);
  assert.equal(validateExamples(examples).length, 2);
});

test('rejects an empty example inventory', () => {
  assert.throws(() => validateExamples([]), /no Blood examples/);
});

test('gives every example its own one-member workspace with the pinned toolchain', () => {
  const first = exampleWorkspaceFiles(1, sample);
  const second = exampleWorkspaceFiles(2, secondSample);
  assert.deepEqual([...first.keys()], ['workspace.blood', 'package.blood', 'src/example_tests.blood']);
  assert.equal(first.get('workspace.blood'), 'Workspace {\n    toolchain: "0.0.27"\n    members: ["."]\n}\n');
  assert.equal(first.get('workspace.blood'), second.get('workspace.blood'));
  assert.equal(first.get('package.blood'), 'Package {\n    name: "doctrine_example_1"\n    src: "src"\n}\n');
  assert.equal(second.get('package.blood'), 'Package {\n    name: "doctrine_example_2"\n    src: "src"\n}\n');
  assert.equal(first.get('src/example_tests.blood'), sample);
  assert.equal(second.get('src/example_tests.blood'), secondSample);
});

test('rejects a missing or malformed second example fence', () => {
  assert.throws(() => validateExamples([sample]), /expected 2 Blood examples, found 1/);
  const malformed = `\`\`\`blood\n${sample}\`\`\`\n\n\`\`blood\n${sample}\`\`\`\n`;
  assert.equal(extractExamples(malformed).length, 1);
  assert.throws(() => validateExamples(extractExamples(malformed)), /expected 2 Blood examples/);
});

test('rejects a fenced code sample without a test block', () => {
  assert.throws(() => validateExamples([sample, 'pub fn greet() -> str { "hello" }']), /no discoverable test/);
});

test('accepts only the exact pinned compiler version line', () => {
  assert.equal(validateVersionOutput('blood 0.0.27 (store vintage 1234abcd)\n'), '0.0.27');
  for (const version of ['0x0x27', '0.0.270', '0.0.27-rc.1', 'v0.0.27']) {
    assert.throws(() => validateVersionOutput(`blood ${version} (store vintage 1234abcd)\n`));
  }
  assert.throws(() => validateVersionOutput('blood 0.0.27\n'), /unrecognized/);
});

test('accepts normal execution with listed=0 and rejects list-only output', () => {
  const summary = parseTestSummary('ok listed=0 picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0\n');
  assert.deepEqual(summary, { listed: 0, picked: 1, executed: 1, passed: 1, failed: 0, skipped: 0, refused: 0, cached: 0 });
  assertTestEvidence(summary, 1);
  assert.throws(() => assertTestEvidence(summary, 0), /positive safe integer/);
  assert.throws(() => assertTestEvidence(summary, Number.MAX_SAFE_INTEGER + 1), /positive safe integer/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=1 picked=0 executed=0 passed=0 failed=0 skipped=0 refused=0\n'), 1), /list-only/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=0 executed=0 passed=0 failed=0 skipped=0 refused=0\n'), 1), /did not select/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=1 executed=0 passed=0 failed=0 skipped=0 refused=0 cached=1\n'), 1), /did not execute/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=1 executed=1 passed=0 failed=0 skipped=0 refused=0\n'), 1), /did not report every/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=1 executed=1 passed=1 failed=1 skipped=0 refused=0\n'), 1), /reported failed/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=1 executed=1 passed=1 failed=0 skipped=1 refused=0\n'), 1), /skipped tests/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=1 executed=1 passed=1 failed=0 skipped=0 refused=1\n'), 1), /refused tests/);
  assert.throws(() => assertTestEvidence(parseTestSummary('ok listed=0 picked=1 executed=1 passed=1 failed=0 skipped=0 refused=0 cached=1\n'), 1), /cached results/);
  assert.throws(() => parseTestSummary('ok listed=1 passed=1 failed=0\n'), /malformed/);
  assert.throws(() => parseTestSummary('compiler produced no summary\n'), /found 0/);
});

test('surfaces compiler process startup failures instead of passing the example', () => {
  assert.throws(() => checkExamples([sample, secondSample], { compiler: 'missing-blood-compiler-for-test' }), /Blood version failed/);
});
