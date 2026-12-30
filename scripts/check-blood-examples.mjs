import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isMain } from './lib/helpers.mjs';

export const GUIDE = 'skills/coding/languages/blood.md';
export const VERSION = '0.0.27';
export const EXPECTED_EXAMPLES = 2;

// The exact human formats are pinned upstream at compiler/ir/version.blood and
// compiler/drive/test_run/receipt.blood in the v0.0.27 source revision.

export function extractExamples(markdown) {
  return [...markdown.matchAll(/^```blood\s*\n([\s\S]*?)^```\s*$/gm)].map((match) => match[1]);
}

export function validateExamples(examples, expectedCount = EXPECTED_EXAMPLES) {
  assert.ok(examples.length > 0, `${GUIDE}: no Blood examples found`);
  assert.equal(examples.length, expectedCount, `${GUIDE}: expected ${expectedCount} Blood examples, found ${examples.length}`);
  examples.forEach((source, index) => {
    assert.ok(source.trim(), `${GUIDE}: example ${index + 1} is empty`);
    assert.match(source, /\btest\s+"[^"\n]+"\s*\{/,
      `${GUIDE}: example ${index + 1} has no discoverable test`);
  });
  return examples;
}

export function validateVersionOutput(output) {
  const versionLine = output.trim();
  const match = /^blood ([^\s()]+) \(.+\)$/.exec(versionLine);
  assert.ok(match, `unrecognized Blood --version output: ${versionLine}`);
  assert.match(match[1], /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    `malformed Blood semantic version: ${match[1]}`);
  assert.equal(match[1], VERSION, `expected Blood ${VERSION}, got ${match[1]}`);
  return match[1];
}

export function parseTestSummary(output) {
  const summaries = output.split(/\r?\n/).filter((line) => /(?:^|\s)listed=/.test(line));
  assert.equal(summaries.length, 1, `expected one Blood test summary, found ${summaries.length}`);
  const match = /^ok listed=(\d+) picked=(\d+) executed=(\d+) passed=(\d+) failed=(\d+) skipped=(\d+) refused=(\d+)(?: cached=(\d+))?$/.exec(summaries[0]);
  assert.ok(match, `malformed Blood test summary: ${summaries[0]}`);
  const [, listed, picked, executed, passed, failed, skipped, refused, cached = '0'] = match;
  return Object.fromEntries(Object.entries({ listed, picked, executed, passed, failed, skipped, refused, cached })
    .map(([key, value]) => [key, Number(value)]));
}

export function assertTestEvidence(summary, expectedTests) {
  assert.ok(Number.isSafeInteger(expectedTests) && expectedTests > 0, 'expected test count must be a positive safe integer');
  assert.equal(summary.listed, 0, 'Blood used list-only output instead of a normal test run');
  assert.equal(summary.picked, expectedTests, 'Blood did not select the expected tests');
  assert.equal(summary.executed, expectedTests, 'Blood did not execute every expected test');
  assert.equal(summary.passed, expectedTests, 'Blood did not report every expected test as passed');
  assert.equal(summary.failed, 0, 'Blood reported failed tests');
  assert.equal(summary.skipped, 0, 'Blood skipped tests');
  assert.equal(summary.refused, 0, 'Blood refused tests');
  assert.equal(summary.cached, 0, 'Blood reused cached results instead of executing tests');
  return summary;
}

export function exampleWorkspaceFiles(index, source) {
  const name = `doctrine_example_${index}`;
  // Matches v0.0.27's https://github.com/anomalyco/blood/tree/635fdfc3b31d20361847ba01d5da6d3fd8193937/tools/binsec layout.
  return new Map([
    ['workspace.blood', `Workspace {\n    toolchain: "${VERSION}"\n    members: ["."]\n}\n`],
    ['package.blood', `Package {\n    name: "${name}"\n    src: "src"\n}\n`],
    ['src/example_tests.blood', source],
  ]);
}

function run(command, args, cwd, label) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60_000, shell: false });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  process.stdout.write(`[${label}] ${output}`);
  if (result.error || result.status !== 0) throw new Error(`${label} failed (${result.status ?? result.error?.message})`);
  return output;
}

export function checkExamples(examples, { compiler = process.env.BLOOD_BIN || 'blood', temp = tmpdir() } = {}) {
  validateExamples(examples);
  validateVersionOutput(run(compiler, ['--version'], process.cwd(), 'Blood version'));
  const root = mkdtempSync(join(temp, 'doctrine-blood-'));
  try {
    for (const [index, source] of examples.entries()) {
      const directory = join(root, `example-${index + 1}`);
      const files = exampleWorkspaceFiles(index + 1, source);
      for (const [relative, content] of files) {
        const path = join(directory, relative);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
      }
      run(compiler, ['check'], directory, `example ${index + 1} check`);
      const tested = run(compiler, ['test', '--show-output'], directory, `example ${index + 1} test`);
      const expectedTests = [...source.matchAll(/\btest\s+"[^"\n]+"\s*\{/g)].length;
      const summary = assertTestEvidence(parseTestSummary(tested), expectedTests);
      process.stdout.write(`example ${index + 1}: executed=${summary.executed} passed=${summary.passed} failed=${summary.failed}\n`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  const examples = validateExamples(extractExamples(readFileSync(GUIDE, 'utf8')));
  checkExamples(examples);
}
