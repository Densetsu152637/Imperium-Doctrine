/** Tokenize a conservative JavaScript subset without executing source. */
export function tokenize(source) {
  const tokens = [];
  const errors = [];
  let i = 0;
  let line = 1;
  const push = (type, value, start, tokenLine) => tokens.push({ type, value, start, end: i, line: tokenLine });
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { if (ch === '\n') line += 1; i += 1; continue; }
    const start = i;
    const tokenLine = line;
    if (source.startsWith('//', i)) { i += 2; while (i < source.length && source[i] !== '\n') i += 1; continue; }
    if (source.startsWith('/*', i)) {
      i += 2;
      while (i < source.length && !source.startsWith('*/', i)) { if (source[i] === '\n') line += 1; i += 1; }
      if (i >= source.length) errors.push({ line: tokenLine, reason: 'Unterminated block comment.' }); else i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch; i += 1; let value = ''; let closed = false;
      while (i < source.length) {
        const current = source[i++];
        if (current === '\n') line += 1;
        if (current === '\\' && i < source.length) { value += source[i++]; continue; }
        if (current === quote) { closed = true; break; }
        value += current;
      }
      if (!closed) errors.push({ line: tokenLine, reason: 'Unterminated string literal.' });
      push('string', value, start, tokenLine); continue;
    }
    if (ch === '`') {
      i += 1; let closed = false; let interpolation = false;
      while (i < source.length) {
        const current = source[i++];
        if (current === '\n') line += 1;
        if (current === '\\') { i += 1; continue; }
        if (current === '$' && source[i] === '{') interpolation = true;
        if (current === '`') { closed = true; break; }
      }
      if (!closed) errors.push({ line: tokenLine, reason: 'Unterminated template literal.' });
      else if (interpolation) errors.push({ line: tokenLine, reason: 'Template interpolation is outside the structural subset.' });
      push('template', '', start, tokenLine); continue;
    }
    if (/[A-Za-z_$]/.test(ch)) { i += 1; while (i < source.length && /[\w$]/.test(source[i])) i += 1; push('identifier', source.slice(start, i), start, tokenLine); continue; }
    if (/[0-9]/.test(ch)) { i += 1; while (i < source.length && /[\w.]/.test(source[i])) i += 1; push('number', source.slice(start, i), start, tokenLine); continue; }
    i += 1; push('punctuation', ch, start, tokenLine);
  }
  return { tokens, errors };
}

export function lineAt(source, offset) {
  let line = 1;
  for (let i = 0; i < Math.min(offset, source.length); i += 1) if (source[i] === '\n') line += 1;
  return line;
}
