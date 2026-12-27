require('../sandbox-home.mjs'); // first: no test writes into the real home
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');

require('./workflows.js');
require('./rust-cache.test.mjs');

const ROOT = path.resolve(__dirname, '../..');
const TOOL = path.join(ROOT, 'scripts/local-proof.mjs');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)));

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

function repo(t) {
  const dir = temp(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  git('commit', '-qm', 'a');
  const out = path.join(temp(t), 'receipt.json');
  const tool = (...args) => spawnSync(process.execPath, [TOOL, ...args], { cwd: dir, encoding: 'utf8' });
  const run = (...commands) => tool('run', '--out', out, '--base', 'HEAD', '--affected', 'a.txt: edited', '--non-rust', ...commands);
  const verify = (head = git('rev-parse', 'HEAD')) => tool('verify', out, '--head', head);
  return { dir, git, out, tool, run, verify };
}

const pass = ['--', 'node', '-e', '0'];
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
// Rewrite the receipt with a correct digest, so that only the check under test can refuse it.
const reseal = (file, change) => {
  const receipt = read(file);
  delete receipt.digest;
  change(receipt);
  receipt.digest = createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
  fs.writeFileSync(file, JSON.stringify(receipt));
};

test('a passing run verifies, and the receipt holds no output, environment or local path', (t) => {
  const r = repo(t);
  const done = r.run(...pass, '--', 'node', '-e', "console.log('OUTPUT-MARKER')");
  assert.strictEqual(done.status, 0, done.stderr);
  assert.strictEqual(r.verify().status, 0);
  const text = fs.readFileSync(r.out, 'utf8');
  assert.deepStrictEqual(Object.keys(JSON.parse(text)), ['schema', 'run', 'commit', 'tree', 'base', 'folder', 'os', 'time', 'affected', 'commands', 'digest']);
  assert.deepStrictEqual(Object.keys(JSON.parse(text).commands[0]), ['command', 'exitCode', 'durationMs', 'kind']);
  for (const leak of [r.dir, os.homedir()]) assert.ok(!text.includes(JSON.stringify(leak).slice(1, -1)));
});

test('a dirty tree is refused and leaves no receipt', (t) => {
  const r = repo(t);
  fs.writeFileSync(path.join(r.dir, 'new.txt'), 'x');
  const done = r.run(...pass);
  assert.strictEqual(done.status, 2);
  assert.match(done.stderr, /dirty/);
  assert.ok(!fs.existsSync(r.out));
});

for (const [name, script] of [
  ['an edited file', "require('fs').writeFileSync('a.txt','b')"],
  ['a new commit', "require('child_process').execSync('git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit --allow-empty -qm b')"],
]) {
  test(`${name} during the run is refused and removes the older receipt`, (t) => {
    const r = repo(t);
    assert.strictEqual(r.run(...pass).status, 0);
    const done = r.run('--', 'node', '-e', script);
    assert.strictEqual(done.status, 2);
    assert.match(done.stderr, /changed during the run/);
    assert.ok(!fs.existsSync(r.out));
  });
}

test('a failed command fails run and verify, and later commands still run', (t) => {
  const r = repo(t);
  assert.strictEqual(r.run('--', 'node', '-e', 'process.exit(3)', ...pass).status, 1);
  assert.deepStrictEqual(read(r.out).commands.map((c) => c.exitCode), [3, 0]);
  const checked = r.verify();
  assert.strictEqual(checked.status, 1);
  assert.match(checked.stdout, /a command failed/);
});

test('another head, or a tree that is not the commit\'s, is not accepted', (t) => {
  const r = repo(t);
  r.run(...pass);
  const head = r.git('rev-parse', 'HEAD');
  r.git('commit', '-q', '--allow-empty', '-m', 'b');
  assert.match(r.verify().stdout, /another commit/);
  reseal(r.out, (x) => { x.tree = head; });
  assert.match(r.verify(head).stdout, /tree does not match/);
});

test('legacy proof needs independent non-Rust classification', (t) => {
  const r = repo(t);
  assert.equal(r.run(...pass).status, 0);
  reseal(r.out, (receipt) => {
    receipt.schema = 'local-proof/1';
    delete receipt.run;
    delete receipt.commands[0].kind;
  });
  const verify = (...args) => r.tool('verify', r.out, '--head', r.git('rev-parse', 'HEAD'), ...args);
  assert.equal(verify().status, 1);
  assert.equal(verify('--expect', 'rust').status, 1);
  assert.equal(verify('--expect', 'non-rust').status, 0);
  reseal(r.out, (receipt) => { receipt.commands[0].command = ['cargo', 'check']; });
  assert.equal(verify('--expect', 'non-rust').status, 1);
});

test('an edited receipt is not accepted', (t) => {
  const r = repo(t);
  r.run(...pass);
  fs.writeFileSync(r.out, JSON.stringify({ ...read(r.out), os: 'other' }));
  const checked = r.verify();
  assert.strictEqual(checked.status, 1);
  assert.match(checked.stdout, /edited/);
});

test('a receipt with a missing field is incomplete', (t) => {
  const r = repo(t);
  r.run(...pass);
  const whole = fs.readFileSync(r.out, 'utf8');
  const drops = [...['commit', 'tree', 'base', 'folder', 'os', 'time', 'affected', 'commands'].map((k) => (x) => delete x[k]),
    ...['command', 'exitCode', 'durationMs'].map((k) => (x) => delete x.commands[0][k]), (x) => { x.commands = []; }, (x) => { x.affected = []; }];
  for (const drop of drops) {
    fs.writeFileSync(r.out, whole);
    reseal(r.out, drop);
    const checked = r.verify();
    assert.strictEqual(checked.status, 1, String(drop));
    assert.match(checked.stdout, /incomplete/, String(drop));
  }
});

test('a command naming a local path or assigning a variable is refused before it runs', (t) => {
  const r = repo(t);
  for (const command of [['node', path.join(os.homedir(), 'x.js')], ['node', 'C:\\work\\x.js'], ['node', '/srv/work/x.js'], ['node', '-e', '0', 'TOKEN=abc']]) {
    const done = r.run('--', ...command);
    assert.strictEqual(done.status, 2, command.join(' '));
    assert.match(done.stderr, /absolute path/, command.join(' '));
    assert.ok(!fs.existsSync(r.out));
  }
});

test('a run without the affected list, or with a local path in it, is refused', (t) => {
  const r = repo(t);
  assert.strictEqual(r.tool('run', '--out', r.out, '--base', 'HEAD', ...pass).status, 2);
  assert.strictEqual(r.tool('run', '--out', r.out, '--base', 'HEAD', '--affected', `${os.homedir()}: edited`, ...pass).status, 2);
  assert.ok(!fs.existsSync(r.out));
});

test('a malformed retry with aliases of one destination clears only the stale untracked receipt', (t) => {
  const r = repo(t);
  const aliasFor = (file) => path.dirname(file) + path.sep + '.' + path.sep + path.basename(file);
  const duplicate = (first, second) => r.tool('run', '--out', first, '--out', second,
    '--base', 'HEAD', '--affected', 'a.txt: edited', '--non-rust', ...pass);

  assert.equal(r.run(...pass).status, 0);
  assert.equal(duplicate(r.out, aliasFor(r.out)).status, 2);
  assert.equal(r.verify().status, 1);
  assert.equal(fs.existsSync(r.out), false);

  assert.equal(r.run(...pass).status, 0);
  const other = path.join(path.dirname(r.out), 'other.json');
  const old = fs.readFileSync(r.out, 'utf8');
  fs.writeFileSync(other, 'unrelated');
  assert.equal(duplicate(r.out, other).status, 2);
  assert.equal(fs.readFileSync(r.out, 'utf8'), old);
  assert.equal(duplicate(other, aliasFor(other)).status, 2);
  assert.equal(fs.readFileSync(other, 'utf8'), 'unrelated');

  const tracked = path.join(r.dir, 'tracked.json');
  fs.writeFileSync(tracked, old);
  r.git('add', 'tracked.json');
  r.git('commit', '-qm', 'track a receipt-shaped file');
  const refused = duplicate(tracked, aliasFor(tracked));
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /tracked file/);
  assert.equal(fs.readFileSync(tracked, 'utf8'), old);

  const neighbor = repo(t);
  const neighborTracked = path.join(neighbor.dir, 'neighbor-tracked.json');
  fs.writeFileSync(neighborTracked, old);
  neighbor.git('add', 'neighbor-tracked.json');
  neighbor.git('commit', '-qm', 'track a receipt in another checkout');
  const protectedNeighbor = duplicate(neighborTracked, aliasFor(neighborTracked));
  assert.equal(protectedNeighbor.status, 2);
  assert.match(protectedNeighbor.stderr, /tracked file/);
  assert.equal(fs.readFileSync(neighborTracked, 'utf8'), old);
});

test('--out never replaces a file that is not a receipt', (t) => {
  const r = repo(t);
  fs.writeFileSync(r.out, 'keep me');
  assert.strictEqual(r.run(...pass).status, 2);
  assert.strictEqual(fs.readFileSync(r.out, 'utf8'), 'keep me');
});

test('a command that can hide an exit code is refused before it runs', (t) => {
  const r = repo(t);
  const hiding = [['node -e process.exit(1) | sort'], ['node -e 0; true'], ['node', '-e', '0', '|', 'sort'], ['node', '-e', '0', '||', 'true'],
    ['node', '-e', '0', ';', 'true'], ['node', '-e', '0', '&'], ['bash', '-c', 'node -e 0 | sort'], ['cmd', '/c', 'node -e 0 | sort'], ['pwsh', '-c', '0'], ['true']];
  for (const command of hiding) {
    const done = r.run('--', ...command);
    assert.strictEqual(done.status, 2, command.join(' '));
    assert.match(done.stderr, /hide an exit code/, command.join(' '));
    assert.ok(!fs.existsSync(r.out));
  }
  assert.strictEqual(r.run('--', 'node', '-e', 'process.exit(1); 0 || 1').status, 1, 'script text is not a shell operator');
  assert.strictEqual(r.run('--', 'npm', '--version').status, 0, 'npm runs without a shell on every system');
});

test('the receipt records the folder inside the repository, and the base must be named', (t) => {
  const r = repo(t);
  fs.mkdirSync(path.join(r.dir, 'sub'));
  fs.writeFileSync(path.join(r.dir, 'sub/b.txt'), 'b');
  r.git('add', 'sub/b.txt');
  r.git('commit', '-qm', 'b');
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const args = (...base) => ['run', '--out', r.out, ...base, '--affected', 'a.txt: edited', '--non-rust', ...pass];
  assert.strictEqual(spawnSync(process.execPath, [TOOL, ...args('--base', 'HEAD')], { cwd: path.join(r.dir, 'sub') }).status, 0);
  assert.strictEqual(read(r.out).folder, 'sub');
  assert.strictEqual(r.tool(...args()).status, 2);
});

// The merge_evidence setting.
function places(t) {
  const project = temp(t);
  fs.mkdirSync(path.join(project, '.git'));
  const user = temp(t);
  fs.mkdirSync(path.join(user, 'local-paths'));
  const line = (dir, rel, value) => fs.writeFileSync(path.join(dir, rel), `# x\nmerge_evidence: ${value}\n`);
  return {
    project,
    env: (extra = {}) => ({ CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: user, CLAUDE_PLUGIN_ROOT: user, CLAUDE_PLUGIN_DATA: user, ...extra }),
    projectLine: (value, file = 'AGENTS.md') => line(project, file, value),
    userLine: (value) => line(user, 'local-paths/overrides.md', value),
  };
}
const resolve = async (env, cwd) => (await load('scripts/hooks/lib/merge-evidence.mjs')).mergeEvidence(env, cwd);
const option = (value) => ({ CLAUDE_PLUGIN_OPTION_MERGE_EVIDENCE: value });
// The user's override file is found under the workflow directory only when that holds the root workflow.
const userDir = (p) => {
  const dir = p.env().CLAUDE_PLUGIN_ROOT;
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'workflows/AGENTS.root.md'), 'x\n');
};

test('merge_evidence defaults to local-proof and takes both values from the option and the override line', async (t) => {
  const p = places(t);
  userDir(p);
  assert.deepStrictEqual(await resolve(p.env(), p.project), { value: 'local-proof', source: 'default' });
  for (const value of ['local-proof', 'hosted-ci']) {
    assert.deepStrictEqual(await resolve(p.env(option(value)), p.project), { value, source: 'user' });
    p.userLine(value);
    assert.deepStrictEqual(await resolve(p.env(), p.project), { value, source: 'user' });
  }
});

test('an unknown or unreadable merge_evidence counts as hosted-ci', async (t) => {
  const p = places(t);
  userDir(p);
  for (const bad of ['fast', 'none', 'Local-Proof']) {
    assert.deepStrictEqual(await resolve(p.env(option(bad)), p.project), { value: 'hosted-ci', source: 'user', problem: 'unknown value' });
  }
  p.projectLine('');
  assert.strictEqual((await resolve(p.env(), p.project)).value, 'hosted-ci');
  fs.rmSync(path.join(p.project, 'AGENTS.md'));
  fs.mkdirSync(path.join(p.project, 'AGENTS.md'));
  assert.deepStrictEqual(await resolve(p.env(), p.project), { value: 'hosted-ci', source: 'project', problem: 'unreadable' });
});

test('the strictest value of all levels wins: a project can tighten the user\'s choice, never loosen it', async (t) => {
  const p = places(t);
  userDir(p);
  fs.writeFileSync(path.join(p.project, 'CLAUDE.md'), '```\nmerge_evidence: hosted-ci\n```\n');
  assert.strictEqual((await resolve(p.env(), p.project)).source, 'default');
  const sub = path.join(p.project, 'sub');
  fs.mkdirSync(sub);
  p.projectLine('local-proof');
  assert.deepStrictEqual(await resolve(p.env(option('hosted-ci')), sub), { value: 'hosted-ci', source: 'user' });
  p.userLine('hosted-ci');
  assert.strictEqual((await resolve(p.env(), sub)).value, 'hosted-ci');
  assert.strictEqual((await resolve(p.env(option('local-proof')), sub)).value, 'hosted-ci', 'override line under a looser option');
  p.userLine('local-proof');
  assert.strictEqual((await resolve(p.env(option('hosted-ci')), sub)).value, 'hosted-ci', 'option over a looser override line');
  p.projectLine('hosted-ci', 'CLAUDE.md');
  assert.deepStrictEqual(await resolve(p.env(option('local-proof')), sub), { value: 'hosted-ci', source: 'project' });
});

test('session start states only the user\'s value, whatever the session folder says', async (t) => {
  const { handle } = await load('scripts/hooks/session-start.mjs');
  const p = places(t);
  const env = (value) => ({ CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PLUGIN_DATA: p.project, ...option(value) });
  const context = (value, input = {}) => handle({ cwd: p.project, ...input }, env(value))?.hookSpecificOutput.additionalContext;
  p.projectLine('hosted-ci');
  const [local, hosted] = ['local-proof', 'hosted-ci'].map((v) => context(v));
  assert.match(local, /^user merge_evidence: local-proof$/m);
  assert.match(hosted, /^user merge_evidence: hosted-ci$/m);
  const rest = (s) => s.replace(/^user merge_evidence:.*$/m, '');
  assert.strictEqual(rest(local), rest(hosted), 'the rules root is given do not depend on the value');
  assert.match(context('nope'), /^user merge_evidence: hosted-ci \(unknown value, so the stricter one\)$/m);
  assert.strictEqual(context('local-proof', { agent_id: 'a' }), undefined);
});

test('setting resolves for the repository it is run in', (t) => {
  const r = repo(t);
  const value = () => spawnSync(process.execPath, [TOOL, 'setting'], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: temp(t), CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: '' } }).stdout.trim();
  assert.strictEqual(value(), 'merge_evidence: local-proof');
  fs.writeFileSync(path.join(r.dir, 'AGENTS.md'), 'merge_evidence: hosted-ci\n');
  assert.strictEqual(value(), 'merge_evidence: hosted-ci (project)');
});

test('the owner text keeps the security and main rules the same under both values', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills/git-publication/SKILL.md'), 'utf8');
  const section = text.split('## Merge evidence')[1].split('\n## ')[0];
  const fixed = section.split('\n').find((l) => l.startsWith('Neither value changes anything else'));
  assert.ok(fixed, 'the unconditional paragraph');
  for (const rule of [
    /A security-boundary PR outside a train still waits for the named gate on the exact head/,
    /one bound for a train needs the critic's verdict and is merged by hand/,
    /the train itself waits for its full suites on every required system before it reaches `main` or an integration branch/,
    /an empty check list is never green/,
    /no value removes the evidence/,
  ]) {
    assert.match(fixed, rule);
  }
});

test('the plugin declares the option the hook reads, empty by default', () => {
  const { userConfig } = require(path.join(ROOT, '.claude-plugin/plugin.json'));
  assert.strictEqual(userConfig.merge_evidence.default, '');
});

const doc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('a local proof runs all affected parts, not the narrowest command', () => {
  assert.match(doc('skills/ci-and-hardware/SKILL.md'), /and \(6\), which runs all the affected parts/);
});

test('the pull request template and the fix loop name the local-proof exception', () => {
  const template = doc('templates/github/pull_request_template.md');
  assert.strictEqual(template.match(/local-proof receipt/g)?.length, 2);
  assert.match(doc('skills/review-gates/SKILL.md'), /until CI is green, or under `local-proof`/);
});

test('the texts say what does not count and what the receipt misses', () => {
  const owner = doc('skills/git-publication/SKILL.md');
  assert.match(owner, /skipped or zero tests are not a pass/i);
  assert.match(owner, /restored edits, `assume-unchanged` files and ignored files/);
  assert.match(owner, /repository of the pull request/);
  assert.match(owner, /strictest value wins/);
  assert.match(doc('skills/review-gates/SKILL.md'), /confirms the pull request is ordinary; doubt means security/);
});

test('a passing test command that ran zero tests warns; one that ran tests stays silent', async () => {
  const { ranNoTests, WARNING, testRunner } = await load('scripts/zero-tests.mjs');
  const cargo = (passed) => `running ${passed} tests\n\ntest result: ok. ${passed} passed; 0 failed; 0 ignored; 0 measured; 3 filtered out; finished in 0.00s\n`;
  for (const [runner, none, some] of [
    ['cargo', cargo(0) + cargo(0), cargo(0) + cargo(2)],
    ['cargo', 'Summary [ 0.0s] 0 tests run: 0 passed, 0 skipped\n', 'Summary [ 0.0s] 10 tests run: 10 passed, 0 skipped\n'],
    ['node', 'ℹ tests 0\nℹ suites 0\n', 'ℹ tests 10\nℹ suites 0\n'],
    ['node', '# tests 0\r\n', '# tests 2\r\n'],
    ['pytest', 'collected 0 items\n\n==== no tests ran in 0.01s ====\n', 'collected 2 items\n\n==== 2 passed in 0.01s ====\n'],
    ['pytest', '==== 3 deselected in 0.01s ====\n', '==== 1 passed, 3 deselected in 0.01s ====\n'],
  ]) {
    assert.equal(ranNoTests(runner, none), true, none);
    assert.equal(ranNoTests(runner, some), false, some);
  }
  assert.equal(testRunner(['python', '-m', 'pytest', '-q']), 'pytest');
  assert.equal(testRunner(['node', '-e', '0']), '');
  assert.equal(typeof WARNING, 'string');
});

test('local-proof run warns about a node test command that ran no test, and keeps its exit code and output', (t) => {
  const r = repo(t);
  fs.writeFileSync(path.join(r.dir, 'none.test.mjs'), '');
  fs.writeFileSync(path.join(r.dir, 'one.test.mjs'), "import test from 'node:test';\ntest('named-case', () => {});\n");
  r.git('add', '.');
  r.git('commit', '-qm', 'tests');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = (...command) => spawnSync(process.execPath, [TOOL, 'run', '--out', r.out, '--base', 'HEAD', '--affected', 'a.txt: edited', '--non-rust', '--', ...command], { cwd: r.dir, encoding: 'utf8', env });
  const none = run('node', '--test', '--test-reporter=spec', 'nothing/*.test.mjs');
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stderr, /ran zero tests/);
  for (const reporter of ['spec', 'tap']) {
    for (const args of [['--test-name-pattern=absent', 'one.test.mjs'], ['none.test.mjs']]) {
      const empty = run('node', '--test', `--test-reporter=${reporter}`, ...args);
      assert.equal(empty.status, 0, empty.stderr);
      assert.match(empty.stderr, /ran zero tests/, `${reporter} ${args}`);
    }
  }
  assert.doesNotMatch(run('node', '--test', 'none.test.mjs', 'one.test.mjs').stderr, /zero tests/);
  fs.writeFileSync(path.join(r.dir, 'own.test.mjs'), "import test from 'node:test';\ntest('own.test.mjs', () => {});\n");
  fs.writeFileSync(path.join(r.dir, 'loop.test.mjs'), "import test from 'node:test';\nfor (const name of ['one.test.mjs']) test(name, () => {});\n");
  r.git('add', '.');
  r.git('commit', '-qm', 'named');
  for (const file of ['own.test.mjs', 'loop.test.mjs']) {
    const named = run('node', '--test', file);
    assert.equal(named.status, 0, named.stderr);
    assert.doesNotMatch(named.stderr, /zero tests/, file);
  }
  const one = run('node', '--test', '--test-reporter=spec', 'one.test.mjs');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /named-case/);
  assert.doesNotMatch(one.stderr, /zero tests/);
  assert.equal(run('node', '--test', 'missing-file.test.mjs').status, 1);
});
