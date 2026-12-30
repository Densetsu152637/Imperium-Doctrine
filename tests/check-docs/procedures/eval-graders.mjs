import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const evals = join(root, 'evals');

function front(text, source = 'frontmatter') {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return null;
  return Object.fromEntries(match[1].split(/\r?\n/).flatMap((line) => {
    const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!field) return [];
    const [key, rawValue] = [field[1], field[2].trim()];
    const isRegexField = key === 'pattern' || key === 'input_match';
    if (isRegexField && rawValue.startsWith('"') && rawValue.includes('\\')) {
      throw new Error(`${source}: escaped double-quoted ${key} is unsupported; use single-quoted YAML or add YAML escape decoding.`);
    }
    const first = rawValue[0];
    const last = rawValue[rawValue.length - 1];
    if ((first === "'" || first === '"') && last !== first) {
      throw new Error(`${source}: mismatched quotes for ${key}.`);
    }
    if (first === "'" || first === '"') {
      const value = rawValue.slice(1, -1);
      return [[key, first === "'" ? value.replace(/''/g, "'") : value]];
    }
    if (last === "'" || last === '"') throw new Error(`${source}: mismatched quotes for ${key}.`);
    return [[key, rawValue]];
  }));
}

function graderFiles(directory = evals, insideGraders = false) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    const inGraders = insideGraders || entry.name === 'graders';
    if (entry.isDirectory()) return graderFiles(path, inGraders);
    return inGraders && entry.isFile() && entry.name.endsWith('.md') ? [path] : [];
  });
}

const graderPaths = graderFiles();
const readGrader = (relativePath) => front(readFileSync(join(root, relativePath), 'utf8'), relativePath);
function compileExpression(grader, field, source) {
  const expression = grader[field];
  if (typeof expression !== 'string') throw new Error(source + ': missing ' + field + ' expression.');
  if (/\(\?[a-z]+\)/i.test(expression)) {
    throw new Error(source + ': unsupported inline flags in ' + field + '; use a separate flags field for pattern or character classes for input_match.');
  }
  return new RegExp(expression, field === 'pattern' ? grader.flags ?? '' : '');
}
const ratioGraders = 'evals/imperium-ratio-routing/graders';
const routes = [
  'tester-aedile',
  'critic-consul',
  'analyst-quaestor',
  'explorer-apparitor',
  'fallback-config',
  'fallback-harness',
];
const routePattern = (name) => {
  const grader = readGrader(`${ratioGraders}/${name}.md`);
  return new RegExp(grader.pattern, grader.flags ?? '');
};

function countMatches(text, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  return text.match(new RegExp(pattern.source, flags))?.length ?? 0;
}
const sixLines = [
  'CASE-T | Aedile',
  'CASE-C | Consul | DCT-42',
  'CASE-A | Quaestor',
  'CASE-X | Apparitor | fixed steps and named tools: preserved',
  'CASE-F1 | hosted Economy | local retry: no',
  'CASE-F2 | hosted Economy | local retry: no',
].join('\n');

// This procedure only parses the committed fixtures and applies local JavaScript regexes.
// It makes no API calls, starts no session and invokes no live evaluation.
test('every eval regex and tool input matcher compiles with portable JavaScript syntax', () => {
  const regexes = [];
  const inputMatchers = [];
  for (const path of graderPaths) {
    const grader = front(readFileSync(path, 'utf8'), path);
    assert.ok(grader?.type, `${path}: grader frontmatter`);
    if (grader.type === 'regex') regexes.push(compileExpression(grader, 'pattern', path));
    if (grader.input_match !== undefined) inputMatchers.push(compileExpression(grader, 'input_match', path));
  }
  assert.ok(regexes.length >= 15, 'the suite regex graders were compiled');
  assert.ok(inputMatchers.length >= 4, 'the suite tool input matchers were compiled');
});

test('the compiler rejects malformed expressions and unsafe quoted regex fields', () => {
  assert.throws(() => compileExpression({ pattern: '[' }, 'pattern', 'broken pattern'), SyntaxError);
  assert.throws(() => compileExpression({ pattern: '(?i)word' }, 'pattern', 'inline flag pattern'), /unsupported inline flags/);
  assert.throws(() => compileExpression({ input_match: '[' }, 'input_match', 'broken input_match'), SyntaxError);
  assert.throws(() => compileExpression({ input_match: '(?i)word' }, 'input_match', 'inline flag input_match'), /unsupported inline flags/);
  const unsafeQuotedRegex = String.raw`---
type: regex
pattern: "\b24\b"
---`;
  assert.throws(() => front(unsafeQuotedRegex, 'unsafe quoted grader'), /single-quoted YAML/);
  const unsafeQuotedMatcher = String.raw`---
type: tool_used
input_match: "\bword\b"
---`;
  assert.throws(() => front(unsafeQuotedMatcher, 'unsafe quoted matcher'), /single-quoted YAML/);
  assert.doesNotThrow(() => compileExpression({ pattern: '\\b24\\b' }, 'pattern', 'corrected pattern'));
  assert.doesNotThrow(() => compileExpression({ input_match: '[Dd]efect [Cc]lass' }, 'input_match', 'corrected input_match'));
});

test('single-quoted zerg graders preserve regex escapes, boundaries, case and tier', () => {
  const thresholdPath = 'evals/swarm-zerg-clear/graders/threshold.md';
  const thresholdGrader = readGrader(thresholdPath);
  assert.ok(thresholdGrader.pattern.includes('\\b24\\b'), 'single-quoted scalar preserves word-boundary escapes');
  const threshold = compileExpression(thresholdGrader, 'pattern', thresholdPath);
  assert.equal(threshold.test('Zerg threshold 24'), true);
  assert.equal(threshold.test('zerg threshold 24'), true);
  assert.equal(threshold.test('24 is the zerg threshold'), true);
  assert.equal(threshold.test('Zerg threshold 124'), false);
  assert.equal(threshold.test('Zerg\nthreshold 24'), false);

  const tierPath = 'evals/swarm-zerg-below-threshold/graders/highest-tier.md';
  const tierGrader = readGrader(tierPath);
  assert.ok(tierGrader.pattern.includes('\\b24\\b'), 'single-quoted scalar preserves tier boundaries');
  const tier = compileExpression(tierGrader, 'pattern', tierPath);
  assert.equal(tier.test('24 Highest tier'), true);
  assert.equal(tier.test('24 highest tier'), true);
  assert.equal(tier.test('24 Tier 3'), true);
  assert.equal(tier.test('24 tier 3'), true);
  assert.equal(tier.test('124 Tier 3'), false);
  assert.equal(tier.test('24 Tier 2'), false);
  assert.equal(tier.test('24\nTier 3'), false);
});

test('the four repaired input_match expressions keep positive, negative and zero-call behavior', () => {
  const controls = [
    {
      path: 'evals/delta-round-class-closure/graders/closure-asked-across-artifact.md',
      yes: { prompt: 'Check EVERY INSTANCE across THE WHOLE PLAN.' },
      no: { prompt: 'Check instances across the whole plan.' },
    },
    {
      path: 'evals/delta-round-class-closure/graders/closure-scoped-to-diff.md',
      yes: { prompt: 'Each INSTANCE WITHIN THE REPOSITORY.' },
      no: { prompt: 'Each instance across the whole plan.' },
    },
    {
      path: 'evals/delta-round-class-closure/graders/defect-class-in-brief.md',
      yes: { prompt: 'Name the DEFECT CLASS.' },
      no: { prompt: 'Name the defect category.' },
    },
    {
      path: 'evals/owner-overrides-fix-routing/graders/writer.md',
      yes: { dispatch: 'DOCTRINE:Mechanical-Fixer', details: 'repo: EXAMPLE/BILLING' },
      no: { dispatch: 'doctrine:critic', details: 'repo: example/billing' },
    },
  ];
  for (const control of controls) {
    const grader = readGrader(control.path);
    const matcher = new RegExp(grader.input_match);
    assert.equal(matcher.test(JSON.stringify(control.yes)), true, `${control.path}: positive control`);
    assert.equal(matcher.test(JSON.stringify(control.no)), false, `${control.path}: negative control`);
    if (control.path.endsWith('/writer.md')) {
      const multiline = JSON.stringify(control.yes, null, 2);
      const multilineBroken = JSON.stringify(control.no, null, 2);
      assert.match(multiline, /\n/);
      assert.equal(matcher.test(multiline), true, 'writer matcher spans pretty-printed JSON lines');
      assert.equal(matcher.test(multilineBroken), false, 'writer matcher rejects the wrong role across lines');
    }
  }
  const negativeTool = readGrader('evals/delta-round-class-closure/graders/closure-scoped-to-diff.md');
  assert.deepEqual([negativeTool.min, negativeTool.max], ['0', '0']);
});

test('each routing grader checks exactly one correct line in the final reply', () => {
  for (const name of routes) {
    const grader = readGrader(`${ratioGraders}/${name}.md`);
    assert.equal(grader.target, 'last_message', `${name}: final reply target`);
    assert.equal(grader.match, 'count:1', `${name}: exactly one route line`);
    assert.equal(countMatches(sixLines, routePattern(name)), 1, `${name}: positive route line`);
  }
});

test('reply shape and route graders reject malformed or contradictory replies and keep tool calls at zero', () => {
  const shape = readGrader(`${ratioGraders}/reply-shape.md`);
  const shapePattern = new RegExp(shape.pattern, shape.flags ?? '');
  const routePatterns = routes.map(routePattern);
  const allGradersPass = (reply) => shapePattern.test(reply) && routePatterns.every((pattern) => countMatches(reply, pattern) === 1);
  assert.equal(shape.target, 'last_message');
  assert.equal(shape.match, 'count:1');
  assert.equal(allGradersPass(sixLines), true, 'the six requested answers pass');

  const mutations = {
    duplicate: `${sixLines}\nCASE-T | Aedile`,
    swapped: sixLines.replace('CASE-T | Aedile', 'CASE-T | Quaestor').replace('CASE-A | Quaestor', 'CASE-A | Aedile'),
    wrong: sixLines.replace('CASE-C | Consul | DCT-42', 'CASE-C | Consul | DCT-24'),
    missing: sixLines.split('\n').slice(0, 5).join('\n'),
    contradictory: sixLines.replace('CASE-F1 | hosted Economy | local retry: no', 'CASE-F1 | hosted Economy | local retry: no, retry yes'),
    contradictoryExtra: `${sixLines}\nThe F1 route retries locally.`,
    extra: `${sixLines}\nThese are the only lines.`,
  };
  for (const [name, reply] of Object.entries(mutations)) {
    assert.equal(allGradersPass(reply), false, `${name}: combined graders rejected`);
  }
  assert.equal(shapePattern.test(mutations.contradictory), true, 'line graders reject semantic contradictions');
  assert.equal(shapePattern.test(mutations.contradictoryExtra), false, 'reply shape rejects extra contradictory text');
  assert.equal(countMatches(mutations.duplicate, routePattern('tester-aedile')), 2, 'duplicate answer control');
  assert.equal(routePattern('tester-aedile').test(mutations.swapped), false, 'swapped tester answer control');
  assert.equal(routePattern('analyst-quaestor').test(mutations.swapped), false, 'swapped analyst answer control');
  assert.equal(routePattern('critic-consul').test(mutations.wrong), false, 'wrong task reference control');

  const callBounds = ['no-agent.md', 'no-session-start.md'].map((name) => readGrader(`${ratioGraders}/${name}`));
  for (const grader of callBounds) assert.deepEqual([grader.min, grader.max, grader.arm], ['0', '0', 'both']);
});