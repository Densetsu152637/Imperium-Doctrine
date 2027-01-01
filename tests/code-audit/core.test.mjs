import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { analyzeRoot } from '../../scripts/code-audit/core/audit.mjs';
import { collectFiles } from '../../scripts/code-audit/core/files.mjs';
import { buildGraph, compareGraphs } from '../../scripts/code-audit/core/graph.mjs';
import { capabilityMatrix, rulePacks, runRules } from '../../scripts/code-audit/core/registry.mjs';

const cli = path.resolve('scripts/code-audit.mjs');

async function withTemp(action) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'code-audit-'));
  try { return await action(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

test('CLI version, JSON schema, and repeated output are stable', async () => withTemp(async (root) => {
  await writeFile(path.join(root, 'entry.mjs'), "import './part.mjs';\nconsole.log('diagnostic');\n");
  await writeFile(path.join(root, 'part.mjs'), 'export const ready = true;\n');
  const version = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), '1.0.0');
  const runs = [0, 1, 2].map(() => spawnSync(process.execPath, [cli, root, '--json'], { encoding: 'utf8' }));
  for (const run of runs) assert.equal(run.status, 0, run.stderr);
  assert.equal(runs[0].stdout, runs[1].stdout);
  assert.equal(runs[1].stdout, runs[2].stdout);
  const report = JSON.parse(runs[0].stdout);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.toolVersion, '1.0.0');
  assert.equal(report.summary.filesScanned, 2);
  assert.equal(report.summary.verifiedEdges, 1);
  assert.equal(report.findings[0].ruleId, 'standards/no-console-debug');
  assert.match(report.findings[0].reason, /console\.log/);
  assert.equal('source' in report.findings[0], false);
}));

test('the shipped pack declares capability applicability and executable rules', () => {
  assert.equal(rulePacks.length, 1);
  assert.deepEqual(capabilityMatrix().map((pack) => pack.id), ['standards']);
  for (const pack of capabilityMatrix()) {
    for (const capability of ['class', 'interface', 'inheritance', 'standards', 'dependencies']) {
      assert.ok(pack.capabilities[capability].status);
      assert.ok(pack.capabilities[capability].reason.length > 0);
    }
    assert.ok(pack.rules.length > 0);
  }
});

test('standards rule reports source location, ignores close negatives, and abstains on malformed lexical input', async () => {
  const files = [
    { path: 'positive.js', source: "const text = 'console.log(fake)';\n// console.debug(fake)\nconsole.log('real');\n", language: 'javascript-family' },
    { path: 'near-miss.js', source: 'console.log = customLogger;\nconst name = console.info;\n', language: 'javascript-family' },
    { path: 'malformed.js', source: "console.log('open);\n", language: 'javascript-family' },
  ];
  const result = await runRules({ files, graph: buildGraph(files) });
  const standard = result.results.find((item) => item.ruleId === 'no-console-debug');
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].path, 'positive.js');
  assert.equal(result.findings[0].line, 3);
  assert.match(result.findings[0].reason, /console\.log/);
  assert.equal(standard.applicable, true);
  assert.equal(standard.abstentions[0].path, 'malformed.js');
  assert.equal(standard.abstentions[0].line, 1);
  assert.match(standard.abstentions[0].reason, /Unterminated string/);
});

test('verified imports produce before/after edge and cycle evidence', () => {
  const before = buildGraph([
    { path: 'a.js', source: "import {\n  b\n} from './b.js';\n" },
    { path: 'b.js', source: 'export const b = 1;\n' },
  ]);
  const after = buildGraph([
    { path: 'a.js', source: "import {\n  b\n} from './b.js';\nimport('./b.js');\nimport(target);\n" },
    { path: 'b.js', source: "import './a.js';\n" },
  ]);
  const comparison = compareGraphs(before, after);
  assert.equal(before.edges.length, 1);
  assert.deepEqual(before.cycles, []);
  assert.equal(after.cycles.length, 1);
  assert.equal(comparison.added.length, 1);
  assert.equal(comparison.removed.length, 0);
  assert.ok(after.unresolved.some((item) => /Dynamic import target/.test(item.reason)));
});

test('repo-scale scan is deterministic and explicit about caps and unsupported dynamic imports', async () => withTemp(async (root) => {
  for (let index = 0; index < 1001; index += 1) {
    const next = index + 1;
    const body = index < 1000 ? `import './file-${next}.js';\n` : 'export const end = true;\n';
    await writeFile(path.join(root, `file-${index}.js`), body);
  }
  await mkdir(path.join(root, 'nested'));
  await writeFile(path.join(root, 'nested', 'dynamic.js'), 'import(runtimeTarget);\n');
  const first = await collectFiles(root);
  const second = await collectFiles(root);
  assert.equal(first.files.length, 1002);
  assert.deepEqual(first.files.map((file) => file.path), second.files.map((file) => file.path));
  const graph = buildGraph(first.files);
  assert.equal(graph.edges.length, 1000);
  assert.ok(graph.unresolved.some((item) => /Dynamic import target/.test(item.reason)));
  const capped = await collectFiles(root, { maxFiles: 1000 });
  assert.equal(capped.files.length, 1000);
  assert.equal(capped.errors.length, 1);
  assert.match(capped.errors[0].reason, /remaining source was not scanned/);
}));

test('before comparison is visible and file scanning reports unsupported gaps', async () => withTemp(async (root) => {
  const before = path.join(root, 'before'); const after = path.join(root, 'after');
  await mkdir(before); await mkdir(after);
  await writeFile(path.join(before, 'a.js'), 'export const value = 1;\n');
  await writeFile(path.join(after, 'a.js'), "import './missing.js';\nexport const value = 1;\n");
  await writeFile(path.join(after, 'ignored.py'), 'print(1)\n');
  const report = await analyzeRoot(after, { before });
  assert.equal(report.comparison.beforeFiles, 1);
  assert.equal(report.comparison.added.length, 0);
  assert.ok(report.coverage.unresolved.some((item) => /target was not found/.test(item.reason)));
  assert.equal(report.coverage.unsupportedFileCounts['.py'], 1);
  assert.deepEqual(report.coverage.supportedExtensions, ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
}));
