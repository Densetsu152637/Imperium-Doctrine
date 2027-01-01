import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const SKIP = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', 'target', 'coverage', '.next']);
const JAVASCRIPT_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const EXTENSION_LANGUAGES = new Map([
  ['.adb', 'ada'], ['.asm', 'assembly'], ['.s', 'assembly'], ['.erl', 'beam'], ['.ex', 'beam'], ['.exs', 'beam'],
  ['.mk', 'build-systems'], ['.cmake', 'build-systems'], ['.c', 'c'], ['.clj', 'clojure'], ['.cbl', 'cobol'], ['.cob', 'cobol'],
  ['.yaml', 'config-formats'], ['.yml', 'config-formats'], ['.json', 'config-formats'], ['.toml', 'config-formats'],
  ['.cpp', 'cpp'], ['.cc', 'cpp'], ['.cxx', 'cpp'], ['.cr', 'crystal'], ['.cs', 'csharp'], ['.css', 'css'], ['.scss', 'css'], ['.sass', 'css'],
  ['.d', 'd'], ['.dart', 'dart'], ['.elm', 'elm'], ['.f', 'fortran'], ['.for', 'fortran'], ['.f90', 'fortran'], ['.f95', 'fortran'],
  ['.fs', 'fsharp'], ['.fsx', 'fsharp'], ['.go', 'go'], ['.gd', 'godot-scene'], ['.tscn', 'godot-scene'], ['.tres', 'godot-scene'],
  ['.groovy', 'groovy'], ['.gradle', 'groovy'], ['.hs', 'haskell'], ['.lhs', 'haskell'],
  ['.cu', 'gpu-compute'], ['.cuh', 'gpu-compute'], ['.java', 'java'], ['.jl', 'julia'], ['.kt', 'kotlin'], ['.kts', 'kotlin'],
  ['.lisp', 'lisp-family'], ['.scm', 'lisp-family'], ['.rkt', 'lisp-family'], ['.lua', 'lua'], ['.mlx', 'matlab-octave'], ['.nim', 'nim'], ['.nix', 'nix'],
  ['.mm', 'objective-c'], ['.ml', 'ocaml'], ['.mli', 'ocaml'], ['.pm', 'perl'], ['.php', 'php'], ['.ps1', 'powershell'], ['.psm1', 'powershell'],
  ['.pro', 'prolog'], ['.py', 'python'], ['.r', 'r'], ['.jsx', 'javascript-family'], ['.tsx', 'javascript-family'], ['.rb', 'ruby'], ['.rs', 'rust'],
  ['.scala', 'scala'], ['.sc', 'scala'], ['.glsl', 'shaders'], ['.vert', 'shaders'], ['.frag', 'shaders'], ['.geom', 'shaders'], ['.wgsl', 'shaders'], ['.hlsl', 'shaders'], ['.metal', 'shaders'],
  ['.sh', 'shell'], ['.bash', 'shell'], ['.zsh', 'shell'], ['.sol', 'solidity'], ['.sql', 'sql'], ['.swift', 'swift'], ['.tf', 'terraform'], ['.tfvars', 'terraform'],
  ['.ts', 'javascript-family'], ['.js', 'javascript-family'], ['.mjs', 'javascript-family'], ['.cjs', 'javascript-family'], ['.mts', 'javascript-family'], ['.cts', 'javascript-family'],
  ['.vb', 'vbnet'], ['.wat', 'webassembly'], ['.zig', 'zig'], ['.blood', 'blood'],
]);
const FILENAME_LANGUAGES = new Map([['makefile', 'build-systems'], ['gnumakefile', 'build-systems'], ['cmakelists.txt', 'build-systems']]);
const AMBIGUOUS_EXTENSIONS = new Set(['.cl', '.h', '.hh', '.hpp', '.hxx', '.m', '.pl']);
const UNSUPPORTED_SOURCE_EXTENSIONS = AMBIGUOUS_EXTENSIONS;

export const SUPPORTED_EXTENSIONS = Object.freeze([...new Set([...JAVASCRIPT_EXTENSIONS, ...EXTENSION_LANGUAGES.keys()])].sort());

function languageForFile(name) {
  const filename = name.toLowerCase();
  return FILENAME_LANGUAGES.get(filename) ?? EXTENSION_LANGUAGES.get(path.extname(filename));
}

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
      const language = languageForFile(entry.name);
      if (!language) {
        if (UNSUPPORTED_SOURCE_EXTENSIONS.has(extension)) unsupportedFileCounts[extension] = (unsupportedFileCounts[extension] ?? 0) + 1;
        continue;
      }
      const relativePath = path.relative(absoluteRoot, fullPath).split(path.sep).join('/');
      if (stat.size > maxFileBytes) { errors.push({ path: relativePath, reason: `File exceeds ${maxFileBytes} byte limit.` }); continue; }
      if (files.length >= maxFiles) { errors.push({ path: relativePath, reason: `File count exceeds ${maxFiles} limit; remaining source was not scanned.` }); stopped = true; return; }
      if (totalBytes + stat.size > maxTotalBytes) { errors.push({ path: relativePath, reason: `Total source exceeds ${maxTotalBytes} byte limit; remaining source was not scanned.` }); stopped = true; return; }
      files.push({ path: relativePath, source: await readFile(fullPath, 'utf8'), bytes: stat.size, language });
      totalBytes += stat.size;
    }
  }
  await visit(absoluteRoot);
  return { root: absoluteRoot, files, errors, totalBytes, unsupportedFileCounts: Object.fromEntries(Object.entries(unsupportedFileCounts).sort(([a], [b]) => a.localeCompare(b))), limits: { maxFiles, maxFileBytes, maxTotalBytes } };
}
