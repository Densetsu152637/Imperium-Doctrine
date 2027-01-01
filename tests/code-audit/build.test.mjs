import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import createRulePack, { guideCapabilities } from '../../scripts/code-audit/rules/build/index.mjs';
import { defineRulePack, helpers, validateRuleOutcome } from '../../scripts/code-audit/core/registry.mjs';

const pack = defineRulePack(createRulePack);
const cases = [
  { guide: 'build-systems', file: 'CMakeLists.txt', source: 'include_directories(include)\n', negative: 'target_include_directories(app PRIVATE include)\n' },
  { guide: 'config-formats', file: 'settings.yaml', source: 'enabled: on\n', negative: 'enabled: "on"\n' },
  { guide: 'nix', file: 'flake.nix', source: 'with pkgs;\n', negative: 'let tool = pkgs.git;\nin tool\n' },
  { guide: 'terraform', file: 'main.tf', source: 'module "network" {\n  source = "https://example.invalid/network.git"\n}\n', negative: 'module "network" {\n  source = "https://example.invalid/network.git?ref=0123456789abcdef"\n}\n', expectedLine: 2 },
  { guide: 'shaders', file: 'main.wgsl', source: 'let n = normalize(v);\n', negative: 'if (length(v) > 0.0) {\n  let n = normalize(v);\n}\n' },
  { guide: 'hdl', file: 'top.sv', source: 'module top;\nendmodule\n', negative: '`default_nettype none\nmodule top;\nendmodule\n' },
  { guide: 'gpu-compute', file: 'kernel.cu', source: 'run<<<grid, block>>>(data);\n', negative: 'run<<<grid, block>>>(data);\nauto error = cudaGetLastError();\n' },
];

function ruleFor(guide) { return pack.rules.find((rule) => rule.guide === guide); }
function fileFor(guide, file, source) { return { path: file, source, bytes: Buffer.byteLength(source), language: guide }; }
function run(rule, files) { return rule.analyze({ files, graph: { edges: [], unresolved: [] }, helpers, options: {} }); }

test('build guide pack declares all guide references, limits, and capability statuses', () => {
  assert.equal(pack.id, 'guide-build');
  assert.equal(pack.rules.length, cases.length);
  for (const item of cases) {
    const rule = ruleFor(item.guide);
    assert.ok(rule, `missing ${item.guide} rule`);
    assert.equal(rule.languages[0], item.guide);
    assert.ok(rule.reference.length > 0);
    assert.ok(rule.limits.length > 0);
    assert.deepEqual(guideCapabilities[item.guide], pack.capabilities);
  }
});

for (const item of cases) {
  test(`${item.guide} check reports precise evidence and ignores a close negative`, () => {
    const rule = ruleFor(item.guide);
    const positive = fileFor(item.guide, item.file, item.source);
    const outcome = run(rule, [positive]);
    validateRuleOutcome(pack.id, rule.id, outcome, [positive], rule.languages);
    assert.equal(outcome.applicable, true);
    assert.equal(outcome.findings.length, 1);
    assert.equal(outcome.findings[0].path, item.file);
    assert.equal(outcome.findings[0].line, item.expectedLine ?? 1);
    assert.ok(outcome.findings[0].evidence.length > 0);
    assert.ok(outcome.findings[0].correction.length > 0);

    const negative = fileFor(item.guide, item.file, item.negative);
    const clean = run(rule, [negative]);
    validateRuleOutcome(pack.id, rule.id, clean, [negative], rule.languages);
    assert.equal(clean.findings.length, 0);
  });

  test(`${item.guide} check ignores comments and literals and abstains outside its supported path`, () => {
    const rule = ruleFor(item.guide);
    const cleanSource = item.guide === 'build-systems' ? '# include_directories(fake)\nset(note "include_directories(fake)")\n'
      : item.guide === 'config-formats' ? '# enabled: on\nenabled: "on"\n'
        : item.guide === 'nix' ? '# with pkgs;\nmessage = "with pkgs;";\n'
          : item.guide === 'terraform' ? '# source = "https://example.invalid/x.git"\noutput "text" { value = "source = \\"https://example.invalid/x.git\\"" }\n'
            : item.guide === 'shaders' ? '// let n = normalize(v);\nconst text = "normalize(v)";\n'
              : item.guide === 'hdl' ? '// `default_nettype wire\n/* `default_nettype wire */\n'
                : '// run<<<grid, block>>>(data);\nconst char* text = "run<<<grid, block>>>(x)";\n';
    const file = fileFor(item.guide, item.file, cleanSource);
    const outcome = run(rule, [file]);
    validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
    assert.equal(outcome.findings.length, 0);

    const unsupported = fileFor('python', `${item.file}.py`, 'unsupported and malformed {\n');
    const abstained = run(rule, [unsupported]);
    validateRuleOutcome(pack.id, rule.id, abstained, [unsupported], rule.languages);
    assert.equal(abstained.applicable, false);
    assert.equal(abstained.findings.length, 0);
  });
}

test('Terraform computed module sources produce an explicit abstention', () => {
  const rule = ruleFor('terraform');
  const file = fileFor('terraform', 'main.tf', 'module "network" {\n  source = local.module_source\n}\n');
  const outcome = run(rule, [file]);
  validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
  assert.equal(outcome.applicable, false);
  assert.equal(outcome.findings.length, 0);
  assert.match(outcome.abstentions[0].reason, /computed module source/);
});

test('Make clean targets are checked separately from CMake and ignore declared phony targets', () => {
  const rule = ruleFor('build-systems');
  const unsafe = fileFor('build-systems', 'Makefile', 'clean:\n\trm -rf build\n');
  const result = run(rule, [unsafe]);
  validateRuleOutcome(pack.id, rule.id, result, [unsafe], rule.languages);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].line, 1);
  const safe = fileFor('build-systems', 'Makefile', '.PHONY: clean\nclean:\n\trm -rf build\n');
  const clean = run(rule, [safe]);
  validateRuleOutcome(pack.id, rule.id, clean, [safe], rule.languages);
  assert.equal(clean.findings.length, 0);
});

test('multiline comments hide Nix, shader, and CUDA rule patterns without hiding later code', () => {
  const scenarios = [
    { guide: 'nix', path: 'flake.nix', source: '/*\nwith pkgs;\n*/\nwith pkgs;\n', expectedLine: 4 },
    { guide: 'shaders', path: 'main.wgsl', source: '/*\nlet n = normalize(v);\n*/\nlet n = normalize(v);\n', expectedLine: 4 },
    { guide: 'gpu-compute', path: 'kernel.cu', source: '/*\nrun<<<grid, block>>>(data);\n*/\nrun<<<grid, block>>>(data);\n', expectedLine: 4 },
  ];
  for (const scenario of scenarios) {
    const rule = ruleFor(scenario.guide);
    const file = fileFor(scenario.guide, scenario.path, scenario.source);
    const outcome = run(rule, [file]);
    validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
    assert.equal(outcome.findings.length, 1);
    assert.equal(outcome.findings[0].line, scenario.expectedLine);
  }
});

test('block-commented HDL directives do not suppress a missing directive finding', () => {
  const rule = ruleFor('hdl');
  const commented = fileFor('hdl', 'top.sv', '/*\n`default_nettype none\n*/\nmodule top;\nendmodule\n');
  const missing = run(rule, [commented]);
  validateRuleOutcome(pack.id, rule.id, missing, [commented], rule.languages);
  assert.equal(missing.findings.length, 1);

  const active = fileFor('hdl', 'top.sv', '/*\n`default_nettype wire\n*/\n`default_nettype none\nmodule top;\nendmodule\n');
  const present = run(rule, [active]);
  validateRuleOutcome(pack.id, rule.id, present, [active], rule.languages);
  assert.equal(present.findings.length, 0);
});

test('Nix indented strings, CMake bracket comments, and Terraform block comments stay masked', () => {
  const nixRule = ruleFor('nix');
  const nixFile = fileFor('nix', 'flake.nix', "''\nwith pkgs;\n''\nwith pkgs;\n");
  const nix = run(nixRule, [nixFile]);
  validateRuleOutcome(pack.id, nixRule.id, nix, [nixFile], nixRule.languages);
  assert.equal(nix.findings.length, 1);
  assert.equal(nix.findings[0].line, 4);

  const cmakeRule = ruleFor('build-systems');
  const cmakeFile = fileFor('build-systems', 'CMakeLists.txt', '#[=[\ninclude_directories(fake)\n]=]\ninclude_directories(real)\n');
  const cmake = run(cmakeRule, [cmakeFile]);
  validateRuleOutcome(pack.id, cmakeRule.id, cmake, [cmakeFile], cmakeRule.languages);
  assert.equal(cmake.findings.length, 1);
  assert.equal(cmake.findings[0].line, 4);

  const terraformRule = ruleFor('terraform');
  const terraformSource = '/*\nmodule "fake" {\n  source = "https://example.invalid/fake.git"\n}\n*/\nmodule "real" {\n  source = "https://example.invalid/real.git"\n}\n';
  const terraformFile = fileFor('terraform', 'main.tf', terraformSource);
  const terraform = run(terraformRule, [terraformFile]);
  validateRuleOutcome(pack.id, terraformRule.id, terraform, [terraformFile], terraformRule.languages);
  assert.equal(terraform.findings.length, 1);
  assert.equal(terraform.findings[0].line, 7);
});

test('CMake long bracket comments and bracket arguments hide embedded commands', () => {
  const rule = ruleFor('build-systems');
  const equals = '='.repeat(40);
  const source = `#[${equals}[\ninclude_directories(commented)\n]${equals}]\nset(note [=[\ninclude_directories(literal)\n]=])\ninclude_directories(real)\n`;
  const file = fileFor('build-systems', 'CMakeLists.txt', source);
  const outcome = run(rule, [file]);
  validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
  assert.equal(outcome.findings.length, 1);
  assert.equal(outcome.findings[0].line, 7);
});

test('Terraform heredocs and CUDA raw strings hide fake module and launch syntax', () => {
  const terraformRule = ruleFor('terraform');
  const terraformFile = fileFor('terraform', 'main.tf', 'locals {\n  text = <<-EOT\nmodule "fake" {\n  source = "https://example.invalid/fake.git"\n}\nEOT\n}\nmodule "real" {\n  source = "https://example.invalid/real.git"\n}\n');
  const terraform = run(terraformRule, [terraformFile]);
  validateRuleOutcome(pack.id, terraformRule.id, terraform, [terraformFile], terraformRule.languages);
  assert.equal(terraform.findings.length, 1);
  assert.equal(terraform.findings[0].line, 9);

  const cudaRule = ruleFor('gpu-compute');
  const cudaFile = fileFor('gpu-compute', 'kernel.cu', 'const char* text = u8R"xyz(\" embedded\nrun<<<fakeGrid, fakeBlock>>>(data);\n)xyz";\nrun<<<grid, block>>>(data);\n');
  const cuda = run(cudaRule, [cudaFile]);
  validateRuleOutcome(pack.id, cudaRule.id, cuda, [cudaFile], cudaRule.languages);
  assert.equal(cuda.findings.length, 1);
  assert.equal(cuda.findings[0].line, 4);
});

test('unterminated CMake bracket, Terraform heredoc, and CUDA raw string forms abstain', () => {
  const casesToAbstain = [
    { guide: 'build-systems', path: 'CMakeLists.txt', source: '#[==[\ninclude_directories(fake)\n' },
    { guide: 'terraform', path: 'main.tf', source: 'locals { text = <<-EOT\nmodule "fake" {\n source = "https://example.invalid/fake.git"\n}\n' },
    { guide: 'gpu-compute', path: 'kernel.cu', source: 'const char* text = R"tag(\nrun<<<fakeGrid, fakeBlock>>>(data);\n' },
  ];
  for (const item of casesToAbstain) {
    const rule = ruleFor(item.guide);
    const file = fileFor(item.guide, item.path, item.source);
    const outcome = run(rule, [file]);
    validateRuleOutcome(pack.id, rule.id, outcome, [file], rule.languages);
    assert.equal(outcome.applicable, false);
    assert.equal(outcome.findings.length, 0);
    assert.ok(outcome.abstentions.length > 0);
  }
});

test('mixed guide and unsupported inputs preserve one applicability row per file', () => {
  const rule = ruleFor('nix');
  const files = [fileFor('nix', 'flake.nix', 'with pkgs;\n'), fileFor('python', 'script.py', 'with pkgs;\n')];
  const outcome = run(rule, files);
  validateRuleOutcome(pack.id, rule.id, outcome, files, rule.languages);
  assert.equal(outcome.perFileApplicability.length, 2);
  assert.deepEqual(outcome.perFileApplicability.map((row) => row.applicable), [true, false]);
});
