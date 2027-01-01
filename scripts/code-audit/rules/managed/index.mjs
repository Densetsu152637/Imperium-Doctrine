const GUIDE_SLUGS = ['csharp', 'java', 'kotlin', 'scala', 'groovy', 'dart', 'swift', 'objective-c', 'vbnet'];

const CAPABILITIES = Object.freeze({
  class: { status: 'unsupported', reason: 'These checks do not infer class cohesion or responsibilities.' },
  interface: { status: 'unsupported', reason: 'These checks do not resolve consumers or substitution boundaries.' },
  inheritance: { status: 'unsupported', reason: 'These checks do not infer subtype behavior or inheritance depth.' },
  standards: { status: 'partial', reason: 'One conservative guide-specific source signal is checked per language; other standards require semantic or project configuration evidence.' },
  dependencies: { status: 'unsupported', reason: 'No managed-language dependency graph is supplied to these rules.' },
});

export const guideCapabilities = Object.freeze(Object.fromEntries(GUIDE_SLUGS.map((slug) => [slug, CAPABILITIES])));

const CHECKS = [
  { guide: 'csharp', id: 'blocking-task-wait', title: 'Review synchronous task waits', reference: 'Conventions', pattern: /\.\s*(?:Wait\s*\(|Result\b)/g, reason: 'A synchronous Task wait or Result access can block an async path.', correction: 'Use await through the call chain, or document why synchronous waiting is required at this boundary.' },
  { guide: 'java', id: 'java-object-deserialization', title: 'Review native object deserialization', reference: 'Safety', pattern: /\bnew\s+ObjectInputStream\s*\(/g, reason: 'Native Java object deserialization can instantiate attacker-controlled types.', correction: 'Use a constrained data format and validate its schema; if serialization is unavoidable, apply an explicit allowlist and input limits.' },
  { guide: 'kotlin', id: 'force-non-null', title: 'Review forced non-null assertions', reference: 'Conventions', pattern: /!!/g, reason: 'The non-null assertion can turn an absent value into a runtime exception.', correction: 'Use a nullable branch, an Elvis fallback, or requireNotNull with a domain-specific message when absence is invalid.' },
  { guide: 'scala', id: 'scala-null-value', title: 'Review explicit null values', reference: 'Conventions', pattern: /\bnull\b/g, reason: 'An explicit null appears where the guide recommends typed absence at Java boundaries.', correction: 'Use the boundary’s Option or documented nullable type and convert Java nulls when they enter Scala code.' },
  { guide: 'groovy', id: 'gradle-eager-task-create', title: 'Review eager Gradle task creation', reference: 'Performance', pattern: /\btasks\s*\.\s*create\s*\(/g, reason: 'A Gradle script uses eager task creation, which can configure tasks that are never needed.', correction: 'Use tasks.register and configure the returned provider lazily where the Gradle version supports it.' },
  { guide: 'dart', id: 'force-null-assertion', title: 'Review forced null assertions', reference: 'Conventions', pattern: /\b[A-Za-z_$][\w$]*\s*!\s*\./g, reason: 'A force unwrap is used before member access and can fail when the value is null.', correction: 'Use a null-aware access, a guarded branch, or establish the invariant at the boundary.' },
  { guide: 'swift', id: 'forced-try', title: 'Review forced error handling', reference: 'Conventions', pattern: /\btry\s*!/g, reason: 'try! converts a thrown error into a process-terminating trap.', correction: 'Propagate with try, handle the typed error, or use a documented invariant that cannot fail.' },
  { guide: 'objective-c', id: 'string-property-copy', title: 'Review NSString property ownership', reference: 'Conventions', linePattern: /^\s*@property(?:\s*\(([^)]*)\))?\s*NSString\s*\*/gmi, reason: 'An NSString property declaration does not specify copy semantics.', correction: 'Use copy for value-like NSString properties so a mutable subclass cannot change the stored value.' },
  { guide: 'vbnet', id: 'option-strict-off', title: 'Review disabled Option Strict', reference: 'Safety', pattern: /^\s*Option\s+Strict\s+Off\b/gmi, reason: 'Option Strict Off permits late binding and implicit narrowing conversions.', correction: 'Enable Option Strict On for the file or project and make intentional conversions explicit.' },
];

function blankRange(chars, start, end) {
  for (let index = start; index < end; index += 1) if (chars[index] !== '\n' && chars[index] !== '\r') chars[index] = ' ';
}

function startsGroovySlashy(source, index) {
  let previous = index - 1;
  while (previous >= 0 && /\s/.test(source[previous])) previous -= 1;
  if (previous < 0 || '=([{,:;!&|?~+-*%<>'.includes(source[previous])) return true;
  return /(?:\breturn|\bthrow|\bcase|\bassert|->|=~)\s*$/.test(source.slice(Math.max(0, index - 24), index));
}

function startsSwiftRegex(source, index) {
  let previous = index - 1;
  while (previous >= 0 && /\s/.test(source[previous])) previous -= 1;
  return previous < 0 || '=([{,:;!&|?~'.includes(source[previous])
    || /(?:\breturn|\bthrow|\bcase|\bwhere|->|=~)\s*$/.test(source.slice(Math.max(0, index - 24), index));
}

function maskSource(source, language) {
  const chars = source.split(''); const errors = [];
  const tripleStrings = ['java', 'kotlin', 'scala', 'groovy', 'dart', 'swift'].includes(language);
  let index = 0;
  while (index < source.length) {
    if (language === 'swift' && source[index] === '#' && /^#+\//.test(source.slice(index))) return { text: chars.join(''), errors: [{ offset: index, reason: 'Swift extended regex syntax is outside this rule subset.' }] };
    if (language === 'groovy' && source.startsWith('$/', index)) {
      const end = source.indexOf('/$', index + 2);
      if (end < 0) errors.push({ offset: index, reason: 'Unterminated Groovy dollar-slashy string.' });
      const stop = end < 0 ? source.length : end + 2;
      blankRange(chars, index, stop); index = stop; continue;
    }
    if (language === 'swift' && source[index] === '#' && /^#+"/.test(source.slice(index))) return { text: chars.join(''), errors: [{ offset: index, reason: 'Swift raw string syntax is outside this rule subset.' }] };
    if (language === 'dart' && /r["']/.test(source.slice(index, index + 2)) && (index === 0 || !/[\w$]/.test(source[index - 1]))) return { text: chars.join(''), errors: [{ offset: index, reason: 'Dart raw string syntax is outside this rule subset.' }] };
    if ((language === 'vbnet' && source[index] === "'") || source.startsWith('//', index)) {
      const end = source.indexOf('\n', index); const stop = end < 0 ? source.length : end;
      blankRange(chars, index, stop); index = stop; continue;
    }
    if (source.startsWith('/*', index)) {
      const start = index; let depth = 1; index += 2;
      while (index < source.length && depth > 0) {
        if (source.startsWith('/*', index)) { depth += 1; index += 2; }
        else if (source.startsWith('*/', index)) { depth -= 1; index += 2; }
        else index += 1;
      }
      blankRange(chars, start, index);
      if (depth) errors.push({ offset: start, reason: 'Unterminated block comment.' });
      continue;
    }
    if (language === 'groovy' && source[index] === '/' && startsGroovySlashy(source, index)) {
      const start = index; index += 1; let closed = false;
      while (index < source.length) {
        if (source[index] === '\\') { index += Math.min(2, source.length - index); continue; }
        if (source[index] === '/') { index += 1; closed = true; break; }
        index += 1;
      }
      blankRange(chars, start, index);
      if (!closed) errors.push({ offset: start, reason: 'Unterminated Groovy slashy string.' });
      continue;
    }
    if (language === 'swift' && source[index] === '/' && startsSwiftRegex(source, index)) {
      const start = index; index += 1; let closed = false;
      while (index < source.length) {
        if (source[index] === '\\') { index += Math.min(2, source.length - index); continue; }
        if (source[index] === '/') { index += 1; closed = true; break; }
        if (source[index] === '\n') break;
        index += 1;
      }
      blankRange(chars, start, index);
      if (!closed) errors.push({ offset: start, reason: 'Unterminated Swift regex literal.' });
      continue;
    }
    const quote = source[index];
    if (quote !== '"' && quote !== "'") { index += 1; continue; }
    if (language === 'csharp' && quote === '"') {
      let quoteCount = 0;
      while (source[index + quoteCount] === '"') quoteCount += 1;
      if (quoteCount >= 3) {
        return { text: chars.join(''), errors: [{ offset: index, reason: 'C# raw string syntax is outside this rule subset.' }] };
      }
    }
    const start = index; const triple = tripleStrings && source.startsWith(quote.repeat(3), index); const width = triple ? 3 : 1;
    const verbatim = language === 'csharp' && quote === '"' && source[index - 1] === '@';
    const interpolated = (language === 'csharp' && quote === '"' && /(?:\$|\$@|@\$)$/.test(source.slice(Math.max(0, index - 2), index)))
      || (['kotlin', 'groovy', 'dart'].includes(language) && quote === '"');
    index += width; let closed = false;
    let interpolation = false;
    while (index < source.length) {
      if (source.startsWith(quote.repeat(width), index)) {
        if ((language === 'vbnet' || verbatim) && width === 1 && source[index + 1] === quote) { index += 2; continue; }
        index += width; closed = true; break;
      }
      if (source[index] === '$' && interpolated) interpolation = true;
      if (language === 'swift' && source.startsWith('\\(', index)) interpolation = true;
      if (!triple && !verbatim && source[index] === '\\') { index += Math.min(2, source.length - index); continue; }
      if (!triple && source[index] === '\n') break;
      index += 1;
    }
    blankRange(chars, start, index);
    if (!closed) errors.push({ offset: start, reason: 'Unterminated or unsupported string literal.' });
    else if (interpolation) errors.push({ offset: start, reason: 'String interpolation syntax is outside this rule subset.' });
  }
  const delimiters = [];
  for (let offset = 0; offset < chars.length; offset += 1) {
    if ('([{'.includes(chars[offset])) delimiters.push({ value: chars[offset], offset });
    else if (')]}'.includes(chars[offset])) {
      const expected = { ')': '(', ']': '[', '}': '{' }[chars[offset]];
      if (delimiters.at(-1)?.value !== expected) errors.push({ offset, reason: 'Mismatched source delimiter.' });
      else delimiters.pop();
    }
  }
  for (const delimiter of delimiters) errors.push({ offset: delimiter.offset, reason: 'Unclosed source delimiter.' });
  return { text: chars.join(''), errors };
}

function lineAt(source, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (source[index] === '\n') line += 1;
  return line;
}

function matchesFor(check, file, language) {
  if (check.guide === 'groovy' && !/\.gradle(?:\.groovy)?$/i.test(file.path)) return [];
  const masked = maskSource(file.source, language);
  if (masked.errors.length) return { errors: masked.errors };
  const pattern = check.linePattern ?? check.pattern; pattern.lastIndex = 0;
  const matches = [];
  for (const match of masked.text.matchAll(pattern)) {
    if (check.guide === 'objective-c' && /\bcopy\b/i.test(match[1] ?? '')) continue;
    matches.push({ line: lineAt(file.source, match.index) });
  }
  return { matches };
}

function analyzeCheck(check, { files }) {
  const findings = []; const abstentions = [];
  const perFileApplicability = files.map((file) => {
    if (file.language !== check.guide) return { path: file.path, applicable: false, reason: `Language ${file.language ?? 'unknown'} is outside this guide rule.` };
    const result = matchesFor(check, file, file.language);
    if (Array.isArray(result)) return { path: file.path, applicable: false, reason: 'This check is limited to Gradle build scripts.' };
    if (result.errors?.length) {
      const error = result.errors[0]; const line = lineAt(file.source, error.offset);
      abstentions.push({ path: file.path, line, reason: error.reason });
      return { path: file.path, applicable: false, reason: `Abstained because source masking was incomplete: ${error.reason}` };
    }
    for (const item of result.matches) findings.push({ ruleId: check.id, path: file.path, line: item.line, reason: check.reason,
      evidence: `Recognized the guide-specific ${check.id} syntax after masking comments and string literals.`, correction: check.correction });
    return { path: file.path, applicable: true, reason: 'The source uses the guide language and comments and literals were masked before matching.' };
  });
  const applicable = perFileApplicability.some((item) => item.applicable);
  return { applicable, reason: applicable ? `Checked ${check.guide} source for one bounded guide recommendation.` : `No supported ${check.guide} source was available for this check.`, findings, abstentions, perFileApplicability };
}

export default function createRulePack({ helpers } = {}) {
  if (!helpers || typeof helpers.sourceFacts !== 'function') throw new TypeError('Managed guide rules require the shared audit helpers.');
  return { id: 'guide-managed', version: '1.0.0', title: 'Managed language guide checks', capabilities: CAPABILITIES,
    rules: CHECKS.map((check) => ({ id: check.id, title: check.title, severity: 'advisory', languages: [check.guide], guide: check.guide,
      reference: `skills/coding/languages/${check.guide}.md#${check.reference.toLowerCase()}`,
      analyze(context) { return analyzeCheck(check, context); } })),
  };
}
