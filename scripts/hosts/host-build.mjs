#!/usr/bin/env node
// Host registry tool (DCT-XHOST). Reads hosts/<id>/host.json.
//   node scripts/hosts/host-build.mjs --list     print one line per host
//   node scripts/hosts/host-build.mjs --check    validate every host against hosts/host.schema.json; exit 1 on any error
//   --root <dir>  repository root (defaults to this checkout), used by the tests
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_ROOT, loadRegistry } from './lib/registry.mjs';

/** Run the tool; returns { code, out } so tests need no process spawn. */
export function run(argv) {
  const rootAt = argv.indexOf('--root');
  const root = rootAt >= 0 ? resolve(argv[rootAt + 1]) : DEFAULT_ROOT;
  const { hosts, errors } = loadRegistry(root);
  if (argv.includes('--list')) {
    return { code: 0, out: hosts.map((h) => `${h.id}\t${h.lane}\t${h.status}\t${h.name}`).join('\n') + '\n' };
  }
  if (argv.includes('--check')) {
    if (errors.length) return { code: 1, out: errors.map((e) => `error: ${e}`).join('\n') + '\n' };
    return { code: 0, out: `ok: ${hosts.length} hosts valid\n` };
  }
  return { code: 2, out: 'usage: host-build.mjs --list | --check [--root <dir>]\n' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { code, out } = run(process.argv.slice(2));
  process.stdout.write(out);
  process.exitCode = code;
}
