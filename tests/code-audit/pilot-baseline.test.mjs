import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test } from 'node:test';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cliPath = path.join(repositoryRoot, 'scripts', 'code-audit.mjs');
const MAX_LOG_FINDINGS = 12;
const MAX_LOG_CYCLES = 8;
const MAX_PATHS_PER_CYCLE = 5;
const MAX_REASON_CHARS = 240;

function runAudit() {
  const result = spawnSync(process.execPath, [cliPath, repositoryRoot, '--json'], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
    windowsHide: true,
  });
  assert.equal(result.error, undefined, `code-audit CLI could not start: ${result.error?.message}`);
  assert.equal(result.status, 0, `code-audit CLI failed (${result.status}): ${result.stderr.slice(0, 2000)}`);
  return JSON.parse(result.stdout);
}

function baseline(report) {
  const cycles = report.graph.cycles;
  const findings = report.findings;
  return {
    toolVersion: report.toolVersion,
    summary: {
      filesScanned: report.summary.filesScanned,
      bytesScanned: report.summary.bytesScanned,
      verifiedEdges: report.summary.verifiedEdges,
      unresolvedEdges: report.summary.unresolvedEdges,
      cycles: report.summary.cycles,
      findings: report.summary.findings,
      ruleCount: report.summary.ruleCount,
    },
    coverage: {
      scanErrors: report.coverage.scanErrors.length,
      unsupportedFileCounts: report.coverage.unsupportedFileCounts,
    },
    findings: findings.slice(0, MAX_LOG_FINDINGS).map(({ path: filePath, line, ruleId, reason }) => ({
      path: filePath,
      line,
      ruleId,
      reason: reason.length > MAX_REASON_CHARS ? `${reason.slice(0, MAX_REASON_CHARS)}...` : reason,
    })),
    findingsOmitted: Math.max(0, findings.length - MAX_LOG_FINDINGS),
    cycles: cycles.slice(0, MAX_LOG_CYCLES).map((cycle) => cycle.slice(0, MAX_PATHS_PER_CYCLE)),
    cyclesOmitted: Math.max(0, cycles.length - MAX_LOG_CYCLES),
    cyclePathsOmitted: cycles.slice(0, MAX_LOG_CYCLES).reduce((total, cycle) => total + Math.max(0, cycle.length - MAX_PATHS_PER_CYCLE), 0),
  };
}

test('hosted CLI records a reproducible, bounded Doctrine audit pilot baseline', (t) => {
  const first = runAudit();
  const second = runAudit();

  for (const report of [first, second]) {
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.root, repositoryRoot);
    assert.equal(report.coverage.scanErrors.length, 0, 'pilot baseline requires a complete repository scan');
    assert.ok(report.summary.filesScanned > 0);
    assert.ok(report.summary.ruleCount > 0);
    assert.equal(report.summary.findings, report.findings.length);
    assert.equal(report.summary.cycles, report.graph.cycles.length);
  }

  const result = baseline(first);
  assert.deepEqual(result, baseline(second), 'CLI baseline projection must be stable across identical runs');
  t.diagnostic(`Code Audit pilot baseline (Doctrine repository): ${JSON.stringify(result)}`);
});
