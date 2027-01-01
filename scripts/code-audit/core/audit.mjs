import { collectFiles, SUPPORTED_EXTENSIONS } from './files.mjs';
import { buildGraph, compareGraphs } from './graph.mjs';
import { guideCoverage, runRules } from './registry.mjs';

export async function analyzeRoot(root, options = {}) {
  const scan = await collectFiles(root, options.limits);
  const graph = buildGraph(scan.files);
  const afterCoverage = { scanErrors: scan.errors, unresolved: graph.unresolved, unsupportedFileCounts: scan.unsupportedFileCounts };
  let before = null;
  if (options.before) {
    const oldScan = await collectFiles(options.before, options.limits);
    const oldGraph = buildGraph(oldScan.files);
    before = { graph: oldGraph, files: oldScan.files.length, coverage: { scanErrors: oldScan.errors, unresolved: oldGraph.unresolved, unsupportedFileCounts: oldScan.unsupportedFileCounts } };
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
      supportedExtensions: SUPPORTED_EXTENSIONS,
      languageFamily: 'guide-keyed',
      guides: guideCoverage(),
      staticLocalImportEdgesOnly: true,
      unresolved: graph.unresolved,
      scanErrors: scan.errors,
      unsupportedSyntax: graph.unresolved.filter((entry) => entry.kind === 'syntax'),
      unsupportedFileCounts: scan.unsupportedFileCounts,
    },
    packs: rules.results,
    findings: rules.findings,
    graph: { nodes: graph.nodes, edges: graph.edges, cycles: graph.cycles },
    ...(before ? { comparison: { beforeFiles: before.files, beforeCoverage: before.coverage, afterCoverage, ...compareGraphs(before.graph, graph, before.coverage, afterCoverage) } } : {}),
  };
}
