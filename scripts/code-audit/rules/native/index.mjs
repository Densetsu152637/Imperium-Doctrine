const CAPABILITIES = Object.freeze({
  class: { status: 'unsupported', reason: 'These checks inspect source patterns only and do not infer class or type structure.' },
  interface: { status: 'unsupported', reason: 'Consumer seams and interface behavior require language parsers and type information.' },
  inheritance: { status: 'unsupported', reason: 'Subtype behavior cannot be established from bounded lexical evidence.' },
  standards: { status: 'partial', reason: 'One guide-specific source convention is checked per language after conservative comment and literal masking.' },
  dependencies: { status: 'unsupported', reason: 'Native dependency manifests and semantic import resolution are outside this source-only pack.' },
});

export const guideCapabilities = Object.freeze(Object.fromEntries(['blood', 'go', 'crystal', 'julia', 'r', 'matlab-octave', 'fortran', 'cobol'].map((guide) => [guide, CAPABILITIES])));

const specs = [
  { guide: 'blood', language: 'blood', reference: 'Safety', pattern: /\b(?:crypto|tls)\.[A-Za-z_][\w.]*/gi, evidence: 'A crypto or TLS namespace member reference appears outside comments and literals.', reason: 'A Blood crypto or TLS library reference is present; the guide says these libraries are unaudited and unsuitable for production paths.', correction: 'Keep this dependency out of production paths and use a reviewed implementation after a separate security assessment.' },
  { guide: 'go', language: 'go', reference: 'Conventions', pattern: /(?:^|[,=(]\s*)_\s*(?:,\s*\w+)?\s*:?=\s*[^\n;]+/g, evidence: 'An assignment target uses the blank identifier outside comments and literals.', reason: 'An assignment visibly discards a result; if this is an error result, failure handling may be lost.', correction: 'Bind and handle the error result explicitly; retain `_` only for a deliberately unused non-error value.' },
  { guide: 'crystal', language: 'crystal', reference: 'Safety', pattern: /\b(?:not_nil!|\.as\s*\()/g, evidence: 'A forced nil assertion or cast appears outside comments and literals.', reason: 'A forced nil assertion or cast can raise at runtime without a preceding visible guard.', correction: 'Prefer an explicit nil/type check or a safe conversion, and handle the absent or mismatched value.' },
  { guide: 'julia', language: 'julia', reference: 'Safety', pattern: /@inbounds\b/g, evidence: 'The bounds-check suppression macro appears outside comments and literals.', reason: 'Bounds checks are disabled in this region, and lexical evidence cannot prove the indices are valid.', correction: 'Remove the annotation unless a nearby invariant or validated index establishes every access is in bounds.' },
  { guide: 'r', language: 'r', reference: 'Safety', pattern: /\b1\s*:\s*length\s*\(/g, evidence: 'A one-based range whose upper bound is a length call appears outside comments and literals.', reason: 'The `1:length(x)` range is unsafe for empty vectors in R.', correction: 'Use `seq_along(x)` so the iteration is empty when the input has no elements.' },
  { guide: 'matlab-octave', language: 'matlab-octave', reference: 'Safety', pattern: /\b(?:eval|evalin|assignin)\s*\(/gi, evidence: 'A dynamic evaluation or workspace assignment call appears outside comments and literals.', reason: 'Dynamic evaluation or workspace assignment hides data flow and can execute constructed code.', correction: 'Pass values through ordinary function arguments and return values instead of evaluating or assigning workspace text.' },
  { guide: 'fortran', language: 'fortran', reference: 'Conventions', pattern: /\b(?:real|integer|complex|logical|character)\s*\*\s*\d+\b/gi, evidence: 'A numeric star-size type declaration appears outside comments and literals.', reason: 'A legacy star-size type declaration bypasses the guide’s portable kind selection.', correction: 'Use a kind from `iso_fortran_env`, such as `real64` or `int32`, and make the intended precision explicit.' },
  { guide: 'cobol', language: 'cobol', reference: 'Conventions', pattern: /^\s*GO\s+TO\s+(?!EXIT\b)[A-Z0-9-]+/gim, evidence: 'A GO TO statement targets a non-EXIT paragraph outside comments and literals.', reason: 'A direct `GO TO` is visible and does not target an exit paragraph.', correction: 'Express the branch with `PERFORM`, `EVALUATE`, or a scope-terminated conditional; retain only shop-approved exit transfers.' },
];

function maskSource(source, language) {
  const chars = source.split('');
  const lineComment = language === 'r' ? '#' : language === 'matlab-octave' ? '%' : language === 'fortran' ? '!' : language === 'cobol' ? '*>' : ['go', 'crystal', 'blood'].includes(language) ? '//' : '#';
  const blockPairs = language === 'go' ? [['/*', '*/']] : language === 'julia' ? [['#=', '=#']] : language === 'matlab-octave' ? [['%{', '%}']] : [];
  let quote = ''; let multiQuote = ''; let quoteMalformed = false; let blockEnd = '';
  const starts = [0];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (c === '\n') { starts.push(i + 1); if (quote && !multiQuote) { quote = ''; quoteMalformed = true; } continue; }
    if (blockEnd) {
      if (source.startsWith(blockEnd, i)) { for (let j = 0; j < blockEnd.length; j += 1) chars[i + j] = ' '; i += blockEnd.length - 1; blockEnd = ''; } else chars[i] = ' ';
      continue;
    }
    if (quote) {
      chars[i] = ' ';
      if (c === '\\' && i + 1 < chars.length && chars[i + 1] !== '\n') chars[++i] = ' ';
      else if (c === quote) quote = '';
      continue;
    }
    if (multiQuote) {
      if (source.startsWith(multiQuote, i)) {
        for (let j = 0; j < multiQuote.length; j += 1) chars[i + j] = ' ';
        i += multiQuote.length - 1;
        multiQuote = '';
      } else {
        chars[i] = ' ';
        if (language === 'julia' && c === '\\' && i + 1 < chars.length) chars[++i] = ' ';
      }
      continue;
    }
    const block = blockPairs.find(([begin]) => source.startsWith(begin, i));
    if (block) { for (let j = 0; j < block[0].length; j += 1) chars[i + j] = ' '; i += block[0].length - 1; blockEnd = block[1]; continue; }
    if (source.startsWith(lineComment, i)) { while (i < chars.length && chars[i] !== '\n') chars[i++] = ' '; i -= 1; continue; }
    if (language === 'julia' && source.startsWith('"""', i)) { multiQuote = '"""'; for (let j = 0; j < 3; j += 1) chars[i + j] = ' '; i += 2; continue; }
    if (language === 'go' && c === '`') { multiQuote = '`'; chars[i] = ' '; continue; }
    if (c === '"' || c === "'" || (language === 'julia' && c === '`')) { quote = c; chars[i] = ' '; }
  }
  return { text: chars.join(''), malformed: Boolean(blockEnd || quote || multiQuote || quoteMalformed), lineAt(offset) { let index = starts.length - 1; while (index > 0 && starts[index] > offset) index -= 1; return index + 1; } };
}

function createRule(spec) {
  return {
    id: `guide-${spec.guide}`, title: `Review ${spec.guide} guide convention`, severity: 'advisory', languages: [spec.language], guide: spec.guide, reference: spec.reference,
    analyze({ files }) {
      const findings = []; const abstentions = []; const perFileApplicability = [];
      for (const file of files) {
        if (file.language !== spec.language) { perFileApplicability.push({ path: file.path, applicable: false, reason: `Language ${file.language ?? 'unknown'} is outside this rule.` }); continue; }
        const masked = maskSource(file.source, spec.language);
        if (masked.malformed) {
          abstentions.push({ path: file.path, reason: 'An unterminated quoted literal or block comment makes this lexical check uncertain.' });
          perFileApplicability.push({ path: file.path, applicable: false, reason: 'Abstained because lexical masking is incomplete.' });
          continue;
        }
        perFileApplicability.push({ path: file.path, applicable: true, reason: `Checked the ${spec.reference.toLowerCase()} convention in masked ${spec.language} source.` });
        spec.pattern.lastIndex = 0;
        for (const match of masked.text.matchAll(spec.pattern)) findings.push({ ruleId: `guide-${spec.guide}`, path: file.path, line: masked.lineAt(match.index), reason: spec.reason, evidence: `${spec.evidence} Source evidence is limited to lexical form; surrounding semantics are not inferred.`, correction: spec.correction });
      }
      const applicable = perFileApplicability.some((item) => item.applicable);
      return { applicable, reason: applicable ? `Applied the ${spec.guide} source convention check where lexical evidence was available.` : 'Abstained: no supported, lexically complete source was available.', findings, abstentions, perFileApplicability };
    },
  };
}

export default function createRulePack() {
  return { id: 'guide-native', version: '1.0.0', title: 'Native language guide checks', capabilities: CAPABILITIES, rules: specs.map(createRule) };
}
