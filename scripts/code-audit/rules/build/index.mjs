import { finding } from '../../core/evidence.mjs';

const CAPABILITIES = {
  class: { status: 'not-applicable', reason: 'These guides describe declarative build and compute artifacts; class cohesion is not an applicable evidence target.' },
  interface: { status: 'partial', reason: 'Selected declaration shapes are visible, but complete language type and consumer semantics are not parsed.' },
  inheritance: { status: 'unsupported', reason: 'Static source matching does not establish subtype behavior or safe substitution.' },
  standards: { status: 'partial', reason: 'Each guide has one bounded source pattern; this is not a full language validator.' },
  dependencies: { status: 'partial', reason: 'Only explicit local source text is inspected; resolution, provider behavior, and build execution are unavailable.' },
};

const GUIDE_RULES = [
  {
    guide: 'build-systems', id: 'target-scoped-cmake-settings', language: 'build-systems',
    title: 'Review build target declarations', reference: 'Conventions — Make; Conventions — CMake',
    limit: 'For CMake, matches directory-wide commands at line start; for Make, checks only a clean target and a matching .PHONY declaration. Included files and macro expansion are not resolved.',
    pattern: /^\s*(?:include_directories|add_definitions)\s*\(/i,
    reason: 'The build file uses a broad CMake setting or declares a clean target without marking it phony.',
    evidence: 'The matching line is a directory-wide CMake command, or a Make clean target lacks a .PHONY declaration.',
    correction: 'Use target-scoped CMake commands, or add .PHONY: clean when clean is not a file target.',
  },
  {
    guide: 'config-formats', id: 'quote-yaml-ambiguous-scalars', language: 'config-formats',
    title: 'Review ambiguous YAML scalars', reference: 'Conventions — YAML',
    limit: 'Matches plain YAML-like key/value lines only; does not parse block scalars, flow collections, templates, or parser version.',
    pattern: /^\s*[\w.-]+\s*:\s*(?:yes|no|on|off|[-+]?0[0-9]+|\d{1,2}:\d{2})(?:\s+#.*)?\s*$/i,
    reason: 'An unquoted YAML scalar has a value that YAML 1.1 parsers may reinterpret.',
    evidence: 'A plain mapping value matches a YAML 1.1 ambiguous boolean, numeric, or time-like spelling.',
    correction: 'Quote the value or validate the document with the YAML 1.2 parser expected by its consumer.',
  },
  {
    guide: 'nix', id: 'avoid-top-level-with-pkgs', language: 'nix',
    title: 'Review broad Nix package scope', reference: 'Conventions — top-level with',
    limit: 'Matches a standalone with pkgs; line outside obvious comments; nested scopes and imported expressions are not resolved.',
    pattern: /^\s*with\s+pkgs\s*;\s*$/,
    reason: 'A broad package scope hides where names come from.',
    evidence: 'The complete non-comment line is a with pkgs; expression.',
    correction: 'Use explicit pkgs.name references or inherit only the needed names in a narrow scope.',
  },
  {
    guide: 'terraform', id: 'review-unversioned-module-source', language: 'terraform',
    title: 'Review module source pinning', reference: 'Conventions — pin module sources',
    limit: 'Checks source assignments inside simple module blocks; computed sources and registry constraints are not evaluated.',
    pattern: /^\s*source\s*=\s*"(?:git::)?(?:https?:\/\/|ssh:\/\/|github\.com\/)[^"]+"\s*$/i,
    reason: 'A remote module source is declared without a visible immutable ref.',
    evidence: 'The remote source assignment contains no query ref or commit selector.',
    correction: 'Pin the source to a reviewed version or commit and keep the selected revision consistent across environments.',
  },
  {
    guide: 'shaders', id: 'guard-vector-normalization', language: 'shaders',
    title: 'Review unguarded vector normalization', reference: 'Safety — division by zero, NaN and denormals',
    limit: 'Matches direct normalize calls without a nearby explicit length guard in the previous two lines; aliases and helper contracts are unknown.',
    pattern: /^.*\bnormalize\s*\(/,
    reason: 'A vector normalization call has no nearby visible zero-length guard.',
    evidence: 'The source line contains a normalize call and the preceding two lines contain no recognized length guard.',
    correction: 'Guard zero-length input or use a project helper whose zero-vector behavior is explicit.',
  },
  {
    guide: 'hdl', id: 'declare-default-nettype-none', language: 'hdl',
    title: 'Review implicit Verilog nets', reference: 'Conventions — SystemVerilog',
    limit: 'Checks Verilog/SystemVerilog paths for a visible default_nettype none directive; does not parse preprocessor conditionals.',
    reason: 'The Verilog/SystemVerilog file has no visible default_nettype none directive.',
    evidence: 'No directive line sets default_nettype to none.',
    correction: 'Add default_nettype none at the file start and restore the desired nettype only where the project requires it.',
  },
  {
    guide: 'gpu-compute', id: 'check-kernel-launch-errors', language: 'gpu-compute',
    title: 'Review unchecked CUDA kernel launches', reference: 'Conventions — check every API call and kernel launch',
    limit: 'Matches CUDA launch syntax and searches the next four lines for cudaGetLastError; wrappers and HIP/OpenCL APIs are not inferred.',
    pattern: /^\s*(?!\/\/|\/\*|\*).*<<<[^>\n]+>>>/,
    reason: 'A CUDA kernel launch has no nearby visible launch-error check.',
    evidence: 'The launch line uses CUDA triple-chevron syntax and no cudaGetLastError appears within the next four lines.',
    correction: 'Check the launch with cudaGetLastError or the project error-checking wrapper immediately after launch.',
  },
];

const EXTENSIONS = {
  'build-systems': /(?:^|\/)(?:CMakeLists\.txt|[^/]+\.cmake|Makefile|GNUmakefile)$/i,
  'config-formats': /\.ya?ml$/i,
  nix: /(?:^|\/)(?:flake\.nix|[^/]+\.nix)$/i,
  terraform: /\.(?:tf|tofu)$/i,
  shaders: /\.(?:glsl|vert|frag|geom|tesc|tese|comp|hlsl|wgsl|metal)$/i,
  hdl: /\.(?:v|vh|sv|svh)$/i,
  'gpu-compute': /\.(?:cu|cuh)$/i,
};

function cmakeBracketStart(source, index, comment = false) {
  let cursor = index;
  if (comment) {
    if (source[cursor] !== '#') return undefined;
    cursor += 1;
  }
  if (source[cursor] !== '[') return undefined;
  cursor += 1;
  const equalsStart = cursor;
  while (source[cursor] === '=') cursor += 1;
  if (source[cursor] !== '[') return undefined;
  const equals = source.slice(equalsStart, cursor);
  return { end: `]${equals}]`, length: cursor - index + 1 };
}

function maskTerraformHeredocs(source) {
  const parts = source.split(/(\r?\n)/);
  let delimiter;
  let startLine = 1;
  let lineNumber = 0;
  let uncertainLine;
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index];
    lineNumber += 1;
    if (delimiter) {
      const endPattern = new RegExp(`^\\s*${delimiter}\\s*,?\\s*$`);
      parts[index] = ' '.repeat(line.length);
      if (endPattern.test(line)) delimiter = undefined;
    } else {
      let quote = false;
      let escaped = false;
      let opener;
      for (let cursor = 0; cursor < line.length; cursor += 1) {
        const char = line[cursor];
        if (quote) {
          if (escaped) escaped = false;
          else if (char === '\\') escaped = true;
          else if (char === '"') quote = false;
        } else if (char === '"') quote = true;
        else if (char === '#' || line.startsWith('//', cursor)) break;
        else if (line.startsWith('<<', cursor)) {
          opener = line.slice(cursor).match(/^<<-?(["']?)([A-Za-z_][A-Za-z0-9_-]*)\1/);
          break;
        }
      }
      if (opener) { delimiter = opener[2]; startLine = lineNumber; }
    }
  }
  if (delimiter) uncertainLine = startLine;
  return { source: parts.join(''), uncertainLine };
}

function sourceLines(source, guide) {
  const heredoc = guide === 'terraform' ? maskTerraformHeredocs(source) : { source };
  source = heredoc.source;
  const lines = [];
  let line = '';
  let blockDepth = 0;
  let blockEnd = '*/';
  let quote = '';
  let nixIndentedString = false;
  let rawStringEnd = '';
  let escaped = false;
  let uncertainLine = heredoc.uncertainLine;
  const masksStrings = guide !== 'terraform';
  const quoteKinds = guide === 'hdl' ? ['"'] : ['"', "'"];
  const hashComments = ['build-systems', 'config-formats', 'nix', 'terraform'].includes(guide);

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '\r') continue;
    if (char === '\n') {
      lines.push(line);
      line = '';
      continue;
    }
    if (rawStringEnd) {
      if (source.startsWith(rawStringEnd, index)) {
        for (let offset = 0; offset < rawStringEnd.length; offset += 1) line += ' ';
        index += rawStringEnd.length - 1;
        rawStringEnd = '';
      } else line += ' ';
      continue;
    }
    if (blockDepth > 0) {
      if (char === '/' && next === '*') {
        if (guide === 'nix') blockDepth += 1;
        index += 1;
      } else if (source.startsWith(blockEnd, index)) {
        blockDepth -= 1;
        index += blockEnd.length - 1;
      }
      line += ' ';
      continue;
    }
    if (nixIndentedString) {
      if (char === "'" && next === "'") {
        nixIndentedString = false;
        index += 1;
      }
      line += ' ';
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      line += masksStrings ? ' ' : char;
      continue;
    }
    if (quoteKinds.includes(char)) {
      if (guide === 'nix' && char === "'" && next === "'") {
        nixIndentedString = true;
        index += 1;
        line += ' ';
        continue;
      }
      quote = char;
      line += masksStrings ? ' ' : char;
      continue;
    }
    if (char === '/' && next === '*') {
      blockDepth = 1;
      blockEnd = '*/';
      index += 1;
      line += ' ';
      continue;
    }
    const cmakeComment = guide === 'build-systems' && char === '#' ? cmakeBracketStart(source, index, true) : undefined;
    if (cmakeComment) {
      blockDepth = 1;
      blockEnd = cmakeComment.end;
      if (!source.includes(blockEnd, index + cmakeComment.length)) uncertainLine ??= lines.length + 1;
      index += cmakeComment.length - 1;
      line += ' ';
      continue;
    }
    if (guide === 'build-systems' && char === '[') {
      const bracketArgument = cmakeBracketStart(source, index);
      if (bracketArgument) {
        blockDepth = 1;
        blockEnd = bracketArgument.end;
        if (!source.includes(blockEnd, index + bracketArgument.length)) uncertainLine ??= lines.length + 1;
        index += bracketArgument.length - 1;
        line += ' ';
        continue;
      }
    }
    if (guide === 'gpu-compute' && ['R', 'u', 'U', 'L'].includes(char)) {
      const rawString = source.slice(index, index + 26).match(/^(?:u8|u|U|L)?R"([^ ()\\\t\r\n]{0,16})\(/);
      if (rawString) {
        rawStringEnd = `)${rawString[1]}"`;
        if (!source.includes(rawStringEnd, index + rawString[0].length)) uncertainLine ??= lines.length + 1;
        index += rawString[0].length - 1;
        line += ' ';
        continue;
      }
    }
    if ((hashComments && char === '#') || ((guide === 'terraform' || !hashComments) && char === '/' && next === '/')) {
      while (index < source.length && source[index] !== '\n') index += 1;
      if (source[index] === '\n') {
        lines.push(line);
        line = '';
      }
      continue;
    }
    line += char;
  }
  if (line.length > 0 || source.endsWith('\n')) lines.push(line);
  return { lines, uncertainLine };
}

function analyzeGuide({ files }, spec) {
  const findings = [];
  const abstentions = [];
  const perFileApplicability = files.map((file) => {
    if (file.language !== spec.language || !EXTENSIONS[spec.guide].test(file.path)) {
      return { path: file.path, applicable: false, reason: `Path or language is outside the supported ${spec.guide} subset.` };
    }
    const parsed = sourceLines(file.source, spec.guide);
    const lines = parsed.lines;
    if (parsed.uncertainLine) {
      abstentions.push({ path: file.path, line: parsed.uncertainLine, reason: `Abstained: an unterminated ${spec.guide} block literal cannot be interpreted safely.` });
      return { path: file.path, applicable: false, reason: 'Abstained on an unterminated block literal.' };
    }
    if (spec.guide === 'terraform' && lines.some((line) => /^\s*source\s*=\s*(?!")/.test(line))) {
      abstentions.push({ path: file.path, reason: 'Abstained: computed module source expressions are not interpreted.' });
      return { path: file.path, applicable: false, reason: 'Abstained on a computed source expression outside the bounded pattern.' };
    }
    if (spec.guide === 'hdl') {
      const directive = lines.findIndex((line) => /^\s*`default_nettype\s+none\b/.test(line));
      if (directive < 0) findings.push(finding({ ruleId: spec.id, path: file.path, line: 1, reason: spec.reason, evidence: spec.evidence, correction: spec.correction }));
    } else {
      if (spec.guide === 'build-systems' && /(?:^|\/)(?:Makefile|GNUmakefile)$/i.test(file.path)) {
        const cleanIndex = lines.findIndex((line) => /^\s*clean\s*:(?:\s|$)/.test(line));
        const hasPhony = lines.some((line) => /^\s*\.PHONY\s*:\s*.*\bclean\b/.test(line));
        if (cleanIndex >= 0 && !hasPhony) findings.push(finding({ ruleId: spec.id, path: file.path, line: cleanIndex + 1, reason: 'A clean target is not declared phony and may be skipped when a file named clean exists.', evidence: 'A clean: target is present with no .PHONY: clean declaration.', correction: 'Add .PHONY: clean if clean does not represent a file target.' }));
        return { path: file.path, applicable: true, reason: 'Inspected the Make clean target convention.' };
      }
      let inModule = false;
      let moduleHasSource = false;
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (spec.guide === 'terraform') {
          if (/^\s*module\s+"[^"\n]+"\s*\{/.test(line)) { inModule = true; moduleHasSource = false; }
          if (inModule && spec.pattern.test(line)) {
            moduleHasSource = true;
            if (!/[?&]ref=[^"&]+|@[0-9a-f]{7,}$/i.test(line)) findings.push(finding({ ruleId: spec.id, path: file.path, line: index + 1, reason: spec.reason, evidence: spec.evidence, correction: spec.correction }));
          }
          if (inModule && /^\s*\}/.test(line)) { inModule = false; moduleHasSource = false; }
          continue;
        }
        if (spec.pattern?.test(line)) {
          if (spec.guide === 'shaders' && /\b(?:length|dot)\s*\(/.test(lines.slice(Math.max(0, index - 2), index).join('\n'))) continue;
          if (spec.guide === 'gpu-compute' && lines.slice(index + 1, index + 5).some((next) => /\bcudaGetLastError\s*\(/.test(next))) continue;
          findings.push(finding({ ruleId: spec.id, path: file.path, line: index + 1, reason: spec.reason, evidence: spec.evidence, correction: spec.correction }));
        }
      }
    }
    return { path: file.path, applicable: true, reason: `Inspected supported ${spec.guide} path with a bounded source pattern.` };
  });
  const applicable = perFileApplicability.some((item) => item.applicable);
  return { applicable, reason: applicable ? `Applied the ${spec.guide} source check to supported paths; findings are advisory.` : `Abstained: no supported ${spec.guide} source form was available.`, perFileApplicability, findings, abstentions };
}

export const guideCapabilities = Object.fromEntries(GUIDE_RULES.map(({ guide }) => [guide, { ...CAPABILITIES }]));

export default function createRulePack() {
  return {
    id: 'guide-build', version: '1.0.0', title: 'Build and compute guide checks', capabilities: { ...CAPABILITIES },
    rules: GUIDE_RULES.map((spec) => ({
      id: spec.id, title: spec.title, severity: 'advisory', languages: [spec.language], guide: spec.guide, reference: spec.reference, limits: spec.limit,
      analyze(context) { return analyzeGuide(context, spec); },
    })),
  };
}
