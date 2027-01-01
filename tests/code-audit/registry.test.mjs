import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { main as cliMain, renderText } from '../../scripts/code-audit/core/cli.mjs';
import { buildGraph } from '../../scripts/code-audit/core/graph.mjs';
import { buildGuideCoverage, GUIDE_INVENTORY } from '../../scripts/code-audit/core/guide-coverage.mjs';
import { guideCoverage, rulePacks, runRules, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

test('every coding language guide has an explicit guide-aware registry disposition', async () => {
  const guideRoot = path.resolve('skills/coding/languages');
  const guideFiles = (await readdir(guideRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
    .map((entry) => entry.name.slice(0, -3))
    .sort();
  assert.deepEqual([...GUIDE_INVENTORY].sort(), guideFiles);

  const coverage = guideCoverage();
  assert.equal(coverage.length, guideFiles.length);
  for (const item of coverage) {
    assert.ok(item.reason.length > 0, `${item.guide} needs a coverage explanation`);
    assert.equal(item.status, 'partial', `${item.guide} must have executable rule coverage`);
    assert.ok(item.rules.length > 0, `${item.guide} must map to a registered rule`);
    for (const source of item.packCapabilities) {
      assert.ok(source.packId.length > 0);
      assert.deepEqual(Object.keys(source.capabilities).sort(), ['class', 'dependencies', 'inheritance', 'interface', 'standards']);
      for (const capability of Object.values(source.capabilities)) {
        assert.ok(['supported', 'partial', 'unsupported', 'not-applicable'].includes(capability.status));
        assert.ok(capability.reason.length > 0);
      }
    }
    for (const rule of item.rules) {
      const registered = rulePacks.find((pack) => pack.id === rule.packId)?.rules.find((candidate) => candidate.id === rule.ruleId);
      assert.equal(registered?.guide, item.guide, `${item.guide} mapping must point to its registered factory rule`);
    }
  }
});

test('reported issue locations cannot escape the scanned root', () => {
  const path = '../outside.js';
  const files = [{ path, source: 'one\n', language: 'javascript-family' }];
  const outcome = {
    applicable: true,
    reason: 'checked',
    perFileApplicability: [{ path, applicable: true, reason: 'supported' }],
    findings: [{ path, line: 1, reason: 'evidence', evidence: 'bounded source fact' }],
    abstentions: [],
  };
  assert.throws(() => validateRuleOutcome('fixture', 'issue-location', outcome, files, ['javascript-family']), /source bounds/);
});

test('missing guide rules and per-guide capability maps fail registry coverage construction', () => {
  const rule = { id: 'one-check', guide: 'blood', reference: 'Safety' };
  assert.throws(() => buildGuideCoverage([{ id: 'fixture', rules: [rule] }]), /per-guide capability records/);
  assert.throws(() => buildGuideCoverage([]), /no registered executable rule/);
});

test('web pack aggregate capability statuses match the declared per-guide maps', () => {
  const pack = rulePacks.find((candidate) => candidate.id === 'guide-web');
  assert.ok(pack);
  for (const key of ['class', 'interface', 'inheritance', 'standards', 'dependencies']) {
    const entries = Object.values(pack.guideCapabilities).map((guide) => guide[key]);
    const statuses = new Set(entries.map((entry) => entry.status));
    const expected = statuses.size === 1 ? entries[0].status : entries.some((entry) => ['supported', 'partial'].includes(entry.status)) ? 'partial' : 'unsupported';
    assert.equal(pack.capabilities[key].status, expected, key);
  }
});

test('all structure signals are reachable through the production rule registry', async () => {
  const source = [
    'function load(state: WidgetState) { return state.name + state.count; }',
    'function save(state: WidgetState) { return state.name + state.count; }',
    'function reset(state: WidgetState) { return state.name + state.count; }',
    'class Reader { open() {} close() {} }',
    'class Writer { open() {} close() {} }',
    'function use(value: Reader | Writer) { value.open(); }',
    'class Root {}',
    'class Branch extends Root {}',
    'class Stem extends Branch {}',
    'class Leaf extends Stem {}',
  ].join('\n');
  const files = [{ path: 'src/structure.ts', source, language: 'javascript-family' }];
  const result = await runRules({ files, graph: buildGraph(files) });
  const structural = result.results.filter((item) => item.packId === 'structure' && item.findings.length);
  assert.deepEqual(structural.map((item) => item.ruleId).sort(), [
    'cohesive-typed-functions', 'shared-consumer-seam', 'verified-inheritance-depth',
  ]);
  for (const item of structural) {
    assert.equal(item.guide, 'typescript-javascript');
    assert.equal(item.findings[0].path, 'src/structure.ts');
    assert.ok(item.findings[0].line > 0);
  }
});

test('text diagnostics escape control characters in paths, findings, coverage and CLI errors', async () => {
  const report = {
    toolVersion: '1.0.0',
    summary: { filesScanned: 1, verifiedEdges: 0, unresolvedEdges: 0, findings: 1 },
    findings: [{ path: 'src/bad\nname.ts', line: 1, ruleId: 'pack/rule', reason: 'bad\tinput', correction: 'fix\rstate\u2028split' }],
    coverage: { scanErrors: [{ path: 'bad\nroot', reason: 'cannot\nread' }], unresolved: [{ path: 'src/unknown.ts', line: 1, reason: 'unknown\rsyntax' }] },
  };
  const text = renderText(report);
  assert.match(text, /src\/bad\\u000aname\.ts:1/);
  assert.match(text, /bad\\u0009input/);
  assert.match(text, /fix\\u000dstate\\u2028split/);
  assert.match(text, /bad\\u000aroot: cannot\\u000aread/);
  assert.doesNotMatch(text, /bad\nname/);

  let errorText = '';
  const io = { stdout: { write() {} }, stderr: { write(value) { errorText += value; } } };
  assert.equal(await cliMain(['--bad\noption'], io), 2);
  assert.equal(errorText, 'code-audit: Unknown option: --bad\\u000aoption\n');
});
