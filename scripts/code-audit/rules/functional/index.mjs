const GUIDES = [
  { slug: 'haskell', id: 'avoid-partial-functions', title: 'Review partial Haskell operations', heading: 'Safety', expression: /\b(?:head|fromJust|unsafePerformIO)\b|!!/g, reason: 'A known partial operation or unsafe effect escape is referenced.', correction: 'Use total pattern matching or Maybe/Either for partial results; keep effects explicit and avoid unsafePerformIO.' },
  { slug: 'fsharp', id: 'review-shared-mutation', title: 'Review mutable F# state', heading: 'Safety', expression: /\bmutable\b|\bref\s*\(/g, reason: 'Mutable state is declared or allocated and may need an ownership review.', correction: 'Keep mutation local where practical; synchronize mutable state shared across threads.' },
  { slug: 'ocaml', id: 'avoid-obj-magic', title: 'Review OCaml type-system escape', heading: 'Safety', expression: /\bObj\s*\.\s*magic\b/g, reason: 'Obj.magic bypasses OCaml type checking.', correction: 'Represent the case with a variant, result, or a typed module boundary.' },
  { slug: 'elm', id: 'remove-elm-debug', title: 'Review Elm debug calls', heading: 'Safety', expression: /\bDebug\s*\.\s*(?:log|todo|toString)\b/g, reason: 'An Elm Debug function remains in source and blocks optimized production builds.', correction: 'Remove the debug call or replace it with normal application behavior.' },
  { slug: 'beam', id: 'review-unsafe-term-conversion', title: 'Review unsafe BEAM conversions', heading: 'Safety', expression: /\b(?:String\s*\.\s*to_atom|list_to_atom|binary_to_term)\s*\(/g, reason: 'A BEAM conversion can create atoms from input or decode an external term.', correction: 'Keep untrusted values as strings, use existing atoms, and decode external terms only with an explicit safe option.' },
  { slug: 'clojure', id: 'avoid-code-reading-api', title: 'Review Clojure code-reading API', heading: 'Safety', scope: 'Reports qualified clojure.core calls and unqualified calls only when no other read-string binding or reference appears in the same file; namespace bindings across files are not modeled.', expression: /\(\s*clojure\s*\.\s*core\s*\/\s*read-string\b/g, reason: 'clojure.core/read-string can read forms as code.', correction: 'Use clojure.edn/read-string when the input is data.' },
  { slug: 'lisp-family', id: 'review-reader-evaluation', title: 'Review Lisp reader evaluation', heading: 'Safety', expression: /#\./g, reason: 'The Common Lisp reader-evaluation marker can execute a form while reading.', correction: 'Remove reader evaluation from source or disable *read-eval* when reading untrusted input.' },
  { slug: 'prolog', id: 'review-dynamic-database-updates', title: 'Review Prolog dynamic updates', heading: 'Safety', expression: /\b(?:assert|asserta|assertz|retract|retractall)\s*\(/g, reason: 'A dynamic database update introduces hidden shared program state.', correction: 'Pass state as predicate arguments where practical, and isolate intentional database updates.' },
];
function capability(status, reason) { return Object.freeze({ status, reason }); }
function makeCapabilities(slug) {
  return Object.freeze({
    class: capability('not-applicable', `${slug} guidance is functional-first and does not prescribe class structure by default.`),
    interface: capability('unsupported', 'This lexical check does not establish public interface quality or consumer substitution.'),
    inheritance: capability('not-applicable', `${slug} guidance does not prescribe inheritance as a default design.`),
    standards: capability('partial', 'One guide-specific safety signal is checked in lexically visible source; semantic analysis is unavailable.'),
    dependencies: capability('unsupported', 'The source record has no verified dependency model for this language.'),
  });
}
export const guideCapabilities = Object.freeze(Object.fromEntries(GUIDES.map(({ slug }) => [slug, makeCapabilities(slug)])));
const commentRules = {
  haskell: { line: ['--'], block: ['{-', '-}', true] }, fsharp: { line: ['//'], block: ['(*', '*)', true] },
  ocaml: { line: [], block: ['(*', '*)', true] }, elm: { line: ['--'], block: ['{-', '-}', true] },
  beam: { line: ['#', '%', '//'], block: null }, clojure: { line: [';'], block: null },
  'lisp-family': { line: [';'], block: ['#|', '|#', true] }, prolog: { line: ['%'], block: ['/*', '*/', false] },
};
function maskClojureQuotedForm(source, quoteIndex, blank) {
  let index = quoteIndex;
  blank(index); index += 1;
  while (index < source.length && /\s/.test(source[index])) index += 1;
  const opener = source[index];
  const closers = { '(': ')', '[': ']', '{': '}' };
  if (!closers[opener]) {
    while (index < source.length && !/[\s()[\]{};"']/.test(source[index])) { blank(index); index += 1; }
    return { next: index, error: null };
  }
  const stack = [closers[opener]];
  blank(index); index += 1;
  while (index < source.length && stack.length) {
    if (source[index] === '\\') {
      blank(index); index += 1;
      if (index < source.length) { blank(index); index += 1; }
      while (index < source.length && !/[\s()[\]{};"']/.test(source[index])) { blank(index); index += 1; }
      continue;
    }
    if (source[index] === ';') {
      while (index < source.length && source[index] !== '\n') { blank(index); index += 1; }
      continue;
    }
    if (source[index] === '"') {
      const start = index; blank(index); index += 1; let closed = false;
      while (index < source.length) {
        const current = source[index]; blank(index); index += 1;
        if (current === '\\' && index < source.length) { blank(index); index += 1; continue; }
        if (current === '"') { closed = true; break; }
      }
      if (!closed) return { next: index, error: { offset: start, reason: 'Unterminated string inside a quoted Clojure form; guide check abstained.' } };
      continue;
    }
    if (Object.hasOwn(closers, source[index])) stack.push(closers[source[index]]);
    else if ([')', ']', '}'].includes(source[index])) {
      if (stack.at(-1) !== source[index]) return { next: index, error: { offset: index, reason: 'Mismatched delimiter in a quoted Clojure form; guide check abstained.' } };
      stack.pop();
    }
    blank(index); index += 1;
  }
  return stack.length ? { next: index, error: { offset: quoteIndex, reason: 'Unclosed delimiter in a quoted Clojure form; guide check abstained.' } } : { next: index, error: null };
}
function languageConfig(slug, path) {
  if (slug !== 'beam') return commentRules[slug];
  const extension = path.toLowerCase().split('.').at(-1);
  if (['erl', 'hrl'].includes(extension)) return { line: ['%'], block: null };
  if (['ex', 'exs'].includes(extension)) return { line: ['#'], block: null };
  if (extension === 'gleam') return { line: ['//'], block: null };
  return null;
}
function maskSource(source, slug, path) {
  const visible = source.split(''); const errors = []; const config = languageConfig(slug, path);
  if (!config) return { code: visible.join(''), errors: [{ offset: 0, reason: 'Unrecognized source extension for the BEAM dialect; guide check abstained.' }] };
  const blank = (index) => { if (source[index] !== '\n' && source[index] !== '\r') visible[index] = ' '; };
  let index = 0;
  while (index < source.length) {
    const lineMarker = config.line.find((marker) => source.startsWith(marker, index)
      && !(marker === '--' && /[!#$%&*+./<=>?@\\^|~:-]/.test(source[index + marker.length] ?? '')));
    if (lineMarker) { while (index < source.length && source[index] !== '\n') { blank(index); index += 1; } continue; }
    const [blockStart, blockEnd, nested] = config.block ?? [];
    if (blockStart && source.startsWith(blockStart, index)) {
      const start = index; let depth = 1;
      for (let offset = 0; offset < blockStart.length; offset += 1) blank(index + offset);
      index += blockStart.length;
      while (index < source.length && depth > 0) {
        if (nested && source.startsWith(blockStart, index)) {
          depth += 1; for (let offset = 0; offset < blockStart.length; offset += 1) blank(index + offset);
          index += blockStart.length; continue;
        }
        if (source.startsWith(blockEnd, index)) {
          depth -= 1; for (let offset = 0; offset < blockEnd.length; offset += 1) blank(index + offset);
          index += blockEnd.length; continue;
        }
        blank(index); index += 1;
      }
      if (depth > 0) errors.push({ offset: start, reason: 'Unterminated block comment; guide check abstained.' });
      continue;
    }
    if (slug === 'ocaml' && source[index] === '{') {
      const quotedStart = source.slice(index).match(/^\{([A-Za-z0-9_]*)\|/);
      if (quotedStart) {
        const start = index;
        const closing = `|${quotedStart[1]}}`;
        const end = source.indexOf(closing, index + quotedStart[0].length);
        if (end < 0) errors.push({ offset: start, reason: 'Unterminated OCaml quoted string; guide check abstained.' });
        const limit = end < 0 ? source.length : end + closing.length;
        while (index < limit) { blank(index); index += 1; }
        continue;
      }
    }
    if (slug === 'clojure' && source[index] === '\\') {
      blank(index); index += 1;
      if (index < source.length) { blank(index); index += 1; }
      while (index < source.length && !/[\s()[\]{};"']/.test(source[index])) { blank(index); index += 1; }
      continue;
    }
    const quote = source[index];
    if (slug === 'clojure' && quote === "'" && (index === 0 || /[\s([{,]/.test(source[index - 1]) || source[index - 1] === '#')) {
      const quoted = maskClojureQuotedForm(source, index, blank);
      if (quoted.error) errors.push(quoted.error);
      index = Math.max(quoted.next, index + 1);
      continue;
    }
    const identifierApostrophe = quote === "'" && (/[\p{L}\p{N}_]/u.test(source[index - 1] ?? '') || /[\p{L}_]/u.test(source[index + 1] ?? '') && !source.slice(index + 1, source.indexOf('\n', index) < 0 ? source.length : source.indexOf('\n', index)).includes("'"));
    if ((quote === '"' || (quote === "'" && slug !== 'lisp-family')) && !identifierApostrophe) {
      const start = index; let closed = false; blank(index); index += 1;
      while (index < source.length && source[index] !== '\n') {
        const current = source[index]; blank(index); index += 1;
        if (current === '\\' && index < source.length) { blank(index); index += 1; continue; }
        if (current === quote) { closed = true; break; }
      }
      if (!closed) errors.push({ offset: start, reason: 'Unterminated string or character literal; guide check abstained.' });
      continue;
    }
    index += 1;
  }
  if (slug === 'clojure') {
    const stack = [];
    const closingFor = { '(': ')', '[': ']', '{': '}' };
    for (let offset = 0; offset < visible.length; offset += 1) {
      const current = visible[offset];
      if (Object.hasOwn(closingFor, current)) stack.push({ expected: closingFor[current], offset });
      else if ([')', ']', '}'].includes(current)) {
        if (stack.at(-1)?.expected !== current) errors.push({ offset, reason: 'Mismatched Clojure delimiter; guide check abstained.' });
        else stack.pop();
      }
    }
    for (const delimiter of stack) errors.push({ offset: delimiter.offset, reason: 'Unclosed Clojure delimiter; guide check abstained.' });
  }
  return { code: visible.join(''), errors };
}
function lineAt(source, offset) { let line = 1; for (let index = 0; index < offset; index += 1) if (source[index] === '\n') line += 1; return line; }
function clojureUnqualifiedCalls(code) {
  const calls = [...code.matchAll(/\(\s*read-string\b/g)].map((match) => ({ index: match.index + match[0].indexOf('read-string'), ruleId: 'avoid-code-reading-api', text: 'read-string' }));
  if (!calls.length) return { calls, ambiguous: false };
  const callOffsets = new Set(calls.map(({ index }) => index));
  const ambiguous = [...code.matchAll(/\bread-string\b/g)].some((match) => {
    const before = code[match.index - 1] ?? '';
    const after = code[match.index + match[0].length] ?? '';
    return before !== '/' && before !== '.' && after !== '/' && !callOffsets.has(match.index);
  });
  return { calls, ambiguous };
}
function matchesFor(rule, code, path) {
  if (rule.slug === 'lisp-family' && !['lisp', 'lsp', 'cl'].includes(path.toLowerCase().split('.').at(-1))) return [];
  const matches = [...code.matchAll(rule.expression)].filter((match) => {
    if (rule.slug !== 'beam' || !match[0].startsWith('binary_to_term')) return true;
    const open = code.indexOf('(', match.index);
    let depth = 0;
    for (let index = open; index < code.length; index += 1) {
      if (code[index] === '(') depth += 1;
      if (code[index] === ')') depth -= 1;
      if (depth === 0) return !/\bsafe\b/.test(code.slice(open + 1, index));
    }
    return true;
  });
  if (rule.slug === 'clojure') matches.push(...clojureUnqualifiedCalls(code).calls);
  return matches;
}
function outcomeFor(rule, { files }) {
  const findings = []; const abstentions = [];
  const perFileApplicability = files.map((file) => {
    if (file.language !== rule.slug) return { path: file.path, applicable: false, reason: `Language ${file.language ?? 'unknown'} is outside this rule's declared language.` };
    const masked = maskSource(file.source, rule.slug, file.path);
    if (masked.errors.length) {
      for (const error of masked.errors) abstentions.push({ path: file.path, line: lineAt(file.source, error.offset), reason: error.reason });
      return { path: file.path, applicable: false, reason: 'Abstained because comments or literals could not be bounded safely.' };
    }
    if (rule.slug === 'clojure' && clojureUnqualifiedCalls(masked.code).ambiguous) {
      abstentions.push({ path: file.path, reason: 'Unqualified read-string binding is ambiguous because the name is declared or referenced elsewhere in this file.' });
      return { path: file.path, applicable: false, reason: 'Abstained because an unqualified Clojure read-string call may be shadowed or rebound.' };
    }
    for (const match of matchesFor(rule, masked.code, file.path)) findings.push({ ruleId: rule.id, path: file.path, line: lineAt(file.source, match.index),
      reason: rule.reason, evidence: `Recognized a guide-specific token pattern in lexically visible ${rule.slug} source; comments and quoted literals are excluded.${rule.scope ? ` ${rule.scope}` : ''}`, correction: rule.correction });
    return { path: file.path, applicable: true, reason: 'Lexically bounded source for the declared guide language was checked.' };
  });
  const applicable = perFileApplicability.some((item) => item.applicable);
  return { applicable, reason: applicable ? 'Guide-specific lexical check completed for supported source records.' : 'Abstained: no supported, lexically bounded source record was available.', findings, abstentions, perFileApplicability };
}
export default function createRulePack() {
  const rules = GUIDES.map((guide) => ({ id: guide.id, title: guide.title, severity: 'advisory', guide: guide.slug, reference: guide.heading, ...(guide.scope ? { scope: guide.scope } : {}),
    languages: [guide.slug], analyze(context) { return outcomeFor(guide, context); } }));
  return { id: 'guide-functional', version: '1.0.0', title: 'Functional language guides', capabilities: makeCapabilities('functional-language'), rules };
}
