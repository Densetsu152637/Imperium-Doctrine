import test from 'node:test';
import assert from 'node:assert/strict';
import { checkExamples, extractExamples, validateExamples } from '../../../scripts/check-blood-examples.mjs';

const sample = 'namespace demo\npub fn greet(name: str) -> str { "hello, ${name}" }\ntest "greets" { assert greet("blood") == "hello, blood" }\n';

test('extracts each Blood fence and validates a discoverable test', () => {
  const examples = extractExamples(`text\n\`\`\`blood\n${sample}\`\`\`\n\n\`\`\`blood\n${sample}\`\`\`\n`);
  assert.equal(validateExamples(examples).length, 2);
});

test('rejects an empty example inventory', () => {
  assert.throws(() => validateExamples([]), /no Blood examples/);
});

test('rejects a fenced code sample without a test block', () => {
  assert.throws(() => validateExamples(['pub fn greet() -> str { "hello" }']), /no discoverable test/);
});

test('surfaces compiler process startup failures instead of passing the example', () => {
  assert.throws(() => checkExamples([sample], { compiler: 'missing-blood-compiler-for-test' }), /Blood version failed/);
});
