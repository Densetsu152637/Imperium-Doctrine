// Quote-aware command splitter for Bash and PowerShell command lines (best-effort, not a full shell parser).
// parseShell(src, { shell }) returns simple commands as arrays of unquoted words. Separators are
// `&& || ; | & newline ( )`, `$(...)` and backtick substitutions (also inside double quotes).
// Heredoc bodies and comments are skipped. Backslash is an escape only before shell-special characters
// (so Windows paths survive); in PowerShell, backtick is the escape character instead.

const BASH_ESCAPABLE = new Set([' ', '\t', '"', "'", '\\', '$', '`', ';', '&', '|', '(', ')', '<', '>', '#', '!', '*', '?', '[', ']', '{', '}', '~', '\n']);

export function parseShell(src, opts = {}) {
  const ps = opts.shell === 'powershell';
  const text = String(src ?? '');
  const n = text.length;
  const cmds = [];
  const heredocs = [];
  let i = 0;

  function readHeredocBodies() {
    for (const h of heredocs.splice(0)) {
      while (i < n) {
        let j = text.indexOf('\n', i);
        if (j < 0) j = n;
        const line = text.slice(i, j).replace(/\r$/, '');
        i = Math.min(j + 1, n);
        if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break;
      }
    }
  }

  function readDouble() {
    let s = '';
    while (i < n) {
      const c = text[i];
      if (c === '"') {
        if (ps && text[i + 1] === '"') {
          s += '"';
          i += 2;
          continue;
        }
        i++;
        return s;
      }
      if (!ps && c === '\\') {
        const nx = text[i + 1];
        if (nx === '"' || nx === '\\' || nx === '$' || nx === '`') {
          s += nx;
          i += 2;
        } else if (nx === '\n') {
          i += 2;
        } else {
          s += c;
          i++;
        }
        continue;
      }
      if (ps && c === '`') {
        s += text[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (c === '$' && text[i + 1] === '(') {
        i += 2;
        scanList(')');
        continue;
      }
      if (!ps && c === '`') {
        i++;
        scanList('`');
        continue;
      }
      s += c;
      i++;
    }
    return s;
  }

  function readSingle() {
    let s = '';
    while (i < n) {
      const c = text[i];
      if (c === "'") {
        if (ps && text[i + 1] === "'") {
          s += "'";
          i += 2;
          continue;
        }
        i++;
        return s;
      }
      s += c;
      i++;
    }
    return s;
  }

  // PowerShell here-string body (after the opening line break): ends at a line that starts with q@.
  // Single-quoted bodies are data; double-quoted bodies still run $( ) subexpressions.
  function readHereString(q) {
    let s = '';
    while (i < n) {
      if (text[i - 1] === '\n' && text[i] === q && text[i + 1] === '@') {
        i += 2;
        return s;
      }
      const c = text[i];
      if (q === '"' && c === '`') {
        s += text[i + 1] ?? '';
        i += 2;
      } else if (q === '"' && c === '$' && text[i + 1] === '(') {
        i += 2;
        scanList(')');
      } else {
        s += c;
        i++;
      }
    }
    return s;
  }

  function readAnsiC() {
    let s = '';
    while (i < n) {
      const c = text[i];
      if (c === '\\' && i + 1 < n) {
        s += text[i + 1];
        i += 2;
        continue;
      }
      if (c === "'") {
        i++;
        return s;
      }
      s += c;
      i++;
    }
    return s;
  }

  function readHeredocDelimiter() {
    while (text[i] === ' ' || text[i] === '\t') i++;
    let d = '';
    while (i < n && !/[\s;&|()<>]/.test(text[i])) {
      const c = text[i];
      if (c === "'" || c === '"') {
        const q = c;
        i++;
        while (i < n && text[i] !== q) d += text[i++];
        i++;
      } else if (c === '\\') {
        i++;
      } else {
        d += c;
        i++;
      }
    }
    return d;
  }

  function scanList(term) {
    let words = [];
    let cur = null;
    let dropNext = false;
    let paren = 0;
    const endWord = () => {
      if (cur !== null) {
        if (dropNext) dropNext = false;
        else words.push(cur);
        cur = null;
      }
    };
    const endCmd = () => {
      endWord();
      if (words.length) cmds.push(words);
      words = [];
      dropNext = false;
    };
    while (i < n) {
      const c = text[i];
      if (term === '`' && c === '`') {
        i++;
        endCmd();
        return;
      }
      if (term === ')' && c === ')' && paren === 0) {
        i++;
        endCmd();
        return;
      }
      if (c === ' ' || c === '\t' || c === '\r') {
        endWord();
        i++;
      } else if (c === '\n') {
        endCmd();
        i++;
        readHeredocBodies();
      } else if (c === ';') {
        endCmd();
        i++;
      } else if (c === '&') {
        if (text[i + 1] === '>') {
          endWord();
          i += text[i + 2] === '>' ? 3 : 2;
          dropNext = true;
        } else {
          endCmd();
          i += text[i + 1] === '&' ? 2 : 1;
        }
      } else if (c === '|') {
        endCmd();
        i += text[i + 1] === '|' || text[i + 1] === '&' ? 2 : 1;
      } else if (c === '(') {
        endCmd();
        paren++;
        i++;
      } else if (c === ')') {
        endCmd();
        if (paren > 0) paren--;
        i++;
      } else if (c === '<' || c === '>') {
        if (c === '<' && text.startsWith('<<<', i)) {
          if (cur !== null && /^\d+$/.test(cur)) cur = null;
          endWord();
          i += 3;
          dropNext = true;
        } else if (c === '<' && text.startsWith('<<', i)) {
          if (cur !== null && /^\d+$/.test(cur)) cur = null;
          endWord();
          i += 2;
          const strip = text[i] === '-';
          if (strip) i++;
          const delim = readHeredocDelimiter();
          if (delim) heredocs.push({ delim, strip });
        } else {
          if (cur !== null && /^\d+$/.test(cur)) cur = null;
          endWord();
          i++;
          if (text[i] === c || text[i] === '&' || text[i] === '|' || (c === '<' && text[i] === '>')) i++;
          dropNext = true;
        }
      } else if (c === '@' && ps && cur === null && (text[i + 1] === "'" || text[i + 1] === '"') && /^[ \t]*\r?\n/.test(text.slice(i + 2, i + 40))) {
        const q = text[i + 1];
        i += 2;
        while (i < n && text[i] !== '\n') i++;
        i++;
        cur = (cur ?? '') + readHereString(q);
      } else if (c === "'") {
        i++;
        cur = (cur ?? '') + readSingle();
      } else if (c === '"') {
        i++;
        cur = (cur ?? '') + readDouble();
      } else if (c === '`') {
        if (ps) {
          const nx = text[i + 1];
          i += 2;
          if (nx !== undefined && nx !== '\n') cur = (cur ?? '') + nx;
          else cur = cur ?? '';
        } else {
          i++;
          scanList('`');
          cur = cur ?? '';
        }
      } else if (c === '$') {
        const nx = text[i + 1];
        if (nx === '(') {
          i += 2;
          scanList(')');
          cur = cur ?? '';
        } else if (nx === "'" && !ps) {
          i += 2;
          cur = (cur ?? '') + readAnsiC();
        } else if (nx === '{') {
          const j = text.indexOf('}', i);
          const end = j < 0 ? n : j + 1;
          cur = (cur ?? '') + text.slice(i, end);
          i = end;
        } else {
          cur = (cur ?? '') + c;
          i++;
        }
      } else if (c === '\\' && !ps) {
        const nx = text[i + 1];
        if (nx === '\n') {
          i += 2;
        } else if (nx !== undefined && BASH_ESCAPABLE.has(nx)) {
          cur = (cur ?? '') + nx;
          i += 2;
        } else {
          cur = (cur ?? '') + c;
          i++;
        }
      } else if (c === '#' && cur === null) {
        while (i < n && text[i] !== '\n') i++;
      } else {
        cur = (cur ?? '') + c;
        i++;
      }
    }
    endCmd();
  }

  scanList(null);
  return cmds;
}
