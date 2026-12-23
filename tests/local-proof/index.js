const test = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');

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
  const run = (...commands) => tool('run', '--out', out, '--base', 'HEAD', '--affected', 'a.txt: edited', ...commands);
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
  const done = r.run(...pass, '--', 'node -e "console.log(\'OUTPUT-MARKER\')"');
  assert.strictEqual(done.status, 0, done.stderr);
  assert.strictEqual(r.verify().status, 0);
  const text = fs.readFileSync(r.out, 'utf8');
  assert.deepStrictEqual(Object.keys(JSON.parse(text)), ['schema', 'commit', 'tree', 'base', 'os', 'time', 'affected', 'commands', 'digest']);
  assert.deepStrictEqual(Object.keys(JSON.parse(text).commands[0]), ['command', 'exitCode', 'durationMs']);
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
  const drops = [...['commit', 'tree', 'base', 'os', 'time', 'affected', 'commands'].map((k) => (x) => delete x[k]),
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
  for (const command of [['node', path.join(os.homedir(), 'x.js')], ['node', 'C:\\work\\x.js'], ['node /srv/work/x.js'], ['TOKEN=abc node -e 0']]) {
    const done = r.run('--', ...command);
    assert.strictEqual(done.status, 2, command.join(' '));
    assert.ok(!fs.existsSync(r.out));
  }
});

test('a run without the affected list, or with a local path in it, is refused', (t) => {
  const r = repo(t);
  assert.strictEqual(r.tool('run', '--out', r.out, '--base', 'HEAD', ...pass).status, 2);
  assert.strictEqual(r.tool('run', '--out', r.out, '--base', 'HEAD', '--affected', `${os.homedir()}: edited`, ...pass).status, 2);
  assert.ok(!fs.existsSync(r.out));
});

test('--out never replaces a file that is not a receipt', (t) => {
  const r = repo(t);
  fs.writeFileSync(r.out, 'keep me');
  assert.strictEqual(r.run(...pass).status, 2);
  assert.strictEqual(fs.readFileSync(r.out, 'utf8'), 'keep me');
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
  p.userLine('local-proof');
  assert.strictEqual((await resolve(p.env(option('hosted-ci')), p.project)).value, 'hosted-ci');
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

test('a project line wins over the user, from a subdirectory too; fenced examples do not count', async (t) => {
  const p = places(t);
  userDir(p);
  fs.writeFileSync(path.join(p.project, 'CLAUDE.md'), '```\nmerge_evidence: hosted-ci\n```\n');
  assert.strictEqual((await resolve(p.env(), p.project)).source, 'default');
  p.projectLine('local-proof');
  p.userLine('hosted-ci');
  const sub = path.join(p.project, 'sub');
  fs.mkdirSync(sub);
  assert.deepStrictEqual(await resolve(p.env(option('hosted-ci')), sub), { value: 'local-proof', source: 'project' });
  p.projectLine('hosted-ci', 'CLAUDE.md');
  assert.strictEqual((await resolve(p.env(), sub)).value, 'hosted-ci', 'two project files that differ');
});

test('session start tells root the value in one line, changes nothing else, and tells subagents nothing', async (t) => {
  const { handle } = await load('scripts/hooks/session-start.mjs');
  const p = places(t);
  const env = (value) => ({ CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PLUGIN_DATA: p.project, ...option(value) });
  const context = (value, input = {}) => handle({ cwd: p.project, ...input }, env(value))?.hookSpecificOutput.additionalContext;
  const [local, hosted] = ['local-proof', 'hosted-ci'].map((v) => context(v));
  assert.match(local, /^merge_evidence: local-proof \(user\)$/m);
  assert.match(hosted, /^merge_evidence: hosted-ci \(user\)$/m);
  const rest = (s) => s.replace(/^merge_evidence:.*$/m, '');
  assert.strictEqual(rest(local), rest(hosted), 'the rules root is given do not depend on the value');
  assert.match(context('nope'), /^merge_evidence: hosted-ci \(user setting unknown value, so the stricter value\)$/m);
  assert.strictEqual(context('local-proof', { agent_id: 'a' }), undefined);
});

test('the owner text keeps the security and main rules the same under both values', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills/git-publication/SKILL.md'), 'utf8');
  const section = text.split('## Merge evidence')[1].split('\n## ')[0];
  const fixed = section.split('\n').find((l) => l.startsWith('Neither value changes anything else'));
  assert.ok(fixed, 'the unconditional paragraph');
  for (const rule of [/Security-boundary PRs still wait for the named gate on the exact head/, /integration branch or `main` still waits for its full suites on every required system/, /empty check list is never green/, /no value removes the evidence/]) {
    assert.match(fixed, rule);
  }
});

test('the plugin declares the option the hook reads, empty by default', () => {
  const { userConfig } = require(path.join(ROOT, '.claude-plugin/plugin.json'));
  assert.strictEqual(userConfig.merge_evidence.default, '');
});
