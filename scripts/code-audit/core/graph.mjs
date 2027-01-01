import path from 'node:path';
import { tokenize } from './lexer.mjs';

const EXTENSIONS = ['', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'];

function staticSpecifiers(tokens) {
  const imports = []; const unknown = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.value === 'import' && tokens[i + 1]?.value === '(') {
      const arg = tokens[i + 2];
      if (arg?.type === 'string' && tokens[i + 3]?.value === ')') imports.push({ specifier: arg.value, line: token.line, kind: 'dynamic-static' });
      else unknown.push({ line: token.line, kind: 'dynamic-import', reason: 'Dynamic import target is not a string literal.' });
    } else if (token.value === 'import' || token.value === 'export') {
      if (tokens[i + 1]?.value === '.' || tokens[i + 1]?.value === '(') continue;
      let foundSpecifier = false;
      const end = Math.min(tokens.length, i + 101);
      for (let j = i + 1; j < end; j += 1) {
        if (j > i + 1 && ['import', 'export'].includes(tokens[j].value)) break;
        if (tokens[j].value === ';') break;
        if (tokens[j].type === 'string' && (j === i + 1 || tokens.slice(i + 1, j).some((part) => part.value === 'from'))) {
          imports.push({ specifier: tokens[j].value, line: token.line, kind: token.value }); foundSpecifier = true; break;
        }
      }
      if (!foundSpecifier && tokens.slice(i + 1, end).some((part) => part.value === 'from')) unknown.push({ line: token.line, kind: 'static-import', reason: 'Static import form exceeded or fell outside the bounded specifier scan.' });
    } else if (token.value === 'require' && tokens[i + 1]?.value === '(' && tokens[i - 1]?.value !== '.') {
      const arg = tokens[i + 2];
      if (arg?.type === 'string' && tokens[i + 3]?.value === ')') imports.push({ specifier: arg.value, line: token.line, kind: 'require' });
      else unknown.push({ line: token.line, kind: 'dynamic-require', reason: 'Dynamic require target is not a string literal.' });
    }
  }
  return { imports, unknown };
}

function resolveLocal(from, specifier, paths) {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  for (const candidate of [base, ...EXTENSIONS.map((ext) => `${base}${ext}`), ...EXTENSIONS.slice(1).map((ext) => `${base}/index${ext}`)]) if (paths.has(candidate)) return candidate;
  return null;
}

export function buildGraph(files) {
  const paths = new Set(files.map((file) => file.path)); const edges = []; const unresolved = [];
  for (const file of files) {
    const { tokens, errors } = tokenize(file.source);
    const found = staticSpecifiers(tokens);
    for (const item of found.imports) {
      if (!item.specifier.startsWith('.')) continue;
      const to = resolveLocal(file.path, item.specifier, paths);
      if (to) edges.push({ from: file.path, to, line: item.line, kind: item.kind, verified: true });
      else unresolved.push({ path: file.path, line: item.line, kind: 'resolution', specifier: item.specifier, reason: 'Local import target was not found within the scanned root.' });
    }
    for (const item of found.unknown) unresolved.push({ path: file.path, ...item });
    for (const item of errors) unresolved.push({ path: file.path, kind: 'syntax', ...item });
  }
  edges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.line - b.line);
  unresolved.sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
  return { nodes: [...paths].sort(), edges, unresolved, cycles: findCycles([...paths], edges) };
}

function findCycles(nodes, edges) {
  const adjacency = new Map(nodes.map((node) => [node, []]));
  for (const edge of edges) adjacency.get(edge.from)?.push(edge.to);
  let index = 0; const indexes = new Map(); const low = new Map(); const stack = []; const active = new Set(); const cycles = [];
  function visit(node) {
    indexes.set(node, index); low.set(node, index); index += 1; stack.push(node); active.add(node);
    for (const next of adjacency.get(node) ?? []) {
      if (!indexes.has(next)) { visit(next); low.set(node, Math.min(low.get(node), low.get(next))); }
      else if (active.has(next)) low.set(node, Math.min(low.get(node), indexes.get(next)));
    }
    if (low.get(node) === indexes.get(node)) {
      const component = []; let member;
      do { member = stack.pop(); active.delete(member); component.push(member); } while (member !== node);
      if (component.length > 1 || (adjacency.get(node) ?? []).includes(node)) cycles.push(component.sort());
    }
  }
  for (const node of nodes) if (!indexes.has(node)) visit(node);
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

export function compareGraphs(before, after) {
  const edgeKey = (edge) => `${edge.from}\0${edge.to}\0${edge.kind}`;
  const previous = new Map(before.edges.map((edge) => [edgeKey(edge), edge]));
  const current = new Map(after.edges.map((edge) => [edgeKey(edge), edge]));
  return {
    added: [...current].filter(([key]) => !previous.has(key)).map(([, edge]) => edge),
    removed: [...previous].filter(([key]) => !current.has(key)).map(([, edge]) => edge),
    beforeCycles: before.cycles,
    afterCycles: after.cycles,
  };
}
