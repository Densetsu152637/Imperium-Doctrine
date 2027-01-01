const guideCapabilities = Object.freeze(Object.fromEntries(
  ['c', 'cpp', 'rust', 'zig', 'd', 'nim', 'ada', 'assembly'].map((guide) => [guide, Object.freeze({
    class: { status: 'unsupported', reason: 'The source scanner does not build language syntax trees or infer class design.' },
    interface: { status: 'unsupported', reason: 'Consumer seams and type contracts require language-aware analysis.' },
    inheritance: { status: 'unsupported', reason: 'Subtype behavior cannot be inferred from bounded source patterns.' },
    standards: { status: 'partial', reason: `One conservative ${guide} convention is checked; other guidance and semantics remain outside the rule.` },
    dependencies: { status: 'unsupported', reason: 'The scanner does not resolve dependencies for this language.' },
  })]),
));

const guideExtensions = Object.freeze({
  c: ['.c'], cpp: ['.cc', '.cpp', '.cxx'], rust: ['.rs'], zig: ['.zig'], d: ['.d'], nim: ['.nim'],
  ada: ['.ads', '.adb'], assembly: ['.s', '.S', '.asm'],
});

const languageSpecs = [
  { guide: 'c', id: 'single-statement-macro', title: 'Keep function macros single-statement safe', pattern: /^\s*#\s*define\s+[A-Za-z_]\w*\s*\([^\n)]*\)\s+([^\n]*;\s*\S[^\n]*)$/gm, reference: 'Conventions — prefer static inline functions over function-like macros', reason: 'A function-like macro contains another token after a statement terminator and lacks a visible single-statement wrapper.', correction: 'Prefer a static inline function; if a macro is required, use the project-approved single-statement wrapper.' },
  { guide: 'cpp', id: 'avoid-endl-flush', title: 'Avoid unnecessary stream flushes', pattern: /\bstd\s*::\s*endl\b/g, reference: 'Performance — prefer avoiding std::endl in output loops', reason: 'std::endl requests a flush as well as a newline, which can add avoidable output work.', correction: "Use '\\n' when the code does not need an immediate flush." },
  { guide: 'rust', id: 'borrow-string-slices', title: 'Borrow string slices in read-only parameters', pattern: /(?:\(|,)\s*[A-Za-z_]\w*\s*:\s*&(?:'[A-Za-z_]\w*\s+)?String\b/g, reference: 'Performance — prefer &str over &String parameters', reason: 'A function parameter borrows an owned String type where a string slice can accept more callers.', correction: 'Use &str for a read-only string parameter unless the API specifically needs String methods or type identity.' },
  { guide: 'zig', id: 'review-unreachable', title: 'Review unreachable assumptions', pattern: /\bunreachable\s*;/g, reference: 'Errors — unreachable only for proven invariants', reason: 'The source marks a path unreachable; the proof for that invariant is not available to this check.', correction: 'Keep unreachable only when the invariant is established locally; otherwise return or handle an error.' },
  { guide: 'd', id: 'review-trusted-boundary', title: 'Explain trusted safety boundaries', pattern: /\@trusted\b/g, reference: 'Safety — keep @trusted wrappers small', reason: 'A trusted safety boundary is present, but this check cannot establish its invariant or wrapper size.', correction: 'Keep the trusted region small and add a nearby comment stating the invariant that makes it safe.' },
  { guide: 'nim', id: 'review-cast-boundary', title: 'Keep casts at explicit boundaries', pattern: /\bcast\s*\[/g, reference: 'Safety — confine cast and ptr to FFI wrappers', reason: 'A cast bypasses ordinary type checking and its boundary is not represented in the available syntax facts.', correction: 'Confine the conversion to a small FFI wrapper and document the representation invariant.' },
  { guide: 'ada', id: 'review-suppressed-checks', title: 'Review suppressed runtime checks', pattern: /\bpragma\s+Suppress\s*\(/gi, reference: 'Safety — suppressing checks removes range and overflow checks', reason: 'A pragma suppresses runtime checks, but this source-only rule cannot verify a proof or analysis covering them.', correction: 'Keep suppression only when the relevant proof or analysis is recorded at the boundary.' },
  { guide: 'assembly', id: 'cfi-for-framed-functions', title: 'Describe framed routines for unwinders', pattern: /\b(?:push\s+%?(?:rbp|r[0-9]+)|sub\w*\s+[^,]+,\s*%?rsp|stp\s+x29\s*,\s*x30\s*,\s*\[sp)/gi, reference: 'Conventions — add call-frame information (CFI) directives', reason: 'A recognizable stack-frame setup has no nearby call-frame metadata in the supported routine window.', correction: 'Add the assembler-appropriate CFI directives for the frame, or use the project convention that proves the routine is frameless.' },
];

function maskCommentsAndStrings(source, guide) {
  const output = source.split('');
  const blank = (start, end) => { for (let index = start; index < end; index += 1) if (output[index] !== '\n' && output[index] !== '\r') output[index] = ' '; };
  const lineComment = guide === 'ada' ? '--' : guide === 'nim' ? '#' : guide === 'assembly' ? ';' : '//';
  const blockComment = ['c', 'cpp', 'rust', 'zig', 'd'].includes(guide);
  let index = 0;
  while (index < source.length) {
    if (source.startsWith(lineComment, index) && !(guide === 'nim' && source.startsWith('#[', index))) {
      const end = source.indexOf('\n', index);
      blank(index, end < 0 ? source.length : end);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (guide === 'assembly' && source[index] === '#' && !source.slice(source.lastIndexOf('\n', index - 1) + 1, index).trim()) {
      const end = source.indexOf('\n', index);
      blank(index, end < 0 ? source.length : end);
      index = end < 0 ? source.length : end;
      continue;
    }
    if (guide === 'nim' && source.startsWith('#[', index)) {
      const start = index; let depth = 1; index += 2;
      while (index < source.length && depth > 0) {
        if (source.startsWith('#[', index)) { depth += 1; index += 2; }
        else if (source.startsWith(']#', index)) { depth -= 1; index += 2; }
        else index += 1;
      }
      if (depth > 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated nested comment; rule abstained.' } };
      blank(start, index); continue;
    }
    if (guide === 'd' && source.startsWith('/+', index)) {
      const start = index; let depth = 1; index += 2;
      while (index < source.length && depth > 0) {
        if (source.startsWith('/+', index)) { depth += 1; index += 2; }
        else if (source.startsWith('+/', index)) { depth -= 1; index += 2; }
        else index += 1;
      }
      if (depth > 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated nested comment; rule abstained.' } };
      blank(start, index); continue;
    }
    const cppRawPrefix = guide === 'cpp' && !/[A-Za-z0-9_]/.test(source[index - 1] ?? '')
      && ['R"', 'u8R"', 'uR"', 'UR"', 'LR"'].some((prefix) => source.startsWith(prefix, index));
    if (cppRawPrefix) {
      const start = index; const header = /^(?:u8|u|U|L)?R"([^ ()\\\t\r\n]{0,16})\(/.exec(source.slice(index, index + 24));
      if (!header) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unsupported C++ raw string delimiter; rule abstained.' } };
      const terminator = `)${header[1]}"`; const end = source.indexOf(terminator, index + header[0].length);
      if (end < 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated C++ raw string; rule abstained.' } };
      index = end + terminator.length; blank(start, index); continue;
    }
    if (guide === 'nim' && source.startsWith('"""', index)) {
      const start = index; const end = source.indexOf('"""', index + 3);
      if (end < 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated Nim multiline string; rule abstained.' } };
      index = end + 3; blank(start, index); continue;
    }
    if (guide === 'd' && source[index] === '`') {
      const start = index; const end = source.indexOf('`', index + 1);
      if (end < 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated D token string; rule abstained.' } };
      index = end + 1; blank(start, index); continue;
    }
    let rawCursor = !/[A-Za-z0-9_]/.test(source[index - 1] ?? '')
      ? source.startsWith('br', index) ? index + 2 : source[index] === 'r' ? index + 1 : -1
      : -1;
    if (guide === 'rust' && rawCursor >= 0) {
      while (source[rawCursor] === '#') rawCursor += 1;
    }
    const rustRawPrefix = guide === 'rust' && rawCursor >= 0 && source[rawCursor] === '"';
    if (rustRawPrefix) {
      const start = index; const header = /^(?:b)?r(#+)?"/.exec(source.slice(index, index + 260));
      const hashes = header[1] ?? ''; const terminator = `"${hashes}`; const end = source.indexOf(terminator, index + header[0].length);
      if (end < 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated Rust raw string; rule abstained.' } };
      index = end + terminator.length; blank(start, index); continue;
    }
    if (blockComment && source.startsWith('/*', index)) {
      const start = index; let depth = 1; index += 2;
      while (index < source.length && depth > 0) {
        if (guide === 'rust' && source.startsWith('/*', index)) { depth += 1; index += 2; }
        else if (source.startsWith('*/', index)) { depth -= 1; index += 2; }
        else index += 1;
      }
      if (depth > 0) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated block comment; rule abstained.' } };
      blank(start, index); continue;
    }
    const quote = source[index];
    if (quote === '"' || quote === "'") {
      if (guide === 'rust' && quote === "'" && /^'[A-Za-z_]\w*(?!')/.test(source.slice(index))) { index += 1; continue; }
      const start = index; index += 1; let closed = false;
      while (index < source.length) {
        if (source[index] === '\\') { index += 2; continue; }
        if (guide === 'ada' && quote === '"' && source[index] === '"' && source[index + 1] === '"') { index += 2; continue; }
        if (source[index] === quote) { index += 1; closed = true; break; }
        if (source[index] === '\n' && quote === "'") break;
        index += 1;
      }
      if (!closed) return { source: output.join(''), error: { line: source.slice(0, start).split('\n').length, reason: 'Unterminated or unsupported quoted literal; rule abstained.' } };
      blank(start, index); continue;
    }
    index += 1;
  }
  return { source: output.join(''), error: null };
}

function lineAt(source, offset) { return source.slice(0, offset).split('\n').length; }

function analyzeSpec(spec, files) {
  const findings = []; const abstentions = []; const perFileApplicability = [];
  for (const file of files) {
    if (file.language !== spec.guide) {
      perFileApplicability.push({ path: file.path, applicable: false, reason: `Language ${file.language ?? 'unknown'} is outside this rule's declared language.` });
      continue;
    }
    const masked = maskCommentsAndStrings(file.source, spec.guide);
    if (masked.error) {
      abstentions.push({ path: file.path, ...masked.error });
      perFileApplicability.push({ path: file.path, applicable: false, reason: masked.error.reason });
      continue;
    }
    let count = 0;
    for (const match of masked.source.matchAll(spec.pattern)) {
      if (spec.guide === 'c' && /^\s*do\s*\{[\s\S]*\}\s*while\s*\(\s*0\s*\)\s*;?\s*$/.test(match[1])) continue;
      if (spec.guide === 'assembly') {
        const before = masked.source.slice(0, match.index);
        const lastIndex = (text, pattern) => Array.from(text.matchAll(pattern), (item) => item.index).at(-1) ?? -1;
        const label = Array.from(before.matchAll(/^\s*([A-Za-z_.$][\w.$]*):\s*$/gm)).at(-1);
        const cfiStart = lastIndex(before, /\.cfi_startproc\b/ig);
        const cfiEnd = lastIndex(before, /\.cfi_endproc\b/ig);
        const hasCfi = label && cfiStart > cfiEnd && cfiStart > label.index;
        const sehStart = Array.from(before.matchAll(/^\s*\.seh_proc\s+([\w.$]+)/gim)).at(-1);
        const sehEnd = lastIndex(before, /\.seh_endproc\b/ig);
        const hasSeh = label && sehStart && sehStart.index > sehEnd && sehStart[1] === label[1];
        const hasMetadata = hasCfi || hasSeh;
        if (!hasMetadata) {
          findings.push({ ruleId: spec.id, path: file.path, line: lineAt(file.source, match.index), reason: spec.reason, evidence: 'Recognized frame setup lacks unwind metadata in the bounded nearby source window.', correction: spec.correction }); count += 1;
        }
      } else {
        findings.push({ ruleId: spec.id, path: file.path, line: lineAt(file.source, match.index), reason: spec.reason, evidence: `Recognized ${spec.guide} source form outside comments and quoted literals.`, correction: spec.correction }); count += 1;
      }
    }
    perFileApplicability.push({ path: file.path, applicable: true, reason: `Checked the bounded ${spec.guide} source form; this is not semantic analysis.` });
    if (count === 0 && spec.guide === 'assembly' && /\.(?:s|asm|S)$/.test(file.path) && masked.source.length > 0) {
      abstentions.push({ path: file.path, reason: 'No recognizable framed routine was found; the rule does not infer routine boundaries.' });
    }
  }
  const applicable = perFileApplicability.some((item) => item.applicable);
  return { applicable, reason: applicable ? `Applied the ${spec.guide} guide check to lexically usable source.` : 'Abstained: no lexically usable file for this guide was available.', findings, abstentions, perFileApplicability };
}

export { guideCapabilities, guideExtensions };

export default function createRulePack() {
  return {
    id: 'guide-systems', version: '1.0.0', title: 'Systems language guide checks',
    capabilities: {
      class: { status: 'unsupported', reason: 'The pack does not infer class design or cohesion.' },
      interface: { status: 'unsupported', reason: 'The pack does not infer consumer contracts or seams.' },
      inheritance: { status: 'unsupported', reason: 'The pack does not infer subtype behavior.' },
      standards: { status: 'partial', reason: 'Each supported guide has one conservative source convention check.' },
      dependencies: { status: 'unsupported', reason: 'The scanner does not resolve dependencies for these languages.' },
    },
    rules: languageSpecs.map((spec) => ({
      id: spec.id, title: spec.title, severity: 'advisory', languages: [spec.guide], guide: spec.guide, reference: spec.reference,
      analyze({ files }) { return analyzeSpec(spec, files); },
    })),
  };
}
