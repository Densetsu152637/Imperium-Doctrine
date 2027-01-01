import path from 'node:path';
import { tokenize } from './lexer.mjs';

const EXTENSIONS = ['', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'];
const JAVASCRIPT_EXTENSIONS = new Set(EXTENSIONS.slice(1));
const MAX_IMPORT_TOKENS = 256;
const RESERVED_BINDINGS = new Set(['as', 'async', 'await', 'case', 'catch', 'class', 'const', 'default', 'delete', 'do', 'else', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield']);

function isKeyword(tokens, index, value) {
  const previous = tokens[index - 1];
  return tokens[index]?.type === 'identifier' && tokens[index].value === value && !(previous?.type === 'punctuation' && previous.value === '.');
}

function punctuation(tokens, index, value) {
  return tokens[index]?.type === 'punctuation' && tokens[index].value === value;
}

function matchingBrace(tokens, start) {
  let depth = 0;
  for (let index = start; index < Math.min(tokens.length, start + MAX_IMPORT_TOKENS); index += 1) {
    if (tokens[index].type !== 'punctuation') continue;
    if (tokens[index].value === '{') depth += 1;
    else if (tokens[index].value === '}' && --depth === 0) return index;
  }
  return -1;
}

function parseClause(tokens, keywordIndex, keyword) {
  const start = keywordIndex + 1;
  if (keyword === 'export' && isKeyword(tokens, start, 'type') && (punctuation(tokens, start + 1, '{') || punctuation(tokens, start + 1, '*'))) return parseClause(tokens, start, 'export');
  if (tokens[start]?.type === 'string' && keyword === 'import') return { specifier: tokens[start].value, end: start };
  let fromIndex = -1;
  if (keyword === 'export') {
    if (punctuation(tokens, start, '{')) {
      const close = matchingBrace(tokens, start);
      if (close < 0) return { unsupported: true, reason: 'Export list exceeds the bounded parser or is malformed.' };
      if (isKeyword(tokens, close + 1, 'from')) fromIndex = close + 1;
      else return { localExport: true };
    } else if (punctuation(tokens, start, '*') && isKeyword(tokens, start + 1, 'from')) fromIndex = start + 1;
    else if (punctuation(tokens, start, '*') && isKeyword(tokens, start + 1, 'as') && tokens[start + 2]?.type === 'identifier' && isKeyword(tokens, start + 3, 'from')) fromIndex = start + 3;
  } else if (punctuation(tokens, start, '*')) {
    if (isKeyword(tokens, start + 1, 'as') && tokens[start + 2]?.type === 'identifier' && isKeyword(tokens, start + 3, 'from')) fromIndex = start + 3;
  } else if (punctuation(tokens, start, '{')) {
    const close = matchingBrace(tokens, start);
    if (close < 0) return { unsupported: true, reason: 'Import list exceeds the bounded parser or is malformed.' };
    if (isKeyword(tokens, close + 1, 'from')) fromIndex = close + 1;
  } else if (tokens[start]?.type === 'identifier' && !RESERVED_BINDINGS.has(tokens[start].value)) {
    let next = start + 1;
    if (punctuation(tokens, next, ',')) {
      next += 1;
      if (punctuation(tokens, next, '*')) next += 3;
      else if (punctuation(tokens, next, '{')) {
        const close = matchingBrace(tokens, next);
        if (close < 0) return { unsupported: true, reason: 'Import list exceeds the bounded parser or is malformed.' };
        next = close + 1;
      } else return { unsupported: true, reason: 'Import clause is outside the supported grammar.' };
    }
    if (isKeyword(tokens, next, 'from')) fromIndex = next;
  }
  if (fromIndex >= 0 && tokens[fromIndex + 1]?.type === 'string') return { specifier: tokens[fromIndex + 1].value, end: fromIndex + 1 };
  if (fromIndex >= 0) return { unsupported: true, reason: 'Import source is not a string literal.' };
  return null;
}

function staticSpecifiers(tokens) {
  const imports = []; const unknown = [];
  const depths = []; let depth = 0;
  for (const token of tokens) {
    depths.push(depth);
    if (token.type !== 'punctuation') continue;
    if (['(', '[', '{'].includes(token.value)) depth += 1;
    else if ([')', ']', '}'].includes(token.value)) depth = Math.max(0, depth - 1);
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (isKeyword(tokens, index, 'import') && punctuation(tokens, index + 1, '(')) {
      const arg = tokens[index + 2];
      if (arg?.type === 'string' && punctuation(tokens, index + 3, ')')) imports.push({ specifier: arg.value, line: token.line, kind: 'dynamic-static' });
      else unknown.push({ line: token.line, kind: 'dynamic-import', reason: 'Dynamic import target or argument form is outside the supported subset.' });
      continue;
    }
    if (depths[index] === 0 && (isKeyword(tokens, index, 'import') || isKeyword(tokens, index, 'export'))) {
      const keyword = token.value;
      if (keyword === 'import' && punctuation(tokens, index + 1, '.')) continue;
      const parsed = parseClause(tokens, index, keyword);
      if (parsed?.specifier !== undefined) imports.push({ specifier: parsed.specifier, line: token.line, kind: keyword });
      else if (parsed?.unsupported) unknown.push({ line: token.line, kind: 'static-import', reason: parsed.reason });
      else if (parsed?.localExport) continue;
      else {
        const nextIsExportClause = punctuation(tokens, index + 1, '{') || punctuation(tokens, index + 1, '*');
        const nextIsTypedExportClause = tokens[index + 1]?.type === 'identifier' && tokens[index + 1].value === 'type' && (punctuation(tokens, index + 2, '{') || punctuation(tokens, index + 2, '*'));
        if (keyword === 'import' || (keyword === 'export' && (nextIsExportClause || nextIsTypedExportClause))) unknown.push({ line: token.line, kind: 'static-import', reason: 'Static module declaration is outside the supported import grammar.' });
      }
      continue;
    }
    if (isKeyword(tokens, index, 'require') && punctuation(tokens, index + 1, '(')) {
      const arg = tokens[index + 2];
      if (arg?.type === 'string' && punctuation(tokens, index + 3, ')')) imports.push({ specifier: arg.value, line: token.line, kind: 'require' });
      else unknown.push({ line: token.line, kind: 'dynamic-require', reason: 'Dynamic require target is not a string literal.' });
    }
  }
  return { imports, unknown };
}

function resolveLocal(from, specifier, paths) {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  for (const candidate of [base, ...EXTENSIONS.map((extension) => `${base}${extension}`), ...EXTENSIONS.slice(1).map((extension) => `${base}/index${extension}`)]) if (paths.has(candidate)) return candidate;
  return null;
}

export function buildGraph(files) {
  const sourceFiles = files.filter((file) => file.language === 'javascript-family' || (file.language === undefined && JAVASCRIPT_EXTENSIONS.has(path.extname(file.path).toLowerCase())));
  const paths = new Set(sourceFiles.map((file) => file.path)); const edges = []; const unresolved = [];
  for (const file of sourceFiles) {
    const { tokens, errors } = tokenize(file.source);
    if (errors.length) {
      for (const error of errors) unresolved.push({ path: file.path, kind: 'syntax', line: error.line, reason: error.reason });
      continue;
    }
    const found = staticSpecifiers(tokens);
    for (const item of found.imports) {
      if (!item.specifier.startsWith('.')) {
        unresolved.push({ path: file.path, line: item.line, kind: 'bare-import', reason: 'Bare module import is not included in the local dependency graph.' });
        continue;
      }
      const to = resolveLocal(file.path, item.specifier, paths);
      if (to) edges.push({ from: file.path, to, line: item.line, kind: item.kind, verified: true });
      else unresolved.push({ path: file.path, line: item.line, kind: 'resolution', reason: 'Local import target was not found within the scanned root.' });
    }
    for (const item of found.unknown) unresolved.push({ path: file.path, ...item });
  }
  edges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.kind.localeCompare(b.kind) || a.line - b.line);
  unresolved.sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0) || a.kind.localeCompare(b.kind));
  return { nodes: [...paths].sort(), edges, unresolved, cycles: findCycles([...paths], edges) };
}

function findCycles(nodes, edges) {
  const adjacency = new Map(nodes.map((node) => [node, []]));
  const reverse = new Map(nodes.map((node) => [node, []]));
  for (const edge of edges) { adjacency.get(edge.from)?.push(edge.to); reverse.get(edge.to)?.push(edge.from); }
  const visited = new Set(); const finished = [];
  for (const root of nodes) {
    if (visited.has(root)) continue;
    visited.add(root);
    const stack = [{ node: root, next: 0 }];
    while (stack.length) {
      const frame = stack.at(-1);
      const neighbors = adjacency.get(frame.node) ?? [];
      if (frame.next < neighbors.length) {
        const next = neighbors[frame.next++];
        if (!visited.has(next)) { visited.add(next); stack.push({ node: next, next: 0 }); }
      } else { finished.push(frame.node); stack.pop(); }
    }
  }
  const assigned = new Set(); const cycles = [];
  for (let position = finished.length - 1; position >= 0; position -= 1) {
    const root = finished[position];
    if (assigned.has(root)) continue;
    const component = []; const stack = [root]; assigned.add(root);
    while (stack.length) {
      const node = stack.pop(); component.push(node);
      for (const next of reverse.get(node) ?? []) if (!assigned.has(next)) { assigned.add(next); stack.push(next); }
    }
    if (component.length > 1 || (adjacency.get(root) ?? []).includes(root)) cycles.push(component.sort());
  }
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

function edgeKey(edge) { return `${edge.from}\0${edge.to}\0${edge.kind}`; }

export function compareGraphs(before, after, beforeCoverage = {}, afterCoverage = {}) {
  const previous = new Map(before.edges.map((edge) => [edgeKey(edge), edge]));
  const current = new Map(after.edges.map((edge) => [edgeKey(edge), edge]));
  const hasUnsupportedSources = (coverage) => Object.values(coverage.unsupportedFileCounts ?? {}).some((count) => count > 0);
  const beforeIncomplete = (beforeCoverage.scanErrors?.length ?? 0) > 0 || hasUnsupportedSources(beforeCoverage);
  const afterIncomplete = (afterCoverage.scanErrors?.length ?? 0) > 0 || hasUnsupportedSources(afterCoverage);
  const beforeUncertainPaths = new Set((beforeCoverage.unresolved ?? []).map((item) => item.path));
  const afterUncertainPaths = new Set((afterCoverage.unresolved ?? []).map((item) => item.path));
  const added = []; const removed = []; const uncertainAdded = []; const uncertainRemoved = [];
  for (const [key, edge] of current) if (!previous.has(key)) {
    if (beforeIncomplete || afterIncomplete || beforeUncertainPaths.has(edge.from) || afterUncertainPaths.has(edge.from)) uncertainAdded.push({ ...edge, uncertainty: 'Relevant scan coverage is incomplete or unresolved.' });
    else added.push(edge);
  }
  for (const [key, edge] of previous) if (!current.has(key)) {
    if (beforeIncomplete || afterIncomplete || beforeUncertainPaths.has(edge.from) || afterUncertainPaths.has(edge.from)) uncertainRemoved.push({ ...edge, uncertainty: 'Relevant scan coverage is incomplete or unresolved.' });
    else removed.push(edge);
  }
  return {
    complete: !beforeIncomplete && !afterIncomplete && beforeUncertainPaths.size === 0 && afterUncertainPaths.size === 0,
    added, removed, uncertainAdded, uncertainRemoved,
    cyclesCertain: !beforeIncomplete && !afterIncomplete && beforeUncertainPaths.size === 0 && afterUncertainPaths.size === 0,
    beforeCycles: before.cycles, afterCycles: after.cycles,
  };
}
