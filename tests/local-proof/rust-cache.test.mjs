import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preflightRustFlags, rustFlagProblem } from '../../scripts/local-rust-cache-config.mjs';
import { rustcCommands, validRustProof } from '../../scripts/local-rust-cache.mjs';

const gate = fileURLToPath(new URL('../../scripts/local-rust-cache.mjs', import.meta.url));
const proof = fileURLToPath(new URL('../../scripts/local-proof.mjs', import.meta.url));
const platform = { skip: process.platform === 'win32' && 'Recording executables use POSIX shebangs' };

test('effective Rust flag checks distinguish compiler options from incremental-like names and paths', () => {
  for (const flags of [
    ['-Cincremental=target/inc'], ['-C', 'incremental=target/inc'],
    ['--codegen=incremental=target/inc'], ['--codegen', 'incremental=target/inc'],
  ]) {
    assert.match(rustFlagProblem(flags), /incremental compiler flag/);
  }
  assert.match(rustFlagProblem(['@compiler options.txt']), /Rust response file/);
  const nearMisses = ['src/incremental@name.rs', '--crate-name', 'incremental', '--cfg=incremental', '-Cmetadata=incremental', '-C', 'debuginfo=0'];
  assert.equal(rustFlagProblem(nearMisses), null);

  const check = (command, flags = {}) => preflightRustFlags(command, flags);
  for (const env of [
    { RUSTFLAGS: '-Cincremental=target/inc' },
    { CARGO_ENCODED_RUSTFLAGS: '-C\x1fincremental=target/inc' },
    { CARGO_ENCODED_RUSTFLAGS: '--codegen=incremental=target/inc' },
    { CARGO_BUILD_RUSTFLAGS: '-C incremental=target/inc' },
  ]) assert.throws(() => check(['cargo', 'check'], env), /incremental compiler flag/);
  assert.throws(() => check(['cargo', 'check'], { CARGO_ENCODED_RUSTFLAGS: '@flags with spaces.rsp' }), /Rust response file/);
  assert.throws(() => check(['cargo', 'rustc', '--', '-Cincremental=target/inc']), /incremental compiler flag/);
  assert.throws(() => check(['rustc', 'src.rs', '@options.rsp']), /Rust response file/);
  assert.doesNotThrow(() => check(['cargo', 'check'], { RUSTFLAGS: '-Cmetadata=incremental' }));
  assert.doesNotThrow(() => check(['cargo', 'check'], { RUSTFLAGS: '-Cincremental=ignored', CARGO_ENCODED_RUSTFLAGS: '-Cdebuginfo=0' }));
  assert.doesNotThrow(() => check(['cargo', 'test', '--', '@test-input']));
  assert.doesNotThrow(() => check(['rustc', ...nearMisses]));
});

test('Cargo verbose compiler observations validate quoted flags and response-only invocations', () => {
  const cache = 'C:/compiler cache/sccache.exe';
  const quote = String.fromCharCode(96);
  const observe = (args) => rustcCommands('     Running ' + quote + '"' + cache + '" "C:/toolchain/bin/rustc.exe" ' + args + quote, cache);
  for (const flags of ['-Cincremental=target/inc', '-C "incremental=target/inc with spaces"', '--codegen=incremental=target/inc']) {
    const blocked = observe('--crate-name test ' + flags);
    assert.equal(blocked.uncovered, true);
    assert.equal(blocked.compiled, 0);
    assert.match(blocked.flagProblem, /incremental compiler flag/);
  }
  const responseOnly = observe('"@compiler args.rsp"');
  assert.equal(responseOnly.uncovered, true);
  assert.match(responseOnly.flagProblem, /Rust response file/);
  assert.equal(observe('--crate-name incremental -Cmetadata=incremental "src/has @ sign.rs"').compiled, 1);
});

test('Rust receipt verification requires the effective flag audit and refuses explicit response files', () => {
  const command = ['rustc', 'src.rs', '-Cdebuginfo=0'];
  const result = { scope: 'whole-job', exitCode: 0, compiled: 1, fresh: 0, routes: 1, routeDigest: 'a'.repeat(64), verified: true, effectiveFlagsChecked: true, artifactEmitted: true };
  assert.equal(validRustProof(result, command), true);
  assert.equal(validRustProof({ ...result, artifactEmitted: undefined }, command), false);
  assert.equal(validRustProof(result, [...command, '-Cmetadata=help']), true);
  assert.equal(validRustProof(result, [...command, '--error-format=human']), false);
  for (const diagnostics of [['-C', 'help'], ['-Chelp'], ['-W', 'help'], ['-Whelp'], ['-C', 'passes=list'], ['-Cpasses=list']]) {
    assert.equal(validRustProof({ ...result, artifactEmitted: false, compiled: 0 }, [...command, ...diagnostics]), false);
  }
  assert.equal(validRustProof({ ...result, effectiveFlagsChecked: undefined }, command), false);
  assert.equal(validRustProof(result, [...command, '@additional options.rsp']), false);
  assert.equal(validRustProof(result, [...command, '-Cincremental=target/inc']), false);
  assert.equal(validRustProof(result, [...command, '-C', 'incremental=target/inc']), false);
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doctrine-cache-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tools = path.join(root, 'bin');
  const cwd = path.join(root, 'repo');
  fs.mkdirSync(tools);
  fs.mkdirSync(cwd);
  const script = (name, text) => fs.writeFileSync(path.join(tools, name), '#!/bin/sh\n' + text, { mode: 0o755 });
  script('sccache', [
    'case "$1" in',
    '  --version) echo sccache-fixture;;',
    '  --show-stats) printf "Compile requests 0\\nCache hits 0\\nCache misses 0\\nNon-cacheable calls 0\\n";;',
    '  *) printf "%s\\n" "$CARGO_INCREMENTAL" >> "$CACHE_FIXTURE_LOG"; "$@";;',
    'esac',
  ].join('\n'));
  script('rustc', [
    'if [ "$1" = --unseen-fixture ]; then echo unseen >> "$CACHE_FIXTURE_LOG"; fi',
    'case " $* " in',
    '  *" -C help "*|*" -Chelp "*|*" -W help "*|*" -Whelp "*|*" -C passes=list "*|*" -Cpasses=list "*|*" --version "*)',
    '    echo "fixture compiler help";;',
    '  *" src.rs "*" --json=artifacts "*)',
    '    case "$CACHE_FIXTURE_ARTIFACT_MODE" in',
    '      dep-info)',
    '        printf dependencies > "$CACHE_FIXTURE_ARTIFACT.d"',
    '        printf \'{"$message_type":"artifact","emit":"dep-info","artifact":"%s"}\\n\' "$CACHE_FIXTURE_ARTIFACT.d" >&2;;',
    '      missing-file)',
    '        printf \'{"$message_type":"artifact","emit":"metadata","artifact":"%s"}\\n\' "$CACHE_FIXTURE_ARTIFACT.missing" >&2;;',
    '      *)',
    '        printf artifact > "$CACHE_FIXTURE_ARTIFACT"',
    '        printf \'{"$message_type":"artifact","emit":"metadata","artifact":"%s"}\\n\' "$CACHE_FIXTURE_ARTIFACT" >&2;;',
    '    esac;;',
    'esac',
    'exit 0',
  ].join('\n'));
  script('cargo', [
    'if [ "$1" = metadata ]; then exit 0; fi',
    'if [ "$CACHE_FIXTURE_MODE" = fresh ]; then',
    '  echo \'{"reason":"compiler-artifact","fresh":true}\'',
    '  exit 0',
    'fi',
    'if [ "$CACHE_FIXTURE_MODE" = failed ]; then exit 17; fi',
    'if [ "$CACHE_FIXTURE_MODE" = build-script ]; then echo \'{"reason":"build-script-executed"}\'; fi',
    'if [ "$CACHE_FIXTURE_MODE" = bypass ]; then',
    '  echo "     Running rustc --crate-name unwrapped" >&2',
    '  rustc --crate-name unwrapped',
    'else',
    '  echo "     Running $RUSTC_WRAPPER rustc --crate-name wrapped $CACHE_FIXTURE_OBSERVED_FLAGS" >&2',
    '  "$RUSTC_WRAPPER" rustc --crate-name wrapped',
    'fi',
    'echo \'{"reason":"compiler-artifact","fresh":false}\'',
    'if [ "$1" = test ] && [ "$CACHE_FIXTURE_MODE" = test-child ]; then rustc --unseen-fixture; fi',
  ].join('\n'));
  const log = path.join(root, 'calls.log');
  const env = {
    ...process.env, CARGO_HOME: root, PATH: tools + path.delimiter + process.env.PATH,
    CACHE_FIXTURE_LOG: log, CACHE_FIXTURE_ARTIFACT: path.join(root, 'compiled.rmeta'),
  };
  for (const key of Object.keys(env)) {
    if (/^(?:(?:CARGO_BUILD_)?RUSTC_(?:WORKSPACE_)?WRAPPER|RUSTFLAGS|CARGO_ENCODED_RUSTFLAGS)$/i.test(key)) delete env[key];
  }
  const run = (tool, args, extraEnv) => spawnSync(process.execPath, [tool, ...args], { cwd, env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 10000 });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  return { root, cwd, tools, log, run, git };
}

function approvedReceipt(f, command, nested) {
  const digest = f.run(gate, ['plan', ...(nested ? ['--plan', nested] : []), '--', ...command]);
  assert.equal(digest.status, 0, digest.stderr);
  const file = path.join(f.root, 'plan-approved.json');
  const out = path.join(f.root, 'scope-proof.json');
  const head = f.git('rev-parse', 'HEAD');
  fs.writeFileSync(file, JSON.stringify({
    run: 'scope-proof-1', head, worktree: fs.realpathSync(f.cwd),
    commands: [{ command, kind: 'rust', routeDigest: digest.stdout.trim() }],
  }));
  return {
    out, run: (env) => f.run(proof, [
      'run', '--out', out, '--base', 'HEAD', '--affected', 'crate: changed', '--approved-plan', file,
      ...(nested ? ['--rust-plan', nested] : []), '--', ...command,
    ], env),
    verify: () => f.run(proof, ['verify', out, '--head', head, '--expect', 'rust', '--approved-plan', file]),
  };
}

test('a nested package command must go through both planned Rust routes', platform, (t) => {
  const f = fixture(t);
  const plan = path.join(f.root, 'plan.json');
  fs.writeFileSync(plan, JSON.stringify([
    { directory: '.', command: ['cargo', 'check'] },
    { directory: '.', command: ['rustc', 'src.rs'] },
  ]));
  fs.writeFileSync(path.join(f.cwd, 'package.json'), JSON.stringify({ scripts: { check: 'node launch.cjs' } }));
  fs.writeFileSync(path.join(f.cwd, 'launch.cjs'), [
    "const { spawnSync } = require('node:child_process');",
    "const child = (...argv) => spawnSync(process.execPath, [process.env.DOCTRINE_RUST_CACHE_GATE, 'child', '--', ...argv], { stdio: 'inherit' });",
    "if (process.env.CACHE_FIXTURE_STRIP) delete process.env.RUSTC_WRAPPER;",
    "child('cargo', 'check');",
    "if (!process.env.CACHE_FIXTURE_OMIT) child('rustc', 'src.rs');",
    "if (process.env.CACHE_FIXTURE_EXTRA) spawnSync('cargo', ['check'], { stdio: 'inherit' });",
  ].join('\n'));
  const command = ['run', '--plan', plan, '--', 'npm', 'run', 'check'];
  const available = spawnSync('npm', ['--version'], { stdio: 'ignore' }).status === 0;
  if (!available) return t.skip('npm is unavailable in this test environment');
  const passed = f.run(gate, command);
  assert.equal(passed.status, 0, passed.stderr);
  assert.deepEqual(fs.readFileSync(f.log, 'utf8').trim().split('\n'), ['0', '0']);
  assert.equal(f.run(gate, command, { CACHE_FIXTURE_OMIT: '1' }).status, 2);
  assert.equal(f.run(gate, command, { CACHE_FIXTURE_STRIP: '1' }).status, 2);
  assert.equal(f.run(gate, command, { CACHE_FIXTURE_MODE: 'bypass' }).status, 2);
  fs.unlinkSync(f.log);
  const extra = f.run(gate, command, { CACHE_FIXTURE_EXTRA: '1' });
  assert.equal(extra.status, 0, extra.stderr);
  assert.deepEqual(fs.readFileSync(f.log, 'utf8').trim().split('\n'), ['0', '0', '0']);
  assert.match(extra.stderr, /"scope":"declared-routes"/);

  f.git('init', '-q');
  f.git('add', 'package.json', 'launch.cjs');
  f.git('commit', '-qm', 'fixture');
  const receipt = approvedReceipt(f, ['npm', 'run', 'check'], plan);
  fs.unlinkSync(f.log);
  const rejected = receipt.run({ CACHE_FIXTURE_EXTRA: '1' });
  assert.deepEqual(fs.readFileSync(f.log, 'utf8').trim().split('\n'), ['0', '0', '0']);
  assert.equal(rejected.status, 2, rejected.stderr);
  assert.match(rejected.stderr, /do not establish whole-job cache coverage/);
  assert.equal(fs.existsSync(receipt.out), false);
});

test('direct Cargo cache checks distinguish fresh, bypass, failed command, and preflight refusal', platform, (t) => {
  const f = fixture(t);
  const command = ['run', '--', 'cargo', 'check'];
  const fresh = f.run(gate, command, { CACHE_FIXTURE_MODE: 'fresh' });
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.equal(fs.existsSync(f.log), false);
  assert.equal(f.run(gate, command, { CACHE_FIXTURE_MODE: 'bypass' }).status, 2);
  for (const flags of ['-Cincremental=target/inc', '-C "incremental=target with spaces"', '--codegen=incremental=target/inc']) {
    const observed = f.run(gate, command, { CACHE_FIXTURE_OBSERVED_FLAGS: flags });
    assert.equal(observed.status, 2, observed.stderr);
    assert.match(observed.stderr, /observed compiler invocation: an incremental compiler flag/);
  }
  const response = f.run(gate, command, { CACHE_FIXTURE_OBSERVED_FLAGS: '"@options with spaces.rsp"' });
  assert.equal(response.status, 2, response.stderr);
  assert.match(response.stderr, /observed compiler invocation: a Rust response file/);
  const nearMiss = f.run(gate, command, { CACHE_FIXTURE_OBSERVED_FLAGS: '-Cmetadata=incremental --cfg ignored@name' });
  assert.equal(nearMiss.status, 0, nearMiss.stderr);
  const script = f.run(gate, command, { CACHE_FIXTURE_MODE: 'build-script' });
  assert.equal(script.status, 0, script.stderr);
  assert.match(script.stderr, /"scope":"compiler-observations"/);
  assert.equal(f.run(gate, ['run', '--', 'rustc', '--version', 'src.rs']).status, 0);
  const failed = f.run(gate, command, { CACHE_FIXTURE_MODE: 'failed' });
  assert.equal(failed.status, 17, failed.stderr);
  assert.match(failed.stderr, /"after":/);
  const wrapper = f.run(gate, command, { RUSTC_WORKSPACE_WRAPPER: 'other' });
  assert.match(wrapper.stderr, /conflicting Cargo wrapper/);
  assert.equal(wrapper.status, 2);
  fs.renameSync(path.join(f.tools, 'sccache'), path.join(f.tools, 'sccache-disabled'));
  const missing = f.run(gate, command, { PATH: f.tools });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing or unusable/);
  assert.equal(f.run(proof, ['run', '--out', 'unused', '--base', 'HEAD', '--affected', 'metadata', '--', 'cargo', 'metadata']).status, 2);
});

test('direct rustc category help and listing stay diagnostic even when older output exists', platform, (t) => {
  const f = fixture(t);
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'fixture');
  const command = ['rustc', 'src.rs', '-Cdebuginfo=0'];
  const compile = approvedReceipt(f, command);
  const done = compile.run();
  assert.equal(done.status, 0, done.stderr);
  assert.equal(compile.verify().status, 0);
  assert.equal(fs.existsSync(path.join(f.root, 'compiled.rmeta')), true);
  assert.equal(JSON.parse(fs.readFileSync(compile.out, 'utf8')).commands[0].cache.artifactEmitted, true);

  for (const flags of [['-C', 'help'], ['-Chelp'], ['-W', 'help'], ['-Whelp'], ['-C', 'passes=list'], ['-Cpasses=list']]) {
    const args = [...command, ...flags];
    const run = f.run(gate, ['run', '--', ...args]);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /fixture compiler help/);
    assert.match(run.stderr, /"compiled":0/);
    const evidence = approvedReceipt(f, args);
    const refused = evidence.run();
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(fs.existsSync(evidence.out), false);
  }
});

test('direct rustc dep-info and notifications for nonexistent artifacts do not earn a receipt', platform, (t) => {
  const f = fixture(t);
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'fixture');
  const command = ['rustc', 'src.rs'];
  const receipt = approvedReceipt(f, command);
  for (const mode of ['dep-info', 'missing-file']) {
    const cold = receipt.run();
    assert.equal(cold.status, 0, cold.stderr);
    assert.equal(receipt.verify().status, 0);

    const env = { CACHE_FIXTURE_ARTIFACT_MODE: mode };
    const local = f.run(gate, ['run', '--', ...command], env);
    assert.equal(local.status, 0, local.stderr);
    assert.match(local.stderr, /"compiled":0/);
    const rejected = receipt.run(env);
    assert.equal(rejected.status, 2, rejected.stderr);
    assert.match(rejected.stderr, /do not establish whole-job cache coverage/);
    assert.equal(fs.existsSync(receipt.out), false);
    assert.equal(receipt.verify().status, 1);
  }

  assert.equal(fs.existsSync(path.join(f.root, 'compiled.rmeta.d')), true);
  assert.equal(fs.existsSync(path.join(f.root, 'compiled.rmeta.missing')), false);
});

test('only observable direct Rust work issues whole-job proof', platform, (t) => {
  const f = fixture(t);
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'fixture');
  const compile = approvedReceipt(f, ['cargo', 'check']);
  for (const mode of [undefined, 'fresh']) {
    const passed = compile.run({ CACHE_FIXTURE_MODE: mode });
    assert.equal(passed.status, 0, passed.stderr);
    assert.equal(compile.verify().status, 0);
    const value = JSON.parse(fs.readFileSync(compile.out, 'utf8'));
    const cache = value.commands[0].cache;
    assert.equal(cache.scope, 'whole-job');
    assert.equal(cache.compiled, Number(mode !== 'fresh'));
    assert.equal(cache.fresh, Number(mode === 'fresh'));
  }
  const incomplete = JSON.parse(fs.readFileSync(compile.out, 'utf8'));
  incomplete.commands[0].cache.scope = 'compiler-observations';
  delete incomplete.digest;
  incomplete.digest = createHash('sha256').update(JSON.stringify(incomplete)).digest('hex');
  fs.writeFileSync(compile.out, JSON.stringify(incomplete));
  assert.equal(compile.verify().status, 1);
  assert.equal(compile.run({ CACHE_FIXTURE_MODE: 'build-script' }).status, 2);
  assert.equal(fs.existsSync(compile.out), false);

  const testRun = approvedReceipt(f, ['cargo', 'test']);
  const rejected = testRun.run({ CACHE_FIXTURE_MODE: 'test-child' });
  assert.match(fs.readFileSync(f.log, 'utf8'), /unseen/);
  assert.match(rejected.stderr, /"scope":"compiler-observations"/);
  assert.equal(rejected.status, 2, rejected.stderr);
  assert.equal(fs.existsSync(testRun.out), false);

  const compileTests = approvedReceipt(f, ['cargo', 'test', '--no-run']);
  const built = compileTests.run();
  assert.equal(built.status, 0, built.stderr);
  assert.equal(compileTests.verify().status, 0);
});

test('Rust receipts require the exact approved plan and a fresh run identity', platform, (t) => {
  const f = fixture(t);
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'fixture');
  const head = f.git('rev-parse', 'HEAD');
  const out = path.join(f.root, 'proof.json');
  const approved = path.join(f.root, 'approved.json');
  const rust = ['cargo', 'check'];
  const digest = f.run(gate, ['plan', '--', ...rust]);
  assert.equal(digest.status, 0, digest.stderr);
  const nonRust = ['node', '-e', '0'];
  const route = { command: rust, kind: 'rust', routeDigest: digest.stdout.trim() };
  const supplemental = { command: nonRust, kind: 'non-rust' };
  const plan = { run: 'proof-run-1', head, worktree: fs.realpathSync(f.cwd), commands: [route, supplemental] };
  const writePlan = (value) => fs.writeFileSync(approved, JSON.stringify(value));
  const record = ['run', '--base', 'HEAD', '--out', out, '--affected', 'crate: changed', '--approved-plan', approved, '--', ...rust, '--', ...nonRust];
  writePlan(plan);
  const passed = f.run(proof, record);
  assert.equal(passed.status, 0, passed.stderr);
  const contents = fs.readFileSync(out, 'utf8');
  assert.ok(!contents.includes(f.root));
  assert.match(contents, /"kind": "rust"/);
  const verify = (...extra) => f.run(proof, ['verify', out, '--head', head, ...extra]);
  const approvedVerification = ['--expect', 'rust', '--approved-plan', approved];
  assert.equal(verify(...approvedVerification).status, 0);
  assert.equal(verify('--expect', 'rust').status, 1);
  for (const wrong of [
    { ...plan, run: 'proof-run-2' },
    { ...plan, commands: [route] },
    { ...plan, commands: [{ ...route, routeDigest: '0'.repeat(64) }, supplemental] },
    { ...plan, worktree: f.root },
  ]) {
    writePlan(wrong);
    assert.equal(verify(...approvedVerification).status, 1);
  }
  writePlan(plan);
  const bypass = f.run(proof, record, { CACHE_FIXTURE_MODE: 'bypass' });
  assert.equal(bypass.status, 2);
  assert.equal(fs.existsSync(out), false);
  assert.equal(f.run(proof, record).status, 0);
  assert.equal(f.run(proof, ['run', '--out', out, '--invalid']).status, 2);
  assert.equal(fs.existsSync(out), false);
  const metadata = f.run(proof, ['run', '--base', 'HEAD', '--out', out, '--affected', 'metadata', '--', 'cargo', 'metadata']);
  assert.equal(metadata.status, 0, metadata.stderr);
  assert.equal(verify('--expect', 'non-rust').status, 0);
  assert.equal(verify('--expect', 'rust').status, 1);
});
