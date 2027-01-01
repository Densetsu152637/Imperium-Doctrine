import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main } from '../../scripts/code-audit/core/cli.mjs';
import { cases as systemCases } from './rules/systems/cases.mjs';
import { cases as webCases } from './rules/web/fixtures.mjs';

const cases = [
  // Native-language checks, including the previously uncovered Blood guide.
  ['blood', '.blood', 'crypto.hash(value)', 'hash(value)', '"unfinished'],
  ['go', '.go', 'result, _ := read()\n', 'result, err := read()\nif err != nil { return err }', 'text := "unfinished'],
  ['crystal', '.cr', 'value.not_nil!\n', 'value.try(&.to_s)\n', 'text = "unfinished'],
  ['julia', '.jl', '@inbounds values[i]\n', 'values[i]\n', 'text = "unfinished'],
  ['r', '.r', 'for (i in 1:length(items)) {}\n', 'for (item in seq_along(items)) {}\n', 'text <- "unfinished'],
  ['matlab-octave', '.mlx', 'value = eval(expression);\n', 'value = parse(expression);\n', 'text = "unfinished'],
  ['fortran', '.f90', 'real*8 :: value\n', 'real(kind=real64) :: value\n', 'character(*) :: text = "unfinished'],
  ['cobol', '.cbl', '           GO TO NEXT-STEP.\n', '           PERFORM NEXT-STEP.\n', '           DISPLAY "unfinished'],

  ...systemCases.map((item) => [item.guide, item.extension, item.positive, item.negative, item.malformed]),

  ['haskell', '.hs', 'value = head items\n', 'value = case items of [] -> Nothing; x:_ -> Just x\n', 'value = "unfinished'],
  ['fsharp', '.fs', 'let value = ref(0)\n', 'let value = 0\n', 'let value = "unfinished'],
  ['ocaml', '.ml', 'let value = Obj.magic input\n', 'let value = input\n', 'let value = "unfinished'],
  ['elm', '.elm', 'value = Debug.log "state" model\n', 'value = model\n', 'value = "unfinished'],
  ['beam', '.ex', 'value = String.to_atom(input)\n', 'value = String.to_existing_atom(input)\n', 'value = "unfinished'],
  ['clojure', '.clj', '(clojure.core/read-string input)\n', '(clojure.edn/read-string input)\n', '(read-string input'],
  ['lisp-family', '.lisp', '#.(dangerous-form)\n', '(safe-form)\n', '(print "unfinished'],
  ['prolog', '.pro', 'assertz(item(value))\n', 'item(value)\n', 'item("unfinished'],

  ['csharp', '.cs', 'var value = task.Result;\n', 'var value = await task;\n', 'var text = "unfinished'],
  ['java', '.java', 'var input = new ObjectInputStream(stream);\n', 'var input = jsonReader.read(stream);\n', 'var text = "unfinished'],
  ['kotlin', '.kt', 'val value = item!!\n', 'val value = item ?: return\n', 'val text = "unfinished'],
  ['scala', '.scala', 'val value: String = null\n', 'val value: Option[String] = None\n', 'val text = "unfinished'],
  ['groovy', '.gradle', 'tasks.create("compile")\n', 'tasks.register("compile")\n', 'def text = "unfinished'],
  ['dart', '.dart', 'print(item!.field);\n', 'print(item?.field);\n', 'final text = "unfinished'],
  ['swift', '.swift', 'let value = try! load()\n', 'let value = try load()\n', 'let text = "unfinished'],
  ['objective-c', '.mm', '@property (nonatomic, strong) NSString *name;\n', '@property (nonatomic, copy) NSString *name;\n', 'NSString *text = @"unfinished'],
  ['vbnet', '.vb', 'Option Strict Off\n', 'Option Strict On\n', 'Dim text = "unfinished'],

  ['build-systems', 'CMakeLists.txt', 'include_directories(include)\n', 'target_include_directories(app PRIVATE include)\n', 'set(note "unfinished'],
  ['config-formats', '.yaml', 'enabled: on\n', 'enabled: "on"\n', 'note: "unfinished'],
  ['nix', '.nix', 'with pkgs;\n', 'let tool = pkgs.git; in tool\n', 'note = "unfinished'],
  ['terraform', '.tf', 'module "network" {\n source = "https://example.invalid/network.git"\n}\n', 'module "network" {\n source = "https://example.invalid/network.git?ref=0123456789abcdef"\n}\n', 'locals { note = "unfinished'],
  ['shaders', '.wgsl', 'let n = normalize(v);\n', 'if (length(v) > 0.0) {\n  let n = normalize(v);\n}\n', 'let note = "unfinished'],
  ['hdl', '.sv', 'module top;\nendmodule\n', '`default_nettype none\nmodule top;\nendmodule\n', 'module top; /* unfinished'],
  ['gpu-compute', '.cu', 'run<<<grid, block>>>(data);\n', 'run<<<grid, block>>>(data);\nauto error = cudaGetLastError();\n', 'const char* note = "unfinished'],

  ...webCases.map((item) => [item.guide, path.extname(item.path), item.positive, item.negative, item.malformed]),

  ['typescript-javascript', '.ts', [
    'function load(state: WidgetState) { return state.name + state.count; }',
    'function save(state: WidgetState) { return state.name + state.count; }',
    'function reset(state: WidgetState) { return state.name + state.count; }',
    'class Reader { open() {} close() {} }', 'class Writer { open() {} close() {} }',
    'function use(value: Reader | Writer) { value.open(); }',
    'class Root {}', 'class Branch extends Root {}', 'class Stem extends Branch {}', 'class Leaf extends Stem {}',
    'console.log("debug"); eval(input);',
  ].join('\n'), 'function load(input: string) { return input; }\nclass One { open() {} }\nconsole.warn("ready");\n', 'function broken( {\n'],
  ['python', '.py', 'value = eval(expression)\n', 'value = parse(expression)\n', 'value = "unfinished'],
  ['ruby', '.rb', 'value = eval(input)\n', 'value = parse(input)\n', 'value = "unfinished'],
  ['perl', '.pm', 'my $value = eval $input;\n', 'my $value = parse($input);\n', 'my $value = "unfinished'],
  ['php', '.php', '<?php eval($input);', '<?php $value = parse($input);', '<?php $value = "unfinished'],
  ['lua', '.lua', 'value = load(input)\n', 'value = parse(input)\n', 'value = "unfinished'],
  ['powershell', '.ps1', 'Invoke-Expression $input\n', 'Invoke-Command -ArgumentList $input\n', '$text = "unfinished'],
  ['shell', '.sh', 'eval "$input"\n', 'printf %s "$input"\n', 'text="unfinished'],
];

const expectedPacks = new Map();
function assignPack(packId, guides) {
  for (const guide of guides) expectedPacks.set(guide, [...(expectedPacks.get(guide) ?? []), packId]);
}
assignPack('guide-native', ['blood', 'go', 'crystal', 'julia', 'r', 'matlab-octave', 'fortran', 'cobol']);
assignPack('guide-systems', systemCases.map((item) => item.guide));
assignPack('guide-functional', ['haskell', 'fsharp', 'ocaml', 'elm', 'beam', 'clojure', 'lisp-family', 'prolog']);
assignPack('guide-managed', ['csharp', 'java', 'kotlin', 'scala', 'groovy', 'dart', 'swift', 'objective-c', 'vbnet']);
assignPack('guide-build', ['build-systems', 'config-formats', 'nix', 'terraform', 'shaders', 'hdl', 'gpu-compute']);
assignPack('guide-web', webCases.map((item) => item.guide));
assignPack('guide-dynamic', ['typescript-javascript', 'python', 'ruby', 'perl', 'php', 'lua', 'powershell', 'shell']);
assignPack('standards', ['typescript-javascript']);
assignPack('structure', ['typescript-javascript']);

function fixturePath(guide, kind, extension) {
  const name = guide === 'build-systems' && extension === 'CMakeLists.txt' ? extension : `${guide}-${kind}${extension}`;
  return path.join(guide, kind, name);
}

test('every indexed guide has an exercised production CLI rule with positive, near-miss, and malformed evidence', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'code-audit-guide-coverage-'));
  try {
    const positivePaths = new Map();
    const nearMissPaths = new Map();
    const malformedPaths = new Map();
    for (const [guide, extension, positive, nearMiss, malformed] of cases) {
      for (const [kind, source] of [['positive', positive], ['near', nearMiss], ['malformed', malformed]]) {
        const relative = fixturePath(guide, kind, extension);
        await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
        await writeFile(path.join(root, relative), source, 'utf8');
        if (kind === 'positive') positivePaths.set(guide, relative.replaceAll(path.sep, '/'));
        if (kind === 'near') nearMissPaths.set(guide, relative.replaceAll(path.sep, '/'));
        if (kind === 'malformed') malformedPaths.set(guide, relative.replaceAll(path.sep, '/'));
      }
    }

    let stdout = '';
    let stderr = '';
    const code = await main([root, '--json'], {
      stdout: { write: (value) => { stdout += value; } },
      stderr: { write: (value) => { stderr += value; } },
    });
    assert.equal(code, 0, stderr);
    const report = JSON.parse(stdout);
    const byGuide = new Map(report.coverage.guides.map((entry) => [entry.guide, entry]));
    assert.equal(byGuide.size, cases.length);
    assert.equal(byGuide.size, 55, 'the scanner coverage must include every checked-in code guide');

    for (const [guide] of cases) {
      const entry = byGuide.get(guide);
      assert.ok(entry, `${guide} appears in the production CLI coverage`);
      assert.ok(entry.rules.length > 0, `${guide} has a registered executable rule`);
      assert.equal(entry.status, 'partial', `${guide} is exercised, not silently unsupported`);
      for (const packId of expectedPacks.get(guide) ?? []) {
        assert.ok(entry.rules.some((rule) => rule.packId === packId), `${guide} retains its ${packId} producer pack`);
      }
      const positivePath = positivePaths.get(guide);
      const nearPath = nearMissPaths.get(guide);
      const malformedPath = malformedPaths.get(guide);
      for (const rule of entry.rules) {
        const result = report.packs.find((item) => item.packId === rule.packId && item.ruleId === rule.ruleId);
        assert.ok(result, `${guide} ${rule.packId}/${rule.ruleId} ran through the registered rule runner`);
        assert.ok(result.findings.some((finding) => finding.path === positivePath), `${guide} ${rule.ruleId} recognizes its positive case`);
        assert.ok(!result.findings.some((finding) => finding.path === nearPath), `${guide} ${rule.ruleId} ignores its near-miss`);
        assert.ok(!result.findings.some((finding) => finding.path === malformedPath), `${guide} ${rule.ruleId} does not report malformed input`);
        assert.ok(result.abstentions.some((item) => item.path === malformedPath) || result.perFileApplicability.some((item) => item.path === malformedPath && !item.applicable), `${guide} ${rule.ruleId} marks malformed input as uncertain or inapplicable`);
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
