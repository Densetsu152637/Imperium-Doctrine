import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineRulePack, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';
import createRulePack, { guideCapabilities } from '../../scripts/code-audit/rules/functional/index.mjs';

const fixtures = [
  { slug: 'haskell', extension: 'hs', positive: '-- head items\nvalue = head items\nlabel = "fromJust value"', line: 2, negative: '-- head items\nlabel = "fromJust value"\nmyHead = items', malformed: '{- open', reference: 'Safety' },
  { slug: 'fsharp', extension: 'fs', positive: '// ref(0)\nlet value = ref(0)\nlet label = "mutable state"', line: 2, negative: '// ref(0)\nlet label = "mutable state"\nlet mutableCount = 1', malformed: '(* open', reference: 'Safety' },
  { slug: 'ocaml', extension: 'ml', positive: '(* Obj.magic x *)\nlet value = Obj.magic input\nlet label = "Obj.magic x"; let raw = {|Obj.magic hidden|}', line: 2, negative: '(* Obj.magic x *)\nlet label = "Obj.magic x"\nlet Obj_magic = input', malformed: '(* open', reference: 'Safety' },
  { slug: 'elm', extension: 'elm', positive: "-- Debug.log\nvalue = Debug.log \"state\" model\nlabel = \"Debug.todo\"", line: 2, negative: '-- Debug.log\nlabel = "Debug.todo"\nvalue = Debugger model', malformed: '{- open', reference: 'Safety' },
  { slug: 'beam', extension: 'ex', positive: '# String.to_atom(input)\nvalue = String.to_atom(input)\nlabel = "list_to_atom(input)"', line: 2, negative: '# String.to_atom(input)\nlabel = "list_to_atom(input)"\nvalue = String.to_existing_atom(input)', malformed: '"open', reference: 'Safety' },
  { slug: 'clojure', extension: 'clj', positive: '; clojure.core/read-string x\n(do \'(quoted) (clojure.core/read-string input))\n(def label "clojure.core/read-string")', line: 2, negative: '; clojure.core/read-string x\n(def label "clojure.core/read-string")\n\'(clojure.core/read-string input)\n#\'clojure.core/read-string\n(def value (clojure.edn/read-string input))', malformed: '"open', reference: 'Safety' },
  { slug: 'lisp-family', extension: 'lisp', positive: "; #.(run)\n'(quoted)\n(defparameter value #.(compute))\n(defparameter label \"#.(quoted)\")", line: 3, negative: '; #.(run)\n(defparameter label "#.(quoted)")\n(defparameter value 42)', malformed: '#| open', reference: 'Safety' },
  { slug: 'prolog', extension: 'pl', positive: '% assertz(foo)\nassertz(foo).\nlabel("retract(foo)").', line: 2, negative: '% assertz(foo)\nlabel("retract(foo)").\nassertion(foo).', malformed: '/* open', reference: 'Safety' },
];

const pack = defineRulePack(createRulePack);

function file(path, source, language) {
  return { path, source, bytes: Buffer.byteLength(source), language };
}

for (const fixture of fixtures) {
  test(`${fixture.slug} guide rule reports precise evidence and ignores comments/literals`, () => {
    const rule = pack.rules.find((candidate) => candidate.guide === fixture.slug);
    assert.ok(rule);
    assert.equal(rule.reference, fixture.reference);
    assert.ok(rule.title.trim());
    const files = [
      file(`src/positive.${fixture.extension}`, fixture.positive, fixture.slug),
      file(`src/negative.${fixture.extension}`, fixture.negative, fixture.slug),
      file(`src/other.py`, fixture.positive, 'python'),
    ];
    const result = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, result, files, rule.languages);
    assert.equal(result.applicable, true);
    assert.deepEqual(result.findings.map(({ path, line }) => ({ path, line })), [{ path: `src/positive.${fixture.extension}`, line: fixture.line }]);
    assert.equal(result.perFileApplicability.find((row) => row.path === 'src/other.py').applicable, false);
    assert.ok(result.findings[0].reason.length > 0);
    assert.ok(result.findings[0].evidence.length > 0);
    assert.ok(result.findings[0].correction.length > 0);
  });

  test(`${fixture.slug} guide rule abstains on malformed source`, () => {
    const rule = pack.rules.find((candidate) => candidate.guide === fixture.slug);
    const files = [file(`src/broken.${fixture.extension}`, fixture.malformed, fixture.slug)];
    const result = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, result, files, rule.languages);
    assert.equal(result.applicable, false);
    assert.deepEqual(result.findings, []);
    assert.equal(result.abstentions[0].path, `src/broken.${fixture.extension}`);
    assert.equal(result.abstentions[0].line, 1);
  });
}

test('guide capability matrix declares all five capabilities for every guide', () => {
  assert.deepEqual(Object.keys(guideCapabilities).sort(), fixtures.map(({ slug }) => slug).sort());
  for (const capabilities of Object.values(guideCapabilities)) {
    assert.deepEqual(Object.keys(capabilities).sort(), ['class', 'dependencies', 'inheritance', 'interface', 'standards']);
    for (const descriptor of Object.values(capabilities)) {
      assert.ok(['supported', 'partial', 'unsupported', 'not-applicable'].includes(descriptor.status));
      assert.ok(descriptor.reason.trim());
    }
  }
});

test('OCaml abstains when a quoted string delimiter is not closed', () => {
  const rule = pack.rules.find((candidate) => candidate.guide === 'ocaml');
  const files = [file('src/broken.ml', 'let label = {|Obj.magic hidden', 'ocaml')];
  const result = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
  validateRuleOutcome(pack.id, rule.id, result, files, rule.languages);
  assert.equal(result.applicable, false);
  assert.deepEqual(result.findings, []);
  assert.match(result.abstentions[0].reason, /Unterminated OCaml quoted string/);
});

test('Clojure reports an unqualified core call only when its binding is clear', () => {
  const rule = pack.rules.find((candidate) => candidate.guide === 'clojure');
  const run = (path, source) => {
    const files = [file(path, source, 'clojure')];
    const result = rule.analyze({ files, graph: { edges: [] }, helpers: {}, options: {} });
    validateRuleOutcome(pack.id, rule.id, result, files, rule.languages);
    return result;
  };
  const ordinary = run('src/ordinary.clj', '(read-string input)');
  assert.equal(ordinary.findings.length, 1);
  assert.equal(ordinary.findings[0].line, 1);
  const edn = run('src/edn.clj', '(clojure.edn/read-string input)');
  assert.deepEqual(edn.findings, []);
  const shadowed = run('src/shadowed.clj', '(defn read-string [input] input)\n(read-string input)');
  assert.equal(shadowed.applicable, false);
  assert.deepEqual(shadowed.findings, []);
  assert.match(shadowed.abstentions[0].reason, /binding is ambiguous/);
  const malformed = run('src/malformed.clj', '(read-string input');
  assert.equal(malformed.applicable, false);
  assert.deepEqual(malformed.findings, []);
  assert.match(malformed.abstentions[0].reason, /Unclosed Clojure delimiter/);
  const mismatched = run('src/mismatched.clj', '(read-string input]');
  assert.equal(mismatched.applicable, false);
  assert.deepEqual(mismatched.findings, []);
  assert.match(mismatched.abstentions[0].reason, /Mismatched Clojure delimiter/);
});

test('BEAM dialect and Lisp-family checks stay within their declared source forms', () => {
  const beamRule = pack.rules.find((rule) => rule.guide === 'beam');
  const beamFiles = [file('src/module.erl', '% list_to_atom(x)\nvalue = list_to_atom(Input).', 'beam')];
  const beam = beamRule.analyze({ files: beamFiles, graph: { edges: [] }, helpers: {}, options: {} });
  assert.equal(beam.findings.length, 1);
  assert.equal(beam.findings[0].line, 2);
  const lispRule = pack.rules.find((rule) => rule.guide === 'lisp-family');
  const lispFiles = [file('src/module.rkt', '#.(not-common-lisp)', 'lisp-family')];
  const lisp = lispRule.analyze({ files: lispFiles, graph: { edges: [] }, helpers: {}, options: {} });
  assert.deepEqual(lisp.findings, []);
  assert.equal(lisp.applicable, true);
});
