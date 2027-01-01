import { collectFiles } from './files.mjs';
import { buildGraph, compareGraphs } from './graph.mjs';
import { runRules } from './registry.mjs';

export async function analyzeRoot(root, options = {}) {
  const scan = await collectFiles(root, options.limits);
  const graph = buildGraph(scan.files);
  let before = null;
  if (options.before) {
    const oldScan = await collectFiles(options.before, options.limits);
    before = { graph: buildGraph(oldScan.files), errors: oldScan.errors, files: oldScan.files.length };
  }
  const rules = await runRules({ files: scan.files, graph, options });
  return {
    schemaVersion: 1,
    toolVersion: '1.0.0',
    root: scan.root,
    summary: {
      filesScanned: scan.files.length,
      bytesScanned: scan.totalBytes,
      verifiedEdges: graph.edges.length,
      unresolvedEdges: graph.unresolved.length,
      cycles: graph.cycles.length,
      findings: rules.findings.length,
      ruleCount: rules.results.length,
      applicableRules: rules.results.filter((result) => result.applicable).length,
      abstainingRules: rules.results.filter((result) => !result.applicable).length,
    },
    coverage: {
      supportedExtensions: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'],
      languageFamily: 'javascript-family',
      staticLocalImportEdgesOnly: true,
      unresolved: graph.unresolved,
      scanErrors: scan.errors,
      unsupportedSyntax: graph.unresolved.filter((entry) => entry.kind === 'syntax'),
      unsupportedFileCounts: scan.unsupportedFileCounts,
    },
    packs: rules.results,
    findings: rules.findings,
    graph: { nodes: graph.nodes, edges: graph.edges, cycles: graph.cycles },
    ...(before ? { comparison: { beforeFiles: before.files, beforeErrors: before.errors, ...compareGraphs(before.graph, graph) } } : {}),
  };
}
