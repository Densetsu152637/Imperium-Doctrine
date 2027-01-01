import { finding, unsupportedSyntax } from '../../core/evidence.mjs';
import { tokenize } from '../../core/lexer.mjs';

const cap = (status, reason) => ({ status, reason });
export const guideCapabilities = {
  react: caps(cap('not-applicable', 'Function components and hooks are not class structures.'), cap('unsupported', 'Props and consumers are not type-checked.'), cap('not-applicable', 'Component inheritance is not a React design signal.'), cap('partial', 'JSX and TSX effect callback tokens are checked; lifecycle and dependencies are not modeled.'), cap('unsupported', 'Package and component dependencies are not resolved.')),
  css: caps(cap('not-applicable', 'CSS selectors are not object classes.'), cap('unsupported', 'Style ownership across components is not modeled.'), cap('not-applicable', 'CSS inheritance is not class inheritance.'), cap('partial', 'Comments and strings are excluded when checking override markers; cascade intent is unknown.'), cap('unsupported', 'Stylesheet imports and build composition are not resolved.')),
  html: caps(cap('not-applicable', 'HTML elements do not define object classes.'), cap('unsupported', 'Template and runtime contracts are not modeled.'), cap('not-applicable', 'Markup has no class inheritance contract.'), cap('partial', 'New-context anchor isolation is checked; template and browser behavior are unknown.'), cap('unsupported', 'Referenced assets and imports are not resolved.')),
  sql: caps(cap('not-applicable', 'SQL is declarative and set-based.'), cap('unsupported', 'Schema and caller contracts are unavailable.'), cap('not-applicable', 'SQL has no class inheritance.'), cap('partial', 'Explicit SELECT star projections are detected without dialect or schema expansion.'), cap('unsupported', 'Schema, views and migration dependencies are not loaded.')),
  solidity: caps(cap('not-applicable', 'Contracts are not analyzed as object classes.'), cap('unsupported', 'Authorization and call graphs are not proven.'), cap('partial', 'Inheritance syntax is visible but substitutability is not checked.'), cap('partial', 'Authorization-shaped tx.origin conditions are flagged; control flow is not modeled.'), cap('unsupported', 'Libraries and deployed compiler behavior are not resolved.')),
  'godot-scene': caps(cap('not-applicable', 'Nodes and resources are not object-class findings.'), cap('partial', 'Signal calls are visible within one script; scene-authored connections are unavailable.'), cap('unsupported', 'Inherited scene overrides and runtime node types are not inspected.'), cap('partial', 'Connections without a visible disconnect are flagged; lifecycle behavior is unverified.'), cap('unsupported', 'Scene trees and engine runtime are not loaded.')),
  webassembly: caps(cap('not-applicable', 'WebAssembly exports are module boundaries, not classes.'), cap('partial', 'Text-format exports are counted; binary modules and host bindings are not inspected.'), cap('not-applicable', 'WebAssembly has no class inheritance.'), cap('partial', 'Text-format modules with many exports are flagged for boundary review; cost needs profiling.'), cap('unsupported', 'Imports, source-language bindings and runtime capabilities are not resolved.')),
};
function caps(classCap, interfaceCap, inheritance, standards, dependencies) { return { class: classCap, interface: interfaceCap, inheritance, standards, dependencies }; }
function aggregateCapabilities(byGuide) {
  return Object.fromEntries(['class', 'interface', 'inheritance', 'standards', 'dependencies'].map((key) => {
    const entries = Object.values(byGuide).map((entry) => entry[key]);
    const statuses = new Set(entries.map((entry) => entry.status));
    const status = statuses.size === 1 ? entries[0].status : entries.some((entry) => ['supported', 'partial'].includes(entry.status)) ? 'partial' : 'unsupported';
    return [key, cap(status, 'Aggregate of ' + entries.length + ' guide-specific capability records; see guideCapabilities for each source and reason.')];
  }));
}
const info = {
  react: ['no-async-effect-callback', 'Effects', ['javascript-family']], css: ['review-important', 'Conventions', ['css']], html: ['noopener-for-blank-target', 'Safety', ['html']], sql: ['review-select-star', 'Conventions', ['sql']], solidity: ['avoid-tx-origin-auth', 'Safety', ['solidity']], 'godot-scene': ['disconnect-signal-subscriptions', 'Godot scene contracts', ['godot-scene']], webassembly: ['review-export-surface', 'Conventions', ['webassembly']],
};

function lineAt(text, offset) { return text.slice(0, offset).split('\n').length; }
function ext(file) { return file.path.toLowerCase().split('.').at(-1); }
function mask(source, kind) {
  const out = [...source]; let i = 0; let quote = '';
  while (i < source.length) {
    if (quote) { const c = source[i]; if (c === '\\') { out[i++] = ' '; if (i < source.length && source[i] !== '\n') out[i] = ' '; i += 1; } else if (c === quote) { out[i++] = ' '; quote = ''; } else { if (c !== '\n') out[i] = ' '; i += 1; } continue; }
    const line = kind === 'sql' && source.startsWith('--', i);
    const hashLine = kind === 'gd' && source[i] === '#';
    const htmlComment = kind === 'html' && source.startsWith('<!--', i);
    const block = ['css', 'html', 'sql'].includes(kind) && source.startsWith('/*', i);
    const slash = ['solidity', 'gd', 'wat'].includes(kind) && source.startsWith('//', i);
    if (line || hashLine || block || slash || htmlComment) { const end = line || hashLine || slash ? source.indexOf('\n', i) : htmlComment ? source.indexOf('-->', i) : source.indexOf('*/', i); const stop = end < 0 ? source.length : line || hashLine || slash ? end : end + (htmlComment ? 3 : 2); for (let j = i; j < stop; j += 1) if (out[j] !== '\n') out[j] = ' '; i = stop; continue; }
    if (["'", '"'].includes(source[i]) || kind === 'wat' && source[i] === '`') { quote = source[i]; out[i++] = ' '; continue; }
    i += 1;
  }
  return out.join('');
}
function detect(slug, file) {
  const source = file.source;
  const lexicalProblem = sourceProblem(slug, source);
  if (lexicalProblem) return { malformed: lexicalProblem };
  if (slug === 'react') {
    if (!['jsx', 'tsx'].includes(ext(file))) return { skip: 'React checks are restricted to JSX and TSX paths.' };
    const lex = tokenize(source); if (lex.errors.length) return { error: lex.errors[0] };
    const ts = lex.tokens;
    for (let i = 0; i + 2 < ts.length; i += 1) if (ts[i].value === 'useEffect' && ts[i + 1].value === '(' && (ts[i + 2].value === 'async' || ts[i + 2].value === 'function' && ts[i + 3]?.value === 'async')) return { offset: ts[i].start, evidence: 'Effect callback begins with async syntax.' };
    return {};
  }
  if (slug === 'css') { const m = /!\s*important\b/i.exec(mask(source, 'css')); return m ? { offset: m.index, evidence: 'A declaration uses the important override marker.' } : {}; }
  if (slug === 'html') {
    const clean = mask(source, 'html'); const tags = /<a\b[^>]*>/gi; let m;
    while ((m = tags.exec(clean))) { const raw = source.slice(m.index, m.index + m[0].length); if (!/\btarget\s*=\s*(?:"_blank"|'_blank'|_blank)(?=\s|\/?>)/i.test(raw)) continue; const rel = raw.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i); const values = (rel?.[1] ?? rel?.[2] ?? '').toLowerCase().split(/\s+/); if (!values.includes('noopener') || !values.includes('noreferrer')) return { offset: m.index, evidence: 'An anchor opens a new browsing context without both rel isolation tokens.' }; }
    return /<a\b[^>]*$/i.test(clean) ? { malformed: 'An anchor start tag is incomplete.' } : {};
  }
  if (slug === 'sql') { const m = /\bselect\s+(?:distinct\s+)?\*/i.exec(mask(source, 'sql')); return m ? { offset: m.index, evidence: 'A SELECT projection requests every column with a star.' } : {}; }
  if (slug === 'solidity') { const m = /\b(?:require|if)\s*\([^;{}\n]{0,240}\btx\s*\.\s*origin\b/i.exec(mask(source, 'solidity')); return m ? { offset: m.index, evidence: 'A require or if condition references tx.origin.' } : {}; }
  if (slug === 'godot-scene') {
    const clean = mask(source, 'gd'); const connects = [...clean.matchAll(/\b((?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*)\.connect\s*\(\s*([A-Za-z_]\w*)\s*\)/g)];
    if ([...clean.matchAll(/\bconnect\s*\(/g)].length !== connects.length) return { unsupported: 'Signal owner or callable syntax is outside the simple same-script matcher.', offset: clean.search(/\bconnect\s*\(/) };
    const disconnects = [...clean.matchAll(/\b((?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*)\.disconnect\s*\(\s*([A-Za-z_]\w*)\s*\)/g)];
    for (const match of connects) if (!disconnects.some((disconnect) => disconnect[1] === match[1] && disconnect[2] === match[2])) return { offset: match.index, evidence: `Signal ${match[1]} connects callable ${match[2]} without a matching disconnect in this script.` };
    if ([...clean.matchAll(/\bdisconnect\s*\(/g)].length !== disconnects.length) return { unsupported: 'Disconnect owner or callable syntax is outside the simple same-script matcher.', offset: clean.search(/\bdisconnect\s*\(/) };
    return {};
  }
  const clean = mask(source, 'wat'); const exports = [...clean.matchAll(/\(\s*export\b/g)]; return exports.length > 12 ? { offset: exports[12].index, evidence: `Text-format module declares ${exports.length} exports; the guide recommends a small coarse-grained boundary.` } : {};
}
function sourceProblem(slug, source) {
  if (slug === 'css' && source.includes('/*') && source.lastIndexOf('/*') > source.lastIndexOf('*/')) return 'Unterminated CSS comment.';
  if (slug === 'sql' && hasUnterminatedBlockComment(source)) return 'Unterminated SQL block comment.';
  if (slug === 'sql' && hasUnterminatedString(source, 'sql')) return 'Unterminated SQL string literal.';
  if (slug === 'godot-scene' && hasUnterminatedString(source, 'gd')) return 'Unterminated GDScript string literal.';
  if (slug === 'solidity' || slug === 'webassembly') {
    const clean = mask(source, slug === 'solidity' ? 'solidity' : 'wat'); const open = slug === 'solidity' ? '(' : '('; let depth = 0;
    for (const c of clean) { if (c === open) depth += 1; else if (c === ')') depth -= 1; if (depth < 0) return 'Unexpected closing delimiter.'; }
    if (depth) return 'Unclosed delimiter.';
  }
  return '';
}
function hasUnterminatedBlockComment(source) {
  let quote = ''; let escaped = false; let lineComment = false;
  for (let i = 0; i < source.length; i += 1) {
    if (lineComment) { if (source[i] === '\n') lineComment = false; continue; }
    if (quote) { if (escaped) { escaped = false; continue; } if (source[i] === '\\') { escaped = true; continue; } if (source[i] === quote) quote = ''; continue; }
    if (source.startsWith('--', i)) { lineComment = true; i += 1; continue; }
    if (source[i] === "'" || source[i] === '"') { quote = source[i]; continue; }
    if (source.startsWith('/*', i)) { const end = source.indexOf('*/', i + 2); if (end < 0) return true; i = end + 1; }
  }
  return false;
}
function hasUnterminatedString(source, kind) {
  let quote = ''; let escaped = false;
  for (let i = 0; i < source.length; i += 1) {
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (source[i] === '\\') { escaped = true; continue; }
      if (source[i] === quote) quote = '';
      else if (source[i] === '\n' && kind === 'sql') return true;
      continue;
    }
    const lineComment = kind === 'sql' && source.startsWith('--', i) || kind === 'gd' && (source[i] === '#' || source.startsWith('//', i));
    if (lineComment) { const newline = source.indexOf('\n', i); if (newline < 0) return false; i = newline; continue; }
    if (kind === 'sql' && source.startsWith('/*', i)) { const end = source.indexOf('*/', i + 2); if (end < 0) return false; i = end + 1; continue; }
    if (source[i] === "'" || source[i] === '"') quote = source[i];
  }
  return Boolean(quote);
}
function correction(slug) { return { react: 'Keep the effect callback synchronous and handle work inside it with cleanup and stale-request guards.', css: 'Remove the override or document and scope a utility that must outrank normal declarations.', html: 'Add rel="noopener noreferrer" or avoid opening a new browsing context.', sql: 'Select only the columns this query consumes after checking the schema and dialect.', solidity: 'Authorize with msg.sender and explicit access control; review the full call path.', 'godot-scene': 'Disconnect the same callable as its owner leaves the tree, then verify re-entry and scene-authored connections.', webassembly: 'Review whether related operations can be grouped behind a smaller coarse-grained export surface.' }[slug]; }

export default function createRulePack({ helpers }) {
  const rules = Object.entries(info).map(([slug, [id, reference, ruleLanguages]]) => ({
    id, title: `Review ${slug} guide boundary`, severity: 'advisory', languages: ruleLanguages, guide: slug, reference,
    analyze({ files }) {
      const perFileApplicability = []; const findings = []; const abstentions = [];
      for (const file of files) {
        if (!ruleLanguages.includes(file.language)) { perFileApplicability.push({ path: file.path, applicable: false, reason: 'Language is outside this guide rule.' }); continue; }
        const result = detect(slug, file);
        if (result.skip) { perFileApplicability.push({ path: file.path, applicable: false, reason: result.skip }); continue; }
        if (result.error || result.malformed || result.unsupported) { const error = result.error ?? { reason: result.malformed ?? result.unsupported, line: 1 }; abstentions.push({ path: file.path, line: error.line ?? lineAt(file.source, result.offset ?? 0), reason: error.reason }); perFileApplicability.push({ path: file.path, applicable: false, reason: 'Required syntax evidence is malformed or unsupported.' }); continue; }
        perFileApplicability.push({ path: file.path, applicable: true, reason: 'Applicable source was scanned with a bounded textual rule.' });
        if (result.evidence) findings.push(finding({ ruleId: id, path: file.path, line: lineAt(file.source, result.offset), reason: result.evidence, evidence: result.evidence, correction: correction(slug) }));
      }
      const applicable = perFileApplicability.some((row) => row.applicable);
      return { applicable, reason: applicable ? 'Applicable source was scanned; findings are advisory and syntactic.' : 'Abstained: no supported and structurally usable source was available.', perFileApplicability, findings, abstentions };
    },
  }));
  // Each guide rule exposes its own capability facts; the pack-level matrix is the union used by discovery.
  const capabilities = aggregateCapabilities(guideCapabilities);
  return { id: 'guide-web', version: '1.0.0', title: 'Web language guide checks', capabilities, guideCapabilities, rules, helpers };
}
