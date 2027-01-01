import assert from 'node:assert/strict';
import test from 'node:test';
import '../sandbox-home.mjs';
import createRulePack, { guideCapabilities } from '../../scripts/code-audit/rules/dynamic/index.mjs';
import { defineRulePack, helpers, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

const pack = defineRulePack(createRulePack);
const byGuide = new Map(pack.rules.map((rule) => [rule.guide, rule]));
const positive = new Map([
  ['typescript-javascript', { path: 'src/a.ts', language: 'javascript-family', source: 'const value = eval(input);' }],
  ['python', { path: 'src/a.py', language: 'python', source: 'value = eval(input)\n' }],
  ['ruby', { path: 'src/a.rb', language: 'ruby', source: 'value = eval(input)\n' }],
  ['perl', { path: 'src/a.pl', language: 'perl', source: 'my $value = eval $input;\n' }],
  ['php', { path: 'src/a.php', language: 'php', source: '<?php eval($input);' }],
  ['lua', { path: 'src/a.lua', language: 'lua', source: 'local chunk = load(input)\n' }],
  ['powershell', { path: 'src/a.ps1', language: 'powershell', source: 'Invoke-Expression $input\n' }],
  ['shell', { path: 'src/a.sh', language: 'shell', source: 'eval "$command"\n' }],
]);

for (const [guide, file] of positive) {
  test(`${guide}: flags executable dynamic code with exact line`, () => {
    const rule = byGuide.get(guide);
    assert.ok(rule, `missing ${guide} rule`);
    assert.equal(rule.guide, guide);
    assert.match(rule.reference, new RegExp(`${guide}\\.md#`));
    assert.deepEqual(guideCapabilities[guide], pack.capabilities);
    const outcome = rule.analyze({ files: [file], graph: { edges: [] }, helpers, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
    assert.equal(outcome.findings.length, 1);
    assert.equal(outcome.findings[0].line, 1);
    assert.ok(outcome.findings[0].correction);
  });

  test(`${guide}: close negative and unsupported language do not flag`, () => {
    const rule = byGuide.get(guide);
    const comment = guide === 'typescript-javascript' ? '// eval(input)' : guide === 'lua' ? '-- load(input)' : '# eval(input)';
    const clean = { path: `src/quiet.${guide}`, language: file.language, source: `${comment}\ntext = "eval(input)"\n` };
    const unsupported = { path: 'src/unknown.txt', language: 'text', source: 'eval(input)' };
    const files = [clean, unsupported];
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 0);
    assert.equal(outcome.perFileApplicability[0].applicable, true);
    assert.equal(outcome.perFileApplicability[1].applicable, false);
  });
}

test('comments, literals and unrelated languages stay clear', () => {
  const files = [
    { path: 'src/quiet.py', language: 'python', source: '# eval(input)\ntext = "eval(input)"\n' },
    { path: 'src/quiet.rb', language: 'ruby', source: '# eval(input)\ntext = \'eval(input)\'\n' },
    { path: 'src/quiet.sh', language: 'shell', source: '# eval "$x"\ntext="eval $x"\n' },
    { path: 'src/other.txt', language: 'text', source: 'eval(input)' },
  ];
  for (const guide of ['python', 'ruby', 'shell']) {
    const rule = byGuide.get(guide);
    const outcome = rule.analyze({ files, graph: { edges: [] }, helpers, options: {} });
    validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
    assert.equal(outcome.findings.length, 0);
    assert.equal(outcome.perFileApplicability.filter((row) => row.applicable).length, 1);
  }
});

test('unterminated source abstains without a finding', () => {
  const file = { path: 'src/broken.py', language: 'python', source: 'value = eval(input)\ntext = "unfinished' };
  const rule = byGuide.get('python');
  const outcome = rule.analyze({ files: [file], graph: { edges: [] }, helpers, options: {} });
  validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
  assert.equal(outcome.applicable, false);
  assert.equal(outcome.findings.length, 0);
  assert.equal(outcome.abstentions[0].path, file.path);
});

test('every language rule has a unique declared language and guide reference', () => {
  assert.equal(pack.rules.length, positive.size);
  for (const rule of pack.rules) {
    assert.equal(rule.languages.length, 1);
    assert.ok(rule.reference.includes(`/${rule.guide}.md#`));
  }
});
