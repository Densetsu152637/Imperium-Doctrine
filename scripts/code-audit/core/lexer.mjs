/** Tokenize a conservative JavaScript subset without executing source. */
export function tokenize(source) {
  const tokens = [];
  const errors = [];
  const delimiters = [];
  let i = 0;
  let line = 1;
  const push = (type, value, start, tokenLine) => {
    const token = { type, value, start, end: i, line: tokenLine };
    tokens.push(token);
    if (type !== 'punctuation') return;
    if (['(', '[', '{'].includes(value)) delimiters.push(token);
    else if ([')', ']', '}'].includes(value)) {
      const expected = { ')': '(', ']': '[', '}': '{' }[value];
      if (delimiters.at(-1)?.value === expected) delimiters.pop();
      else errors.push({ line: tokenLine, reason: 'Mismatched closing delimiter.' });
    }
  };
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
      const quote = ch; i += 1; let value = ''; let closed = false; let unescapedLineTerminator = false;
      while (i < source.length) {
        const current = source[i++];
        if (current === '\n') { line += 1; unescapedLineTerminator = true; }
        if (current === '\\' && i < source.length) {
          const escaped = source[i++];
          if (escaped === '\n') line += 1;
          else if (escaped === '\r') { if (source[i] === '\n') i += 1; line += 1; }
          else value += escaped;
          continue;
        }
        if (current === quote) { closed = true; break; }
        value += current;
      }
      if (!closed) errors.push({ line: tokenLine, reason: 'Unterminated string literal.' });
      else if (unescapedLineTerminator) errors.push({ line: tokenLine, reason: 'Unescaped line terminator in string literal.' });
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
    if (ch === '/') {
      const previous = tokens.at(-1);
      const beforePrevious = tokens.at(-2);
      const regexAfterArrow = previous?.value === '>' && beforePrevious?.value === '=';
      let regexAfterControl = false;
      if (previous?.value === ')') {
        let depth = 0;
        for (let index = tokens.length - 1; index >= 0; index -= 1) {
          if (tokens[index].value === ')') depth += 1;
          else if (tokens[index].value === '(' && --depth === 0) {
            regexAfterControl = ['if', 'while', 'for', 'with', 'switch', 'catch'].includes(tokens[index - 1]?.value);
            break;
          }
        }
      }
      const regexMayStart = !previous || regexAfterArrow || regexAfterControl || (previous.type === 'punctuation' && ['(', '[', '{', '=', ':', ',', ';', '!', '?', '&', '|'].includes(previous.value)) || (previous.type === 'identifier' && ['return', 'throw', 'case', 'delete', 'void', 'typeof', 'yield', 'await'].includes(previous.value));
      if (regexMayStart) {
        i += 1; let escaped = false; let inClass = false; let closed = false;
        while (i < source.length) {
          const current = source[i++];
          if (current === '\n') { line += 1; errors.push({ line: tokenLine, reason: 'Unterminated regular expression literal.' }); break; }
          if (escaped) { escaped = false; continue; }
          if (current === '\\') { escaped = true; continue; }
          if (current === '[') inClass = true;
          else if (current === ']') inClass = false;
          else if (current === '/' && !inClass) { closed = true; break; }
        }
        if (!closed && !errors.some((error) => error.line === tokenLine && error.reason === 'Unterminated regular expression literal.')) errors.push({ line: tokenLine, reason: 'Unterminated regular expression literal.' });
        while (i < source.length && /[A-Za-z]/.test(source[i])) i += 1;
        push('regex', '', start, tokenLine); continue;
      }
    }
    if (/[A-Za-z_$]/.test(ch)) { i += 1; while (i < source.length && /[\w$]/.test(source[i])) i += 1; push('identifier', source.slice(start, i), start, tokenLine); continue; }
    if (/[0-9]/.test(ch)) { i += 1; while (i < source.length && /[\w.]/.test(source[i])) i += 1; push('number', source.slice(start, i), start, tokenLine); continue; }
    i += 1; push('punctuation', ch, start, tokenLine);
  }
  for (const delimiter of delimiters) errors.push({ line: delimiter.line, reason: 'Unclosed delimiter.' });
  return { tokens, errors };
}

export function lineAt(source, offset) {
  let line = 1;
  for (let i = 0; i < Math.min(offset, source.length); i += 1) if (source[i] === '\n') line += 1;
  return line;
}
