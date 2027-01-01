import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { collectFiles } from '../../scripts/code-audit/core/files.mjs';
import { buildGraph } from '../../scripts/code-audit/core/graph.mjs';

const fixtures = [
  ['ada', 'source.adb'], ['assembly', 'source.s'], ['beam', 'source.erl'], ['build-systems', 'Makefile'], ['c', 'source.c'],
  ['clojure', 'source.clj'], ['cobol', 'source.cbl'], ['config-formats', 'service.compose.yaml'], ['cpp', 'source.cpp'], ['crystal', 'source.cr'],
  ['csharp', 'source.cs'], ['css', 'source.scss'], ['d', 'source.d'], ['dart', 'source.dart'], ['elm', 'source.elm'],
  ['fortran', 'source.f90'], ['fsharp', 'source.fsx'], ['go', 'source.go'], ['godot-scene', 'source.gd'], ['gpu-compute', 'kernel.cu'],
  ['groovy', 'source.groovy'], ['haskell', 'source.hs'],
  ['hdl', 'source.sv'], ['html', 'source.html'], ['java', 'source.java'], ['julia', 'source.jl'], ['kotlin', 'source.kt'],
  ['lisp-family', 'source.rkt'], ['lua', 'source.lua'], ['matlab-octave', 'source.mlx'], ['nim', 'source.nim'], ['nix', 'source.nix'],
  ['objective-c', 'source.mm'], ['ocaml', 'source.ml'], ['perl', 'source.pm'], ['php', 'source.php'], ['powershell', 'source.ps1'],
  ['prolog', 'source.pro'], ['python', 'source.py'], ['r', 'source.R'], ['react', 'Component.tsx'], ['ruby', 'source.rb'],
  ['rust', 'source.rs'], ['scala', 'source.scala'], ['shaders', 'source.glsl'], ['shell', 'source.sh'], ['solidity', 'source.sol'],
  ['sql', 'source.sql'], ['swift', 'source.swift'], ['terraform', 'main.tf'], ['typescript-javascript', 'source.ts'],
  ['vbnet', 'source.vb'], ['webassembly', 'module.wat'], ['zig', 'source.zig'], ['blood', 'source.blood'],
];

async function withTemp(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'doctrine-code-audit-scan-'));
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test('maps every coding guide to a representative source filename deterministically', async () => withTemp(async (root) => {
  for (const [, name] of fixtures) await writeFile(path.join(root, name), "import './target.js';\n");
  await writeFile(path.join(root, 'Component.jsx'), "import './target.js';\n");
  await writeFile(path.join(root, 'CMakeLists.txt'), 'project(scan)\n');
  await writeFile(path.join(root, 'target.js'), 'export const target = true;\n');
  await writeFile(path.join(root, 'unknown.scan-source'), 'import(runtimeTarget);\n');

  const first = await collectFiles(root);
  const second = await collectFiles(root);
  const mapped = new Map(first.files.map((file) => [path.posix.basename(file.path), file.language]));
  for (const [guide, name] of fixtures) assert.equal(mapped.get(name), guide === 'typescript-javascript' || guide === 'react' ? 'javascript-family' : guide, name);
  assert.equal(mapped.get('Component.jsx'), 'javascript-family');
  assert.equal(mapped.get('cmakelists.txt'), 'build-systems');
  assert.equal(mapped.has('unknown.scan-source'), false);
  assert.deepEqual(first.files.map((file) => file.path), second.files.map((file) => file.path));
  assert.deepEqual(first.unsupportedFileCounts, second.unsupportedFileCounts);
  assert.deepEqual(first.errors, []);
}));

test('maps the supported HTML and Verilog extension variants', async () => withTemp(async (root) => {
  for (const name of ['top.v', 'shared.vh', 'top.sv', 'shared.svh', 'page.html', 'page.htm']) await writeFile(path.join(root, name), 'source text\n');
  const scan = await collectFiles(root);
  const languages = new Map(scan.files.map((file) => [file.path, file.language]));
  for (const name of ['top.v', 'shared.vh', 'top.sv', 'shared.svh']) assert.equal(languages.get(name), 'hdl');
  for (const name of ['page.html', 'page.htm']) assert.equal(languages.get(name), 'html');
}));

test('ambiguous extensions abstain and are counted without creating graph facts', async () => withTemp(async (root) => {
  for (const name of ['header.h', 'module.m', 'rules.pl', 'kernel.cl']) await writeFile(path.join(root, name), "import './target.js';\n");
  await writeFile(path.join(root, 'known.py'), "import './target.js';\n");
  await writeFile(path.join(root, 'unknown.scan-source'), "import './target.js';\n");
  await writeFile(path.join(root, 'target.js'), 'export const target = true;\n');

  const scan = await collectFiles(root);
  assert.deepEqual(scan.files.map((file) => file.path), ['known.py', 'target.js']);
  assert.deepEqual(scan.unsupportedFileCounts, { '.cl': 1, '.h': 1, '.m': 1, '.pl': 1 });
  const graph = buildGraph(scan.files);
  assert.deepEqual(graph.nodes, ['target.js']);
  assert.deepEqual(graph.edges, []);
  assert.deepEqual(graph.unresolved, []);
}));

test('the dependency graph only parses JavaScript-family source', () => {
  const files = [
    { path: 'main.ts', source: "import './target.js';\n", language: 'javascript-family' },
    { path: 'target.js', source: 'export const target = true;\n', language: 'javascript-family' },
    { path: 'source.py', source: "import './missing.js'\n", language: 'python' },
    { path: 'source.cu', source: "import './missing.js';\n", language: 'gpu-compute' },
  ];
  const graph = buildGraph(files);
  assert.deepEqual(graph.nodes, ['main.ts', 'target.js']);
  assert.deepEqual(graph.edges.map(({ from, to }) => [from, to]), [['main.ts', 'target.js']]);
  assert.deepEqual(graph.unresolved, []);
});

test('file and total byte bounds report paths without reading oversized input', async () => withTemp(async (root) => {
  await mkdir(path.join(root, 'nested'));
  await writeFile(path.join(root, 'nested', 'z-large.py'), 'x'.repeat(12));
  await writeFile(path.join(root, 'a-small.py'), 'ok');
  const fileBound = await collectFiles(root, { maxFileBytes: 8 });
  assert.deepEqual(fileBound.errors, [{ path: 'nested/z-large.py', reason: 'File exceeds 8 byte limit.' }]);
  assert.deepEqual(fileBound.files.map((file) => file.path), ['a-small.py']);
  const totalBound = await collectFiles(root, { maxTotalBytes: 8 });
  assert.equal(totalBound.files.length, 1);
  assert.equal(totalBound.errors.length, 1);
  assert.match(totalBound.errors[0].reason, /remaining source was not scanned/);
}));
