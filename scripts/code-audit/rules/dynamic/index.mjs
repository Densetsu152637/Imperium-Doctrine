import { finding } from '../../core/evidence.mjs';

const GUIDE_RULES = [
  { guide: 'typescript-javascript', language: 'javascript-family', id: 'unsafe-dynamic-code-ts-js', heading: 'Safety', pattern: /\b(?:eval|Function)\s*\(/g, reason: 'Dynamic code construction can execute text as code.', correction: 'Keep values as data and use a bounded parser or explicit operation map.' },
  { guide: 'python', language: 'python', id: 'unsafe-dynamic-code-python', heading: 'Safety', pattern: /\b(?:eval|exec)\s*\(/g, reason: 'Dynamic evaluation can execute source text at runtime.', correction: 'Use a data parser or explicit operation map instead of evaluating input.' },
  { guide: 'ruby', language: 'ruby', id: 'unsafe-dynamic-code-ruby', heading: 'Safety', pattern: /\b(?:eval|instance_eval|class_eval|module_eval)\s*(?:\(|(?!\{)\S)/g, reason: 'Dynamic evaluation can execute source text at runtime.', correction: 'Use a fixed dispatch or a parser for the intended data format.' },
  { guide: 'perl', language: 'perl', id: 'unsafe-dynamic-code-perl', heading: 'Safety', pattern: /\beval(?:\s*\(\s*[^)]|\s+(?!\{)\S)/g, reason: 'String evaluation can execute source text at runtime.', correction: 'Use a fixed dispatch or a parser; reserve block eval for exception handling.' },
  { guide: 'php', language: 'php', id: 'unsafe-dynamic-code-php', heading: 'Safety', pattern: /\beval\s*\(|(?<![$\w>:])\bextract\s*\(/g, reason: 'Dynamic evaluation or variable extraction obscures the input boundary.', correction: 'Use explicit validated fields and a fixed operation map.' },
  { guide: 'lua', language: 'lua', id: 'unsafe-dynamic-code-lua', heading: 'Safety', pattern: /\b(?:load|string\.dump|loadstring)\s*\(/g, reason: 'Loading generated code can execute an untrusted chunk.', correction: 'Parse data and dispatch through fixed functions; sandbox any intentional loader.' },
  { guide: 'powershell', language: 'powershell', id: 'unsafe-dynamic-code-powershell', heading: 'Safety', pattern: /\bInvoke-Expression\b/gi, reason: 'Invoke-Expression interprets a string as PowerShell code.', correction: 'Pass an argument array to the intended command or use splatting.' },
  { guide: 'shell', language: 'shell', id: 'unsafe-dynamic-code-shell', heading: 'Safety', pattern: /(?:^|[;&|]\s*|\b)(?:eval)\s+(?=\S)/g, reason: 'eval reparses expanded text as shell syntax.', correction: 'Use a case dispatch or a Bash array for arguments instead of building command text.' },
];

export const guideCapabilities = Object.freeze(Object.fromEntries(GUIDE_RULES.map(({ guide }) => [guide, {
  class: { status: 'not-applicable', reason: 'The pack checks language safety guidance, not class design.' },
  interface: { status: 'unsupported', reason: 'Static lexical evidence does not establish consumer interfaces.' },
  inheritance: { status: 'unsupported', reason: 'Subtype behavior is not modeled.' },
  standards: { status: 'partial', reason: 'Eight focused safety patterns are checked without full parsing.' },
  dependencies: { status: 'unsupported', reason: 'Dependency resolution is outside this guide check.' },
}])));

function lineAt(source, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) if (source[i] === '\n') line += 1;
  return line;
}

function maskNonCode(source, language) {
  const chars = [...source];
  let quote = '';
  let escaped = false;
  let block = false;
  let lineComment = false;
  let triple = '';
  let luaLongEnd = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1] ?? '';
    if (luaLongEnd) {
      if (source.startsWith(luaLongEnd, i)) {
        for (let j = 0; j < luaLongEnd.length; j += 1) chars[i + j] = ' ';
        i += luaLongEnd.length - 1;
        luaLongEnd = '';
      } else if (ch !== '\n') chars[i] = ' ';
      continue;
    }
    if (triple) {
      if (source.startsWith(triple, i)) {
        for (let j = 0; j < triple.length; j += 1) chars[i + j] = ' ';
        i += triple.length - 1;
        triple = '';
      } else if (ch !== '\n') chars[i] = ' ';
      continue;
    }
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      else chars[i] = ' ';
      continue;
    }
    if (block) {
      if (ch === '*' && next === '/') { chars[i] = chars[i + 1] = ' '; i += 1; block = false; }
      else if (ch !== '\n') chars[i] = ' ';
      continue;
    }
    if (quote) {
      if (ch !== '\n') chars[i] = ' ';
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (language === 'lua' && ch === '[') {
      const opener = source.slice(i).match(/^\[(=*)\[/);
      if (opener) {
        luaLongEnd = `]${opener[1]}]`;
        for (let j = 0; j < opener[0].length; j += 1) chars[i + j] = ' ';
        i += opener[0].length - 1;
        continue;
      }
    }
    if (language === 'python' && (source.startsWith('"""', i) || source.startsWith("'''", i))) {
      triple = source.slice(i, i + 3);
      chars[i] = chars[i + 1] = chars[i + 2] = ' ';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || (language === 'shell' && ch === '`')) { quote = ch; chars[i] = ' '; continue; }
    if (language === 'php' && ch === '/' && next === '*') { chars[i] = chars[i + 1] = ' '; i += 1; block = true; continue; }
    if (((language === 'javascript-family' || language === 'php') && ch === '/' && next === '/') ||
        (['python', 'ruby', 'perl', 'php', 'lua', 'powershell', 'shell'].includes(language) && ch === '#') ||
        (language === 'lua' && ch === '-' && next === '-')) {
      lineComment = true;
      if (language === 'lua' && next === '-') i += 1;
      chars[i] = ' ';
    }
  }
  return { code: chars.join(''), uncertain: Boolean(quote || block || triple || luaLongEnd) };
}

function makeRule(config) {
  return {
    id: config.id, title: `Review ${config.guide} dynamic-code execution`, severity: 'advisory',
    languages: [config.language], guide: config.guide, reference: `skills/coding/languages/${config.guide}.md#${config.heading.toLowerCase()}`,
    analyze({ files, helpers }) {
      const findings = [];
      const abstentions = [];
      const perFileApplicability = files.map((file) => {
        if (file.language !== config.language) return { path: file.path, applicable: false, reason: 'Language is outside this guide rule.' };
        const { code, uncertain } = maskNonCode(file.source, config.language);
        const facts = config.language === 'javascript-family' ? helpers.sourceFacts(file) : null;
        const syntaxErrors = config.language === 'javascript-family' ? facts.errors : [];
        if (uncertain || syntaxErrors.length) {
          abstentions.push({ path: file.path, ...(syntaxErrors[0] ? { line: syntaxErrors[0].line } : {}), reason: 'Unterminated literal, comment, or unsupported syntax prevents a reliable token check.' });
          return { path: file.path, applicable: false, reason: 'Abstained because lexical structure is incomplete or unsupported.' };
        }
        const matches = config.language === 'javascript-family'
          ? facts.tokens.flatMap((token, index) => token.type === 'identifier' && ['eval', 'Function'].includes(token.value) && facts.tokens[index + 1]?.value === '(' ? [{ line: token.line }] : [])
          : [...code.matchAll(config.pattern)]
            .filter((match) => config.language !== 'php' || !/\bfunction\s*$/i.test(code.slice(code.lastIndexOf('\n', match.index) + 1, match.index)))
            .map((match) => ({ line: lineAt(file.source, match.index) }));
        for (const match of matches) {
          findings.push(finding({ ruleId: config.id, path: file.path, line: match.line, reason: config.reason,
            evidence: 'A recognized dynamic-code operation appears outside comments and quoted literals.', correction: config.correction }));
        }
        return { path: file.path, applicable: true, reason: 'Supported language source was checked with comments and quoted literals excluded.' };
      });
      const applicable = perFileApplicability.some(({ applicable: value }) => value);
      return { applicable, reason: applicable ? 'Applicable source was checked for the guide safety pattern.' : 'Abstained: no supported, lexically complete source was available.', perFileApplicability, findings, abstentions };
    },
  };
}

export default function createRulePack({ helpers } = {}) {
  return {
    id: 'guide-dynamic', version: '1.0.0', title: 'Dynamic language guide checks', capabilities: {
      class: { status: 'not-applicable', reason: 'The pack checks language safety guidance, not class design.' },
      interface: { status: 'unsupported', reason: 'Static lexical evidence does not establish consumer interfaces.' },
      inheritance: { status: 'unsupported', reason: 'Subtype behavior is not modeled.' },
      standards: { status: 'partial', reason: 'Eight focused safety patterns are checked without full parsing.' },
      dependencies: { status: 'unsupported', reason: 'Dependency resolution is outside this pack.' },
    },
    rules: GUIDE_RULES.map(makeRule),
  };
}
