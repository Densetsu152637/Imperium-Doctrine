import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const GUIDE = 'skills/coding/languages/blood.md';
export const VERSION = '0.0.27';

export function extractExamples(markdown) {
  return [...markdown.matchAll(/^```blood\s*\n([\s\S]*?)^```\s*$/gm)].map((match) => match[1]);
}

export function validateExamples(examples) {
  assert.ok(examples.length > 0, `${GUIDE}: no Blood examples found`);
  examples.forEach((source, index) => {
    assert.ok(source.trim(), `${GUIDE}: example ${index + 1} is empty`);
    assert.match(source, /\btest\s+"[^"\n]+"\s*\{/,
      `${GUIDE}: example ${index + 1} has no discoverable test`);
  });
  return examples;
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
  const version = run(compiler, ['--version'], process.cwd(), 'Blood version').trim();
  assert.match(version, new RegExp(`(?:^|\\s)v?${VERSION}(?:\\s|$)`), `expected Blood ${VERSION}, got ${version}`);
  const root = mkdtempSync(join(temp, 'doctrine-blood-'));
  try {
    for (const [index, source] of examples.entries()) {
      const directory = join(root, `example-${index + 1}`);
      mkdirSync(directory);
      writeFileSync(join(directory, 'package.blood'), 'Package {\n    name: "doctrine_example"\n}\n');
      writeFileSync(join(directory, 'example_tests.blood'), source);
      run(compiler, ['check'], directory, `example ${index + 1} check`);
      const tested = run(compiler, ['test', '--show-output'], directory, `example ${index + 1} test`);
      const passed = [...tested.matchAll(/\b(\d+)\s+passed\b/gi)].reduce((sum, match) => sum + Number(match[1]), 0);
      assert.ok(passed > 0, `example ${index + 1}: compiler reported no passing tests`);
      process.stdout.write(`example ${index + 1}: ${passed} passing test(s)\n`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const examples = validateExamples(extractExamples(readFileSync(GUIDE, 'utf8')));
  checkExamples(examples);
}
