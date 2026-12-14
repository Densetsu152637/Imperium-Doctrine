// Quote-aware command splitter for Bash and PowerShell command lines (best-effort, not a full shell parser).
// parseShell(src, { shell }) returns simple commands as arrays of unquoted words. Separators are
// `&& || ; | & newline ( )`, `$(...)` and backtick substitutions (also inside double quotes).
// Heredoc bodies and comments are skipped. Backslash is an escape only before shell-special characters
// (so Windows paths survive); in PowerShell, backtick is the escape character instead.
//
// Structure: a scanner state `st` ({ text, n, ps, i, cmds, heredocs }) is threaded through small readers, one per
// quoting form, and `scanList` walks a command list. `scanList` hands each character to CHAR_HANDLERS, a table built
// once at module load; a handler returns true when it consumed the character, else the character is a literal.

const BASH_ESCAPABLE = new Set([' ', '\t', '"', "'", '\\', '$', '`', ';', '&', '|', '(', ')', '<', '>', '#', '!', '*', '?', '[', ']', '{', '}', '~', '\n']);

/** Skip the bodies of the heredocs opened on the previous line, up to each delimiter line. */
function readHeredocBodies(st) {
  const { text, n } = st;
  for (const h of st.heredocs.splice(0)) {
    while (st.i < n) {
      let j = text.indexOf('\n', st.i);
      if (j < 0) j = n;
      const line = text.slice(st.i, j).replace(/\r$/, '');
      st.i = Math.min(j + 1, n);
      if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break;
    }
  }
}

/** Body of a double-quoted string (opening quote consumed); command substitutions inside are scanned. */
function readDouble(st) {
  const { text, n, ps } = st;
  let s = '';
  while (st.i < n) {
    const c = text[st.i];
    if (c === '"') {
      if (ps && text[st.i + 1] === '"') {
        s += '"';
        st.i += 2;
        continue;
      }
      st.i++;
      return s;
    }
    if (!ps && c === '\\') {
      const nx = text[st.i + 1];
      if (nx === '"' || nx === '\\' || nx === '$' || nx === '`') {
        s += nx;
        st.i += 2;
      } else if (nx === '\n') {
        st.i += 2;
      } else {
        s += c;
        st.i++;
      }
      continue;
    }
    if (ps && c === '`') {
      s += text[st.i + 1] ?? '';
      st.i += 2;
      continue;
    }
    if (c === '$' && text[st.i + 1] === '(') {
      st.i += 2;
      scanList(st, ')');
      continue;
    }
    if (!ps && c === '`') {
      st.i++;
      scanList(st, '`');
      continue;
    }
    s += c;
    st.i++;
  }
  return s;
}

/** Body of a single-quoted string (opening quote consumed); '' is a quote in PowerShell. */
function readSingle(st) {
  const { text, n, ps } = st;
  let s = '';
  while (st.i < n) {
    const c = text[st.i];
    if (c === "'") {
      if (ps && text[st.i + 1] === "'") {
        s += "'";
        st.i += 2;
        continue;
      }
      st.i++;
      return s;
    }
    s += c;
    st.i++;
  }
  return s;
}

// PowerShell here-string body (after the opening line break): ends at a line that starts with q@.
// Single-quoted bodies are data; double-quoted bodies still run $( ) subexpressions.
function readHereString(st, q) {
  const { text, n } = st;
  let s = '';
  while (st.i < n) {
    if (text[st.i - 1] === '\n' && text[st.i] === q && text[st.i + 1] === '@') {
      st.i += 2;
      return s;
    }
    const c = text[st.i];
    if (q === '"' && c === '`') {
      s += text[st.i + 1] ?? '';
      st.i += 2;
    } else if (q === '"' && c === '$' && text[st.i + 1] === '(') {
      st.i += 2;
      scanList(st, ')');
    } else {
      s += c;
      st.i++;
    }
  }
  return s;
}

/** Body of a bash $'...' string (opening quote consumed). */
function readAnsiC(st) {
  const { text, n } = st;
  let s = '';
  while (st.i < n) {
    const c = text[st.i];
    if (c === '\\' && st.i + 1 < n) {
      s += text[st.i + 1];
      st.i += 2;
      continue;
    }
    if (c === "'") {
      st.i++;
      return s;
    }
    s += c;
    st.i++;
  }
  return s;
}

/** The delimiter word after `<<` or `<<-`, with quotes and backslashes removed. */
function readHeredocDelimiter(st) {
  const { text, n } = st;
  while (text[st.i] === ' ' || text[st.i] === '\t') st.i++;
  let d = '';
  while (st.i < n && !/[\s;&|()<>]/.test(text[st.i])) {
    const c = text[st.i];
    if (c === "'" || c === '"') {
      const q = c;
      st.i++;
      while (st.i < n && text[st.i] !== q) d += text[st.i++];
      st.i++;
    } else if (c === '\\') {
      st.i++;
    } else {
      d += c;
      st.i++;
    }
  }
  return d;
}

/** The current word of a command list: `cur` is null between words; redirect targets are dropped via `dropNext`. */
const newFrame = () => ({ words: [], cur: null, dropNext: false, paren: 0 });

function endWord(f) {
  if (f.cur === null) return;
  if (f.dropNext) f.dropNext = false;
  else f.words.push(f.cur);
  f.cur = null;
}

function endCmd(st, f) {
  endWord(f);
  if (f.words.length) st.cmds.push(f.words);
  f.words = [];
  f.dropNext = false;
}

const append = (f, s) => { f.cur = (f.cur ?? '') + s; };
/** A leading file-descriptor number (`2>`) belongs to the redirection, not to a word. */
const dropFdWord = (f) => { if (f.cur !== null && /^\d+$/.test(f.cur)) f.cur = null; };

/** Space, tab, CR: end the current word. */
function onBlank(st, f) {
  endWord(f);
  st.i++;
  return true;
}

/** Newline: end the command and skip pending heredoc bodies. */
function onNewline(st, f) {
  endCmd(st, f);
  st.i++;
  readHeredocBodies(st);
  return true;
}

function onSemicolon(st, f) {
  endCmd(st, f);
  st.i++;
  return true;
}

/** `&`: `&>`/`&>>` redirect both streams; otherwise `&` and `&&` separate commands. */
function onAmpersand(st, f) {
  const { text } = st;
  if (text[st.i + 1] === '>') {
    endWord(f);
    st.i += text[st.i + 2] === '>' ? 3 : 2;
    f.dropNext = true;
  } else {
    endCmd(st, f);
    st.i += text[st.i + 1] === '&' ? 2 : 1;
  }
  return true;
}

/** `|`, `||`, `|&`: pipeline or list separators. */
function onPipe(st, f) {
  endCmd(st, f);
  st.i += st.text[st.i + 1] === '|' || st.text[st.i + 1] === '&' ? 2 : 1;
  return true;
}

function onOpenParen(st, f) {
  endCmd(st, f);
  f.paren++;
  st.i++;
  return true;
}

function onCloseParen(st, f) {
  endCmd(st, f);
  if (f.paren > 0) f.paren--;
  st.i++;
  return true;
}

/** `<` and `>`: here-strings (`<<<`), heredocs (`<<`, `<<-`) and plain redirections; the target word is dropped. */
function onRedirect(st, f, c) {
  const { text } = st;
  if (c === '<' && text.startsWith('<<<', st.i)) {
    dropFdWord(f);
    endWord(f);
    st.i += 3;
    f.dropNext = true;
  } else if (c === '<' && text.startsWith('<<', st.i)) {
    dropFdWord(f);
    endWord(f);
    st.i += 2;
    const strip = text[st.i] === '-';
    if (strip) st.i++;
    const delim = readHeredocDelimiter(st);
    if (delim) st.heredocs.push({ delim, strip });
  } else {
    dropFdWord(f);
    endWord(f);
    st.i++;
    if (text[st.i] === c || text[st.i] === '&' || text[st.i] === '|' || (c === '<' && text[st.i] === '>')) st.i++;
    f.dropNext = true;
  }
  return true;
}

/** `@'` / `@"` at the start of a PowerShell word, followed by a line break: a here-string. */
function onAt(st, f) {
  const { text, n, ps } = st;
  if (!(ps && f.cur === null && (text[st.i + 1] === "'" || text[st.i + 1] === '"') && /^[ \t]*\r?\n/.test(text.slice(st.i + 2, st.i + 40)))) return false;
  const q = text[st.i + 1];
  st.i += 2;
  while (st.i < n && text[st.i] !== '\n') st.i++;
  st.i++;
  append(f, readHereString(st, q));
  return true;
}

function onSingleQuote(st, f) {
  st.i++;
  append(f, readSingle(st));
  return true;
}

function onDoubleQuote(st, f) {
  st.i++;
  append(f, readDouble(st));
  return true;
}

/** Backtick: PowerShell escape, or a bash command substitution. */
function onBacktick(st, f, c) {
  if (st.ps) {
    const nx = st.text[st.i + 1];
    st.i += 2;
    if (nx !== undefined && nx !== '\n') append(f, nx);
    else f.cur = f.cur ?? '';
  } else {
    st.i++;
    scanList(st, '`');
    f.cur = f.cur ?? '';
  }
  return true;
}

/** `$`: `$(...)` substitution, `$'...'` (bash), `${...}` or a literal dollar. */
function onDollar(st, f, c) {
  const { text, n } = st;
  const nx = text[st.i + 1];
  if (nx === '(') {
    st.i += 2;
    scanList(st, ')');
    f.cur = f.cur ?? '';
  } else if (nx === "'" && !st.ps) {
    st.i += 2;
    append(f, readAnsiC(st));
  } else if (nx === '{') {
    const j = text.indexOf('}', st.i);
    const end = j < 0 ? n : j + 1;
    append(f, text.slice(st.i, end));
    st.i = end;
  } else {
    append(f, c);
    st.i++;
  }
  return true;
}

/** Backslash escape (bash only): line continuation, an escaped special character, or a literal backslash. */
function onBackslash(st, f, c) {
  if (st.ps) return false;
  const nx = st.text[st.i + 1];
  if (nx === '\n') {
    st.i += 2;
  } else if (nx !== undefined && BASH_ESCAPABLE.has(nx)) {
    append(f, nx);
    st.i += 2;
  } else {
    append(f, c);
    st.i++;
  }
  return true;
}

/** `#` at the start of a word: a comment to the end of the line. */
function onHash(st, f) {
  if (f.cur !== null) return false;
  while (st.i < st.n && st.text[st.i] !== '\n') st.i++;
  return true;
}

/** Character to handler: (st, frame, char) => true when the character was consumed. */
const CHAR_HANDLERS = new Map([
  [' ', onBlank], ['\t', onBlank], ['\r', onBlank],
  ['\n', onNewline],
  [';', onSemicolon],
  ['&', onAmpersand],
  ['|', onPipe],
  ['(', onOpenParen],
  [')', onCloseParen],
  ['<', onRedirect], ['>', onRedirect],
  ['@', onAt],
  ["'", onSingleQuote],
  ['"', onDoubleQuote],
  ['`', onBacktick],
  ['$', onDollar],
  ['\\', onBackslash],
  ['#', onHash],
]);

/** Walk one command list until its terminator (a backtick or `)` for a substitution) or the end of the text. */
function scanList(st, term) {
  const f = newFrame();
  while (st.i < st.n) {
    const c = st.text[st.i];
    if ((term === '`' && c === '`') || (term === ')' && c === ')' && f.paren === 0)) {
      st.i++;
      endCmd(st, f);
      return;
    }
    if (!CHAR_HANDLERS.get(c)?.(st, f, c)) {
      append(f, c);
      st.i++;
    }
  }
  endCmd(st, f);
}

/**
 * Split a command line into simple commands.
 * @param {string} src the command line
 * @param {{ shell?: 'bash' | 'powershell' }} [opts] dialect; bash by default
 * @returns {string[][]} each command as its unquoted words
 */
export function parseShell(src, opts = {}) {
  const text = String(src ?? '');
  const st = { text, n: text.length, ps: opts.shell === 'powershell', i: 0, cmds: [], heredocs: [] };
  scanList(st, null);
  return st.cmds;
}
