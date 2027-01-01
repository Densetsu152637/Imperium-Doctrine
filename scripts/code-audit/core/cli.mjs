import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyzeRoot } from './audit.mjs';
import { capabilityMatrix } from './registry.mjs';

export const VERSION = '1.0.0';

function parseArgs(args) {
  const options = { json: false, root: '.', before: null, limits: {} };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') options.json = true;
    else if (arg === '--version') options.version = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--capabilities') options.capabilities = true;
    else if (arg === '--before') options.before = args[++i];
    else if (arg === '--max-files') options.limits.maxFiles = Number(args[++i]);
    else if (arg === '--max-file-bytes') options.limits.maxFileBytes = Number(args[++i]);
    else if (arg === '--max-total-bytes') options.limits.maxTotalBytes = Number(args[++i]);
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (options.root === '.') options.root = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  if (options.before && !path.isAbsolute(options.before)) options.before = path.resolve(options.before);
  for (const key of ['maxFiles', 'maxFileBytes', 'maxTotalBytes']) if (options.limits[key] !== undefined && (!Number.isSafeInteger(options.limits[key]) || options.limits[key] < 1)) throw new Error(`Invalid positive integer for --${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}.`);
  return options;
}

function renderText(report) {
  const lines = [`Code Audit ${report.toolVersion}`, `${report.summary.filesScanned} files; ${report.summary.verifiedEdges} verified local import edges; ${report.summary.unresolvedEdges} unresolved or unsupported facts; ${report.summary.findings} advisory findings.`];
  for (const item of report.findings) lines.push(`${item.path}:${item.line} [${item.ruleId}] ${item.reason} ${item.correction ?? ''}`.trim());
  if (report.comparison) lines.push(`Graph change: +${report.comparison.added.length} / -${report.comparison.removed.length} verified edges; cycles ${report.comparison.beforeCycles.length} -> ${report.comparison.afterCycles.length}.`);
  for (const error of report.coverage.scanErrors) lines.push(`Coverage gap: ${error.path}: ${error.reason}`);
  for (const item of report.coverage.unresolved) lines.push(`Coverage gap: ${item.path}:${item.line ?? 1}: ${item.reason}`);
  return lines.join('\n');
}

export async function main(args = process.argv.slice(2), io = process) {
  try {
    const options = parseArgs(args);
    if (options.version) { io.stdout.write(`${VERSION}\n`); return 0; }
    if (options.help) { io.stdout.write('Usage: node scripts/code-audit.mjs [root] [--before root] [--json] [--capabilities]\n'); return 0; }
    if (options.capabilities) { io.stdout.write(`${JSON.stringify({ schemaVersion: 1, toolVersion: VERSION, packs: capabilityMatrix() }, null, 2)}\n`); return 0; }
    const report = await analyzeRoot(options.root, options);
    io.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : `${renderText(report)}\n`);
    return report.coverage.scanErrors.length || report.comparison?.beforeErrors.length ? 2 : 0;
  } catch (error) {
    io.stderr.write(`code-audit: ${error.message}\n`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main();
