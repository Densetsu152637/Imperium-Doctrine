#!/usr/bin/env node
// Repository checks for the embedded Imperium Tools and CAS plugins.
// Plain Node: no dependencies and no network.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain, listFiles } from './check-tools-repo/files.mjs';
import { checkImports } from './check-tools-repo/imports.mjs';
import { checkPlugins, linkProblems, submoduleProblems } from './check-tools-repo/plugins.mjs';
import { checkPrivateData, redact } from './check-tools-repo/private-data.mjs';
import { checkRelease } from './check-tools-repo/release.mjs';
import { checkSkills } from './check-tools-repo/skills.mjs';

const EMBEDDED_PLUGINS = ['plugins/imperium-tools', 'plugins/imperium-cas'];
const inScope = (path, folders) => folders.some((folder) => path === folder || path.startsWith(`${folder}/`));

/** Every problem in a repository, optionally limited to named plugin folders. */
export const checkRepo = (root, { release, pluginFolders } = {}) => {
  const base = realpathSync(resolve(root));
  const { files, links, index } = listFiles(base);
  const selectedFiles = pluginFolders === undefined ? files : files.filter((path) => inScope(path, pluginFolders));
  const selectedLinks = pluginFolders === undefined ? links : links.filter((path) => inScope(path, pluginFolders));
  const selectedIndex = pluginFolders === undefined ? index : index.filter(({ path }) => inScope(path, pluginFolders));
  // Links are refused under plugins/, and only the private-data rule reads what a link holds.
  const plain = selectedFiles.filter((path) => !selectedLinks.includes(path));
  const plugins = checkPlugins(base, plain, pluginFolders);
  const problems = [
    ...plugins.problems,
    ...linkProblems(selectedLinks),
    ...submoduleProblems(selectedIndex),
    ...checkSkills(base, plain),
    ...checkImports(base, plain),
    ...checkPrivateData(base, selectedFiles),
    ...(release === undefined ? [] : checkRelease(base, plugins.manifests, release)),
  ];
  return problems.length
    ? { ok: false, error: problems.map(redact) }
    : { ok: true, value: { files: selectedFiles.length } };
};

/** Checks only the two embedded tool plugins, leaving Doctrine's own plugin and repository files alone. */
export const checkToolsRepo = (root, options = {}) => checkRepo(root, { ...options, pluginFolders: EMBEDDED_PLUGINS });

const parseArgs = (args) => {
  if (args.length === 0) return { ok: true, value: {} };
  if (args.length === 2 && args[0] === '--release') return { ok: true, value: { release: args[1] } };
  return { ok: false, error: 'usage: node scripts/check-tools-repo.mjs [--release <x.y.z>]' };
};

const main = (args) => {
  const options = parseArgs(args);
  if (!options.ok) {
    process.stderr.write(`${options.error}\n`);
    return 2;
  }
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = checkToolsRepo(root, options.value);
  process.stdout.write(result.ok
    ? `check-tools-repo: ${result.value.files} files, no problems\n`
    : `${result.error.join('\n')}\n`);
  return result.ok ? 0 : 1;
};

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
