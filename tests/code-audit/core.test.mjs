import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { analyzeRoot } from '../../scripts/code-audit/core/audit.mjs';
import { main as cliMain } from '../../scripts/code-audit/core/cli.mjs';
import { collectFiles } from '../../scripts/code-audit/core/files.mjs';
import { buildGraph, compareGraphs } from '../../scripts/code-audit/core/graph.mjs';
import { capabilityMatrix, defineRulePack, runRules, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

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
  const standardFinding = report.findings.find((item) => item.ruleId === 'standards/no-console-debug');
  assert.ok(standardFinding);
  assert.match(standardFinding.reason, /console\.log/);
  assert.equal('source' in standardFinding, false);
}));

test('the shipped pack declares capability applicability and executable rules', () => {
  const standards = capabilityMatrix().find((pack) => pack.id === 'standards');
  assert.ok(standards, 'the standards pack is required; additive packs are allowed');
  for (const capability of ['class', 'interface', 'inheritance', 'standards', 'dependencies']) {
    assert.ok(standards.capabilities[capability].status);
    assert.ok(standards.capabilities[capability].reason.length > 0);
  }
  assert.ok(standards.rules.some((rule) => rule.id === 'no-console-debug'));
  assert.throws(() => defineRulePack(() => ({ id: undefined, version: '1.0.0', title: 'bad', capabilities: {}, rules: [] })), /Invalid rule pack descriptor/);
  assert.throws(() => defineRulePack(() => ({ id: 'bad', version: '1.0.0', title: 'bad', capabilities: Object.fromEntries(['class', 'interface', 'inheritance', 'standards', 'dependencies'].map((key) => [key, { status: 'not-applicable', reason: 'n/a' }])), rules: [{ id: 'bad-rule', title: 'bad', severity: 'advisory', languages: [undefined], analyze() {} }] })), /invalid rule descriptor/);
});

test('standards rule reports source location, ignores close negatives, and abstains on malformed lexical input', async () => {
  const files = [
    { path: 'positive.js', source: "const text = 'console.log(fake)';\n// console.debug(fake)\nconsole.log('real');\n", language: 'javascript-family' },
    { path: 'near-miss.js', source: 'console.log = customLogger;\nconst name = console.info;\n', language: 'javascript-family' },
    { path: 'malformed.js', source: "console.log('open);\n", language: 'javascript-family' },
    { path: 'regex.js', source: 'const pattern = /console.log(fake)/;\n', language: 'javascript-family' },
    { path: 'quoted-property.js', source: "'console'.log('literal');\n\"console\".log('literal');\n", language: 'javascript-family' },
    { path: 'unclosed-call.js', source: 'console.log(\n', language: 'javascript-family' },
    { path: 'other-language.py', source: 'console.log("not JavaScript")\n', language: 'python' },
  ];
  const result = await runRules({ files, graph: buildGraph(files) });
  const standard = result.results.find((item) => item.packId === 'standards' && item.ruleId === 'no-console-debug');
  assert.equal(standard.findings.length, 1);
  const standardFinding = standard.findings[0];
  assert.equal(standardFinding.path, 'positive.js');
  assert.equal(standardFinding.line, 3);
  assert.match(standardFinding.reason, /console\.log/);
  assert.equal(standard.applicable, true);
  assert.equal(standard.abstentions[0].path, 'malformed.js');
  assert.equal(standard.abstentions[0].line, 1);
  assert.match(standard.abstentions[0].reason, /Unterminated string/);
  assert.equal(standard.perFileApplicability.find((item) => item.path === 'regex.js').applicable, true);
  assert.equal(standard.perFileApplicability.find((item) => item.path === 'other-language.py').applicable, false);
  assert.equal(standard.perFileApplicability.find((item) => item.path === 'unclosed-call.js').applicable, false);
});

test('all malformed supported files make the standards rule abstain as not applicable', async () => {
  const files = [{ path: 'broken.js', source: 'console.log(\n', language: 'javascript-family' }];
  const result = await runRules({ files, graph: buildGraph(files) });
  const standard = result.results.find((item) => item.packId === 'standards');
  assert.equal(standard.applicable, false);
  assert.equal(standard.perFileApplicability[0].applicable, false);
  assert.equal(standard.findings.length, 0);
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
  assert.equal(comparison.added.length, 2);
  assert.equal(comparison.removed.length, 0);
  assert.deepEqual(comparison.added.map((edge) => [edge.from, edge.to, edge.kind]), [['a.js', 'b.js', 'dynamic-static'], ['b.js', 'a.js', 'import']]);
  assert.ok(after.unresolved.some((item) => /Dynamic import target/.test(item.reason)));
});

test('graph parser ignores keyword strings and value declarations and abstains on unsupported or malformed imports', () => {
  const graph = buildGraph([
    { path: 'a.js', source: "const keyword = 'import';\nconst target = './b.js';\nexport const value = './b.js';\nexport const from = './b.js';\nexport { value };\nconst object = { import: './b.js' };\nobj.import('./b.js');\nimport('./b.js', { with: { type: 'json' } });\nimport packageName from 'private-package-key';\n" },
    { path: 'broken.js', source: "import './b.js';\nconsole.log(\n" },
    { path: 'b.js', source: 'export const value = true;\n' },
  ]);
  assert.equal(graph.edges.length, 0);
  assert.ok(graph.unresolved.some((item) => item.kind === 'dynamic-import'));
  assert.ok(graph.unresolved.some((item) => item.kind === 'bare-import'));
  assert.ok(graph.unresolved.some((item) => item.kind === 'syntax'));
  assert.ok(graph.unresolved.every((item) => !('specifier' in item)));
  assert.equal(graph.unresolved.some((item) => item.kind === 'static-import' && item.path === 'a.js'), false);
  const quotedPunctuation = buildGraph([
    { path: 'a.js', source: "const s = '{';\nimport './b.js';\n" },
    { path: 'b.js', source: "const s = '}';\nexport const value = true;\n" },
  ]);
  assert.deepEqual(quotedPunctuation.edges.map((edge) => [edge.from, edge.to]), [['a.js', 'b.js']]);
  const quotedBraceInClause = buildGraph([
    { path: 'a.js', source: "const s = '}';\nimport { value } from './b.js';\n" },
    { path: 'b.js', source: 'export const value = true;\n' },
  ]);
  assert.deepEqual(quotedBraceInClause.edges.map((edge) => [edge.from, edge.to]), [['a.js', 'b.js']]);
});

test('large named imports resolve within the parser bound', () => {
  const names = Array.from({ length: 60 }, (_, index) => `item${index}`).join(', ');
  const graph = buildGraph([
    { path: 'a.js', source: `import { ${names} } from './b.js';\n` },
    { path: 'b.js', source: `export { ${names} };\n` },
  ]);
  assert.equal(graph.edges.length, 1);
  assert.deepEqual([graph.edges[0].from, graph.edges[0].to, graph.edges[0].kind], ['a.js', 'b.js', 'import']);
  assert.deepEqual(graph.unresolved, []);
});

test('repo-scale scan is deterministic and explicit about caps and unsupported dynamic imports', async () => withTemp(async (root) => {
  for (let index = 0; index < 1001; index += 1) {
    const next = index + 1;
    const body = index < 1000 ? `import './file-${next}.js';\n` : "import './file-0.js';\n";
    await writeFile(path.join(root, `file-${index}.js`), body);
  }
  await mkdir(path.join(root, 'nested'));
  await writeFile(path.join(root, 'nested', 'dynamic.js'), 'import(runtimeTarget);\n');
  const first = await collectFiles(root);
  const second = await collectFiles(root);
  assert.equal(first.files.length, 1002);
  assert.deepEqual(first.files.map((file) => file.path), second.files.map((file) => file.path));
  const graph = buildGraph(first.files);
  const repeatedGraph = buildGraph(second.files);
  assert.deepEqual(graph, repeatedGraph);
  assert.equal(graph.edges.length, 1001);
  assert.deepEqual([graph.edges[0].from, graph.edges[0].to], ['file-0.js', 'file-1.js']);
  assert.deepEqual([graph.edges.at(-1).from, graph.edges.at(-1).to], ['file-999.js', 'file-1000.js']);
  assert.equal(graph.cycles.length, 1);
  assert.deepEqual(graph.cycles[0], Array.from({ length: 1001 }, (_, index) => `file-${index}.js`).sort());
  assert.ok(graph.unresolved.some((item) => /Dynamic import target/.test(item.reason)));
  const capped = await collectFiles(root, { maxFiles: 1000 });
  assert.equal(capped.files.length, 1000);
  assert.equal(capped.errors.length, 1);
  assert.match(capped.errors[0].reason, /remaining source was not scanned/);
}));

test('incomplete before/after coverage preserves evidence and suppresses definite edge deltas', async () => withTemp(async (root) => {
  const before = path.join(root, 'before'); const after = path.join(root, 'after');
  await mkdir(before); await mkdir(after);
  await writeFile(path.join(before, 'a.js'), "import './b.js';\n");
  await writeFile(path.join(before, 'b.js'), 'import(runtimeTarget);\n');
  await writeFile(path.join(after, 'a.js'), 'export const value = 1;\n');
  await writeFile(path.join(after, 'b.js'), 'import(runtimeTarget);\n');
  await writeFile(path.join(after, 'z.js'), 'export const value = 2;\n');
  const report = await analyzeRoot(after, { before, limits: { maxFiles: 2 } });
  assert.equal(report.comparison.beforeCoverage.scanErrors.length, 0);
  assert.equal(report.comparison.afterCoverage.scanErrors.length, 1);
  assert.equal(report.comparison.beforeCoverage.unresolved.length, 1);
  assert.equal(report.comparison.afterCoverage.unresolved.length, 1);
  assert.equal(report.comparison.complete, false);
  assert.equal(report.comparison.added.length, 0);
  assert.equal(report.comparison.removed.length, 0);
  assert.equal(report.comparison.uncertainRemoved.length, 1);
  assert.equal(report.comparison.cyclesCertain, false);
}));

test('symbolic link audit roots are rejected instead of followed', async (t) => withTemp(async (parent) => {
  const target = path.join(parent, 'target'); const linked = path.join(parent, 'linked');
  await mkdir(target);
  try { await symlink(target, linked, 'junction'); }
  catch (error) { if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`Symbolic links unavailable: ${error.code}`); throw error; }
  await assert.rejects(() => collectFiles(linked), /symbolic link.*not followed/i);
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

test('rule outcomes must point to real files and in-range source lines', () => {
  const files = [{ path: 'a.js', source: 'one\ntwo\n', language: 'javascript-family' }];
  const base = { applicable: true, reason: 'checked', perFileApplicability: [{ path: 'a.js', applicable: true, reason: 'supported' }], findings: [], abstentions: [] };
  assert.throws(() => validateRuleOutcome('p', 'r', { ...base, findings: [{ path: 'missing.js', line: 1, reason: 'x', evidence: 'y' }] }, files, ['javascript-family']), /source bounds/);
  assert.throws(() => validateRuleOutcome('p', 'r', { ...base, findings: [{ path: 'a.js', line: 3, reason: 'x', evidence: 'y' }] }, files, ['javascript-family']), /source bounds/);
  assert.throws(() => validateRuleOutcome('p', 'r', { ...base, perFileApplicability: [] }, files, ['javascript-family']), /omitted per-file applicability/);
  const python = [{ path: 'p.py', source: 'print(1)\n', language: 'python' }];
  const invalidPythonFinding = { ...base, perFileApplicability: [{ path: 'p.py', applicable: false, reason: 'unsupported language' }], applicable: false, findings: [{ path: 'p.py', line: 1, reason: 'x', evidence: 'y' }] };
  assert.throws(() => validateRuleOutcome('p', 'r', invalidPythonFinding, python, ['javascript-family']), /applicable source bounds/);
});

test('--before without an operand returns a visible argument error', async () => {
  let output = '';
  const io = { stdout: { write() {} }, stderr: { write(value) { output += value; } } };
  const status = await cliMain(['--before'], io);
  assert.equal(status, 2);
  assert.match(output, /--before requires a root path/);
});
