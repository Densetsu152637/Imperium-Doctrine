import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const SKIP = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', 'target', 'coverage', '.next']);
const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const UNSUPPORTED_SOURCE_EXTENSIONS = new Set(['.py', '.rs', '.go', '.java', '.cs', '.c', '.h', '.cpp', '.hpp', '.sql', '.sh', '.ps1', '.rb', '.php', '.kt', '.swift', '.dart', '.scala', '.hs', '.fs']);

export async function collectFiles(root, limits = {}) {
  const maxFiles = limits.maxFiles ?? 10000;
  const maxFileBytes = limits.maxFileBytes ?? 1024 * 1024;
  const maxTotalBytes = limits.maxTotalBytes ?? 32 * 1024 * 1024;
  const requestedRoot = path.resolve(root);
  const pathRoot = path.parse(requestedRoot).root;
  let checkedPath = pathRoot;
  for (const segment of path.relative(pathRoot, requestedRoot).split(path.sep).filter(Boolean)) {
    checkedPath = path.join(checkedPath, segment);
    const checkedStat = await lstat(checkedPath);
    if (checkedStat.isSymbolicLink()) throw new Error('Audit root path contains a symbolic link and it was not followed.');
  }
  const rootStat = await lstat(requestedRoot);
  if (!rootStat.isDirectory()) throw new Error('Audit root is not a directory.');
  const absoluteRoot = await realpath(requestedRoot);
  const files = []; const errors = []; const unsupportedFileCounts = {}; let totalBytes = 0; let stopped = false;
  async function visit(directory) {
    if (stopped) return;
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (stopped) return;
      if (SKIP.has(entry.name)) continue;
      const fullPath = path.join(directory, entry.name);
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink()) { errors.push({ path: path.relative(absoluteRoot, fullPath).split(path.sep).join('/'), reason: 'Symbolic link was not followed.' }); continue; }
      if (stat.isDirectory()) { await visit(fullPath); continue; }
      if (!stat.isFile()) continue;
      const extension = path.extname(entry.name).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(extension)) {
        if (UNSUPPORTED_SOURCE_EXTENSIONS.has(extension)) unsupportedFileCounts[extension] = (unsupportedFileCounts[extension] ?? 0) + 1;
        continue;
      }
      const relativePath = path.relative(absoluteRoot, fullPath).split(path.sep).join('/');
      if (stat.size > maxFileBytes) { errors.push({ path: relativePath, reason: `File exceeds ${maxFileBytes} byte limit.` }); continue; }
      if (files.length >= maxFiles) { errors.push({ path: relativePath, reason: `File count exceeds ${maxFiles} limit; remaining source was not scanned.` }); stopped = true; return; }
      if (totalBytes + stat.size > maxTotalBytes) { errors.push({ path: relativePath, reason: `Total source exceeds ${maxTotalBytes} byte limit; remaining source was not scanned.` }); stopped = true; return; }
      files.push({ path: relativePath, source: await readFile(fullPath, 'utf8'), bytes: stat.size, language: 'javascript-family' });
      totalBytes += stat.size;
    }
  }
  await visit(absoluteRoot);
  return { root: absoluteRoot, files, errors, totalBytes, unsupportedFileCounts: Object.fromEntries(Object.entries(unsupportedFileCounts).sort(([a], [b]) => a.localeCompare(b))), limits: { maxFiles, maxFileBytes, maxTotalBytes } };
}
