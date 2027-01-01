import { tokenize } from './lexer.mjs';

export function sourceFacts(file) {
  const { tokens, errors } = tokenize(file.source);
  return { path: file.path, tokens, errors, lines: file.source.split(/\r?\n/).length };
}

export function finding({ ruleId, path, line, reason, evidence, correction }) {
  return { ruleId, path, line, reason, evidence, ...(correction ? { correction } : {}) };
}

export function lineText(source, lineNumber) {
  return source.split(/\r?\n/)[lineNumber - 1] ?? '';
}

export function staticImportEdges(graph, filePath) {
  return graph.edges.filter((edge) => edge.from === filePath && edge.verified);
}

export function unsupportedSyntax(file) {
  return tokenize(file.source).errors;
}
