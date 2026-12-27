import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-procedures-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const suite = join(root, 'tests', 'check-docs');
  mkdirSync(suite, { recursive: true });
  copyFileSync(join(import.meta.dirname, 'index.js'), join(suite, 'index.js'));
  copyFileSync(join(import.meta.dirname, '..', 'sandbox-home.mjs'), join(suite, '..', 'sandbox-home.mjs'));
  // Stub the existing suites to exercise the actual entry without recursively running this test.
  for (const name of readdirSync(import.meta.dirname).filter((name) => name.endsWith('.mjs'))) {
    writeFileSync(join(suite, name), '');
  }
  writeFileSync(join(suite, 'cases.mjs'), passingTest('existing docs case'));
  return { root, procedures: join(suite, 'procedures') };
}

function passingTest(name) {
  return `import test from 'node:test'; test(${JSON.stringify(name)}, () => {});`;
}

function runSuite(root) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/check-docs'], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  assert.ifError(run.error);
  return { status: run.status, output: run.stdout + run.stderr };
}

function createLink(t, target, path, type) {
  try {
    symlinkSync(target, path, type);
    return true;
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    t.skip('Windows does not allow this process to create the link');
    return false;
  }
}

test('the docs command still runs the existing cases when procedures are absent', (t) => {
  const { root } = fixture(t);
  const { status, output } = runSuite(root);
  assert.equal(status, 0, output);
  assert.match(output, /^ok \d+ - existing docs case$/m);
});

test('the docs command collects only direct .mjs files in name order', (t) => {
  const { root, procedures } = fixture(t);
  mkdirSync(join(procedures, 'nested.mjs'), { recursive: true });
  writeFileSync(join(procedures, 'z.mjs'), passingTest('procedure second'));
  writeFileSync(join(procedures, 'a #.mjs'), passingTest('procedure first'));
  const excluded = 'throw new Error("excluded file was imported");';
  writeFileSync(join(procedures, 'ignored.js'), excluded);
  writeFileSync(join(procedures, 'nested.mjs', 'index.mjs'), excluded);
  const { status, output } = runSuite(root);
  assert.equal(status, 0, output);
  const names = Array.from(output.matchAll(/^ok \d+ - (procedure \w+)$/gm), ([, name]) => name);
  assert.deepEqual(names, ['procedure first', 'procedure second']);
});

test('the docs command ignores a linked procedure directory', (t) => {
  const { root, procedures } = fixture(t);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'linked.mjs'), passingTest('linked procedure'));
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  if (!createLink(t, outside, procedures, type)) return;
  const { status, output } = runSuite(root);
  assert.equal(status, 0, output);
  assert.match(output, /^ok \d+ - existing docs case$/m);
  assert.doesNotMatch(output, /linked procedure/);
});

test('the docs command ignores linked procedure files', (t) => {
  const { root, procedures } = fixture(t);
  mkdirSync(procedures);
  const outside = join(root, 'outside.mjs');
  writeFileSync(outside, passingTest('linked procedure'));
  if (!createLink(t, outside, join(procedures, 'linked.mjs'), 'file')) return;
  const { status, output } = runSuite(root);
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /linked procedure/);
});

test('the docs command reports an import failure and a later procedure test failure', (t) => {
  const { root, procedures } = fixture(t);
  mkdirSync(procedures);
  writeFileSync(join(procedures, 'a-unloadable.mjs'), "import './missing-dependency.mjs';");
  writeFileSync(join(procedures, 'z-failure.mjs'), `
    import assert from 'node:assert/strict';
    import test from 'node:test';
    test('failing procedure', () => assert.equal(1, 2));
  `);
  const { status, output } = runSuite(root);
  assert.equal(status, 1, output);
  assert.match(output, /missing-dependency\.mjs/);
  assert.match(output, /^not ok \d+ - failing procedure$/m);
  const failures = Array.from(output.matchAll(/^not ok \d+ - (.+)$/gm), ([, name]) => name);
  assert.deepEqual(failures, ['import procedure a-unloadable.mjs', 'failing procedure']);
});
