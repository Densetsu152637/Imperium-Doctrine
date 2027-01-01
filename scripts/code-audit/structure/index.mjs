import { finding, unsupportedSyntax } from '../core/evidence.mjs';

const LANGUAGE = 'javascript-family';
const PUNCTUATION = (tokens, index, value) => tokens[index]?.type === 'punctuation' && tokens[index].value === value;
const IDENTIFIER = (tokens, index) => tokens[index]?.type === 'identifier';

function matching(tokens, start, open, close) {
  if (!PUNCTUATION(tokens, start, open)) return -1;
  let depth = 0;
  for (let index = start; index < tokens.length; index += 1) {
    if (PUNCTUATION(tokens, index, open)) depth += 1;
    else if (PUNCTUATION(tokens, index, close) && --depth === 0) return index;
  }
  return -1;
}

function declarations(file, tokens) {
  const classes = [];
  const functions = [];
  let braceDepth = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (braceDepth === 0 && token.type === 'identifier' && token.value === 'class' && IDENTIFIER(tokens, index + 1)) {
      const name = tokens[index + 1].value;
      let cursor = index + 2;
      let base = null;
      if (tokens[cursor]?.value === '<') {
        while (cursor < tokens.length && !PUNCTUATION(tokens, cursor, '>')) cursor += 1;
        cursor += 1;
      }
      if (tokens[cursor]?.value === 'extends' && IDENTIFIER(tokens, cursor + 1)) {
        base = tokens[cursor + 1].value;
        cursor += 2;
      }
      while (cursor < tokens.length && !PUNCTUATION(tokens, cursor, '{') && tokens[cursor].value !== ';') cursor += 1;
      const end = matching(tokens, cursor, '{', '}');
      if (end < 0) return { uncertain: { path: file.path, line: token.line, reason: 'Class body is incomplete or outside the bounded structural subset.' } };
      const methods = new Set();
      let innerDepth = 0;
      for (let member = cursor + 1; member < end; member += 1) {
        if (innerDepth === 0 && IDENTIFIER(tokens, member) && PUNCTUATION(tokens, member + 1, '(') && tokens[member].value !== 'if') {
          const close = matching(tokens, member + 1, '(', ')');
          if (close > 0 && PUNCTUATION(tokens, close + 1, '{')) methods.add(tokens[member].value);
        }
        if (PUNCTUATION(tokens, member, '{')) innerDepth += 1;
        else if (PUNCTUATION(tokens, member, '}')) innerDepth -= 1;
      }
      classes.push({ name, base, path: file.path, line: token.line, methods });
      index = end;
      continue;
    }
    if (braceDepth === 0 && token.type === 'identifier' && token.value === 'function') {
      let cursor = index + 1;
      if (tokens[cursor]?.value === '*') cursor += 1;
      if (!IDENTIFIER(tokens, cursor)) continue;
      const nameToken = tokens[cursor++];
      while (cursor < tokens.length && !PUNCTUATION(tokens, cursor, '(')) cursor += 1;
      const close = matching(tokens, cursor, '(', ')');
      if (close < 0) return { uncertain: { path: file.path, line: token.line, reason: 'Function parameters are incomplete or outside the bounded structural subset.' } };
      let body = close + 1;
      if (PUNCTUATION(tokens, body, ':')) while (body < tokens.length && !PUNCTUATION(tokens, body, '{') && tokens[body].value !== ';') body += 1;
      const end = matching(tokens, body, '{', '}');
      if (end < 0) return { uncertain: { path: file.path, line: token.line, reason: 'Function body is incomplete or outside the bounded structural subset.' } };
      const params = tokens.slice(cursor + 1, close);
      const colon = params.findIndex((item) => item.value === ':');
      const firstName = params[0]?.value;
      const receiverType = colon > 0 && params[colon - 1]?.value === firstName && IDENTIFIER(params, colon + 1) ? params[colon + 1].value : null;
      const properties = new Set();
      for (let bodyIndex = close + 1; bodyIndex + 2 < end; bodyIndex += 1) {
        if (tokens[bodyIndex]?.value === firstName && PUNCTUATION(tokens, bodyIndex + 1, '.') && IDENTIFIER(tokens, bodyIndex + 2)) properties.add(tokens[bodyIndex + 2].value);
      }
      functions.push({ name: nameToken.value, line: token.line, receiverType, properties });
      index = end;
      continue;
    }
    if (PUNCTUATION(tokens, index, '{')) braceDepth += 1;
    else if (PUNCTUATION(tokens, index, '}')) braceDepth -= 1;
  }
  return { classes, functions };
}

function scan(files, helpers) {
  const valid = [];
  const abstentions = [];
  const perFileApplicability = [];
  for (const file of files) {
    if (file.language !== LANGUAGE) {
      perFileApplicability.push({ path: file.path, applicable: false, reason: `Language ${file.language ?? 'unknown'} is outside the JavaScript-family structural subset.` });
      continue;
    }
    const errors = unsupportedSyntax(file);
    if (errors.length) {
      abstentions.push({ path: file.path, line: errors[0].line, reason: `Structural analysis abstained: ${errors[0].reason}` });
      perFileApplicability.push({ path: file.path, applicable: false, reason: 'Malformed or unsupported syntax prevents reliable structural evidence.' });
      continue;
    }
    const parsed = declarations(file, helpers.sourceFacts(file).tokens);
    if (parsed.uncertain) {
      abstentions.push(parsed.uncertain);
      perFileApplicability.push({ path: file.path, applicable: false, reason: 'A relevant declaration is incomplete or unsupported.' });
      continue;
    }
    valid.push({ file, ...parsed });
    perFileApplicability.push({ path: file.path, applicable: true, reason: 'Lexically valid JavaScript-family source was checked for supported declaration patterns.' });
  }
  return { valid, abstentions, perFileApplicability };
}

function outcome(perFileApplicability, findings, abstentions, topic) {
  const applicable = perFileApplicability.some((item) => item.applicable);
  return { applicable, reason: applicable ? `Applicable JavaScript-family files were checked for ${topic}.` : `Abstained: no lexically valid supported source was available for ${topic}.`, perFileApplicability, findings, abstentions };
}

function classCandidates({ files, helpers }) {
  const state = scan(files, helpers);
  const findings = [];
  for (const { file, functions } of state.valid) {
    const groups = new Map();
    for (const fn of functions) {
      if (!fn.receiverType || fn.properties.size < 2) continue;
      const group = groups.get(fn.receiverType) ?? [];
      group.push(fn);
      groups.set(fn.receiverType, group);
    }
    for (const [type, group] of groups) {
      const shared = [...group[0].properties].filter((property) => group.every((fn) => fn.properties.has(property)));
      if (group.length < 3 || shared.length < 2) continue;
      findings.push(finding({ ruleId: 'cohesive-typed-functions', path: file.path, line: group[0].line,
        reason: `${group.length} functions share a typed ${type} receiver and at least ${shared.length} state properties; review whether state and behavior form one domain object.`,
        evidence: 'The same explicitly typed first parameter is used to access the same multiple properties in each function; this is a candidate signal, not proof that a class is preferable.',
        correction: 'Review the functions together; keep them as module functions when they are utilities or when the language guide favors functional structure.' }));
    }
  }
  return outcome(state.perFileApplicability, findings, state.abstentions, 'cohesive typed function groups');
}

function interfaceCandidates({ files, helpers }) {
  const state = scan(files, helpers);
  const declarationsByName = new Map();
  for (const item of state.valid) for (const cls of item.classes) {
    const found = declarationsByName.get(cls.name) ?? [];
    found.push(cls);
    declarationsByName.set(cls.name, found);
  }
  const findings = [];
  for (const { file } of state.valid) {
    const tokens = helpers.sourceFacts(file).tokens;
    for (let index = 0; index < tokens.length; index += 1) {
      if (tokens[index].value !== 'function') continue;
      let open = index + 1;
      while (open < tokens.length && !PUNCTUATION(tokens, open, '(')) open += 1;
      const close = matching(tokens, open, '(', ')');
      if (close < 0) continue;
      const params = tokens.slice(open + 1, close);
      const colon = params.findIndex((item) => item.value === ':');
      if (colon < 1) continue;
      let unionEnd = colon + 1;
      while (unionEnd < params.length && !PUNCTUATION(params, unionEnd, ',')) unionEnd += 1;
      const names = [];
      for (let cursor = colon + 1; cursor < unionEnd; cursor += 1) if (IDENTIFIER(params, cursor) && !['readonly', 'keyof'].includes(params[cursor].value)) names.push(params[cursor].value);
      const alternatives = [...new Set(names)].flatMap((name) => declarationsByName.get(name) ?? []);
      if (alternatives.length !== 2 || names.length < 2 || alternatives[0].name === alternatives[1].name) continue;
      if (declarationsByName.get(alternatives[0].name)?.length !== 1 || declarationsByName.get(alternatives[1].name)?.length !== 1) continue;
      const common = [...alternatives[0].methods].filter((method) => alternatives[1].methods.has(method));
      if (common.length < 2) continue;
      findings.push(finding({ ruleId: 'shared-consumer-seam', path: file.path, line: tokens[index].line,
        reason: `A consumer accepts two concrete classes that share ${common.length} methods; review a narrow interface at this substitution point.`,
        evidence: 'The parameter type names both uniquely resolved classes, and both class bodies expose the same multiple method names.',
        correction: 'Consider typing this consumer against the smallest shared interface if both implementations are valid substitutes.' }));
    }
  }
  return outcome(state.perFileApplicability, findings, state.abstentions, 'explicit multi-class consumer seams');
}

function inheritanceCandidates({ files, helpers }) {
  const state = scan(files, helpers);
  const all = state.valid.flatMap((item) => item.classes);
  const byName = new Map();
  for (const cls of all) {
    const found = byName.get(cls.name) ?? [];
    found.push(cls);
    byName.set(cls.name, found);
  }
  const findings = [];
  const abstentions = [...state.abstentions];
  const reported = new Set();
  for (const cls of all) {
    if (!cls.base) continue;
    const path = [cls.name];
    const seen = new Set(path);
    let parent = cls.base;
    let depth = 1;
    let uncertain = null;
    while (parent) {
      const candidates = byName.get(parent) ?? [];
      if (candidates.length !== 1) {
        uncertain = candidates.length ? 'Base class name is ambiguous across scanned files.' : 'Base class is not verified within scanned files.';
        break;
      }
      if (seen.has(parent)) { uncertain = 'Inheritance cycle detected; depth is not reported.'; break; }
      seen.add(parent);
      path.push(parent);
      parent = candidates[0].base;
      if (parent) depth += 1;
    }
    if (uncertain) {
      const key = `${cls.path}:${cls.name}:${uncertain}`;
      if (!reported.has(key)) { abstentions.push({ path: cls.path, line: cls.line, reason: uncertain }); reported.add(key); }
      continue;
    }
    if (depth < 3) continue;
    findings.push(finding({ ruleId: 'verified-inheritance-depth', path: cls.path, line: cls.line,
      reason: `This class has ${depth} verified ancestor links in the scanned hierarchy; review whether composition or a shallower hierarchy reduces change ripple.`,
      evidence: `Every base name resolves uniquely in scanned JavaScript-family declarations; verified chain length is ${depth}.`,
      correction: 'Inspect consumer dispatch and base responsibilities before changing the hierarchy; stable framework-required bases may be intentional.' }));
  }
  return outcome(state.perFileApplicability, findings, abstentions, 'verified inheritance depth');
}

export const guideCapabilities = Object.freeze({
  'typescript-javascript': Object.freeze({
    class: { status: 'partial', reason: 'Typed receiver cohesion is a review signal; token facts cannot prove domain cohesion or justify classes over modules.' },
    interface: { status: 'partial', reason: 'Explicit two-class consumer unions and shared method names expose candidate seams; substitutability is not type-checked.' },
    inheritance: { status: 'partial', reason: 'Unique local extends chains are counted; framework intent and behavior are not modeled.' },
    standards: { status: 'partial', reason: 'Rules use bounded JavaScript-family token patterns and abstain on unsupported syntax.' },
    dependencies: { status: 'partial', reason: 'The pack does not add dependency facts beyond the scanner verified graph.' },
  }),
});

export default function createRulePack() {
  return {
    id: 'structure', version: '1.0.0', title: 'Structural refactor candidates',
    capabilities: guideCapabilities['typescript-javascript'],
    rules: [
      { id: 'cohesive-typed-functions', title: 'Review cohesive typed functions for a domain object', severity: 'advisory', languages: [LANGUAGE], guide: 'typescript-javascript', reference: 'Paradigm', analyze: classCandidates },
      { id: 'shared-consumer-seam', title: 'Review a shared interface at a concrete consumer seam', severity: 'advisory', languages: [LANGUAGE], guide: 'typescript-javascript', reference: 'Types', analyze: interfaceCandidates },
      { id: 'verified-inheritance-depth', title: 'Review verified deep inheritance', severity: 'advisory', languages: [LANGUAGE], guide: 'typescript-javascript', reference: 'Paradigm', analyze: inheritanceCandidates },
    ],
  };
}
