import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { collectAnchors } from '../../../scripts/check-docs/markdown.mjs';
import { collectSkills } from '../../../scripts/check-docs/skills.mjs';
import { checkWorkflowScripts } from '../../../scripts/check-docs/workflow-scripts.mjs';
import { dataDir } from '../../../scripts/hooks/lib/data-dir.mjs';
import { checkPointer, formatPointer, saveReport } from '../../../scripts/hooks/lib/report-inbox.mjs';
import { run as runHostBuild } from '../../../scripts/hosts/host-build.mjs';
import { buildPackage, renderPackage, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { validate } from '../../../scripts/hosts/lib/schema.mjs';
import { parseArgs, rollup } from '../../../scripts/inbox.mjs';

const source = 'skills/git-usage/SKILL.md';
const stub = '.agents/skills/git-usage/SKILL.md';
const registry = loadRegistry();
const codex = registry.hosts.find((host) => host.id === 'codex');
const claude = registry.hosts.find((host) => host.id === 'claude-code');
const projected = renderPackage(codex, { root: DEFAULT_ROOT }).contents;

function withText(contents, file, text) {
  return new Map([...contents, [file, Buffer.from(text)]]);
}

test('the Codex projection retains both role routes and the host procedures', () => {
  assert.deepEqual(registry.errors, []);
  const entry = projected.get(codex.entry.file).toString();
  for (const role of ['root', 'leaf']) {
    const entrance = 'workflows/AGENTS.' + role + '.md';
    assert.ok(entry.includes('(' + entrance + ')'), entrance);
    assert.ok(projected.get(entrance).toString().includes('(../' + codex.doc + ')'), role);
  }
  assert.ok(projected.get(codex.doc).toString().includes('`hosts/README.md`'));
  const anchors = collectAnchors(projected.get('hosts/README.md').toString());
  for (const section of ['comparing-host-capabilities', 'checking-a-destination-projection',
    'resolving-the-effective-state-directory', 'comparing-claude-manifest-results']) {
    assert.ok(anchors.has(section), section);
  }
});

test('Antigravity renders a Git guard template and the generic host supplies only its command fallback', () => {
  const antigravity = registry.hosts.find((host) => host.id === 'antigravity');
  const generic = registry.hosts.find((host) => host.id === 'generic');
  assert.deepEqual([antigravity.hooks.mode, antigravity.hooks.status, antigravity.guards['git-guard']],
    ['native', 'offline only', 'hook']);
  assert.deepEqual([generic.hooks.mode, generic.guards['git-guard']], ['none', 'command']);

  const templatePath = 'hooks.example.json';
  const antigravityPack = renderPackage(antigravity, { root: DEFAULT_ROOT }).contents;
  const genericPack = renderPackage(generic, { root: DEFAULT_ROOT }).contents;
  const template = JSON.parse(antigravityPack.get(templatePath).toString());
  const [entry] = template['doctrine-git'].PreToolUse;
  assert.equal(entry.matcher, antigravity.hooks.matcher);
  assert.match(entry.hooks[0].command, /scripts\/hooks\/git-guard\.mjs.*--host antigravity/);
  assert.ok(antigravityPack.has('scripts/hooks/git-guard.mjs'));
  assert.ok(genericPack.has('scripts/hooks/doctrine-check.mjs'));
  assert.equal(genericPack.has(templatePath), false);
  assert.equal(genericPack.has('hooks/hooks.json'), false);
});

test('ordinary lint passes the fresh Codex projection', () => {
  const result = runHostBuild(['--lint', '--host', 'codex']);
  assert.equal(result.code, 0, result.out);
});

test('ordinary lint checks destination substitutions and stub metadata in an existing Codex pack', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'doctrine-codex-lint-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const { dir } = buildPackage(codex, { root: DEFAULT_ROOT, out });
  const lint = () => runHostBuild(['--lint', '--pack-dir', dir]);
  const sourceFile = join(dir, source);
  const stubFile = join(dir, stub);
  const baselineSkill = readFileSync(sourceFile, 'utf8');
  const baselineStub = readFileSync(stubFile, 'utf8');
  assert.equal(lint().code, 0);

  await t.test('distinct explanatory, literal, executable and unverified contexts', () => {
    const control = [
      baselineSkill.trimEnd(),
      'The source host calls this `$ARGUMENTS`.',
      '~~~bash',
      "# printf '%s\\n' $ARGUMENTS",
      "printf '%s\\n' '$ARGUMENTS'",
      "printf '%s\\n' \\$ARGUMENTS",
      '~~~',
      '~~~bash',
      "cat <<'EXAMPLE'",
      'printf "%s\\n" "$ARGUMENTS"',
      'EXAMPLE',
      '~~~',
      '~~~pwsh',
      'Write-Output "$ARGUMENTS"',
      '~~~',
    ].join('\n') + '\n';
    writeFileSync(sourceFile, control);
    const pass = lint();
    assert.equal(pass.code, 0, pass.out);

    for (const [dialect, statement] of [['bash', 'printf "%s\\n" "$ARGUMENTS"'], ['sh', "printf '%s\\n' ${ARGUMENTS}"]]) {
      writeFileSync(sourceFile, control + '~~~' + dialect + '\n' + statement + '\n~~~\n');
      const fail = lint();
      assert.equal(fail.code, 1, fail.out);
      const line = control.split('\n').length + 1;
      assert.equal(fail.out.trim(), `codex: ${source}:${line} (origin ${source}): unbound $ARGUMENTS in shell example`);
    }
    writeFileSync(sourceFile, baselineSkill);
    writeFileSync(stubFile, baselineStub.trimEnd() + '\n\n~~~bash\nprintf "%s\\n" "$ARGUMENTS"\n~~~\n');
    const stubFailure = lint();
    assert.equal(stubFailure.code, 1, stubFailure.out);
    const line = baselineStub.trimEnd().split('\n').length + 3;
    assert.equal(stubFailure.out.trim(), `codex: ${stub}:${line} (origin ${source}): unbound $ARGUMENTS in shell example`);
    writeFileSync(stubFile, baselineStub);
  });

  await t.test('distinct unsupported keys, duplicate keys, and malformed values in generated metadata', () => {
    const changes = [
      [baselineStub.replace('\n---\n', '\nargument-hint: review target\n---\n'), 4, 'unsupported key argument-hint'],
      [baselineStub.replace('\n---\n', '\nname: duplicate-name\n---\n'), 4, 'duplicate key name'],
      [baselineStub.replace(/^description: .*$/m, 'description: [review target]'), 3, 'malformed value for description'],
    ];
    for (const [text, line, problem] of changes) {
      writeFileSync(stubFile, text);
      const fail = lint();
      assert.equal(fail.code, 1, fail.out);
      assert.equal(fail.out.trim(), `codex: ${stub}:${line} (origin ${source}): ${problem}`);
    }
    writeFileSync(stubFile, baselineStub);
    assert.equal(lint().code, 0);
  });
});

function reportsIn(fixture, env, rounds, taskId = 'fixture-task') {
  const report = {
    schema: 'doctrine-result/1',
    task_id: taskId,
    status: 'ready for review',
    verdicts: [{ goal: 'Read the assigned result', pass: true, evidence: 'Synthetic inbox fixture' }],
    commits: [],
    paths: [],
    next_action: { action: 'Review the result', owner: 'root' },
    lessons: [],
  };
  const text = ['Fixture result', '', '```json', JSON.stringify(report), '```'].join('\n');
  const entries = Array.from({ length: rounds }, () => saveReport(fixture, text, report, env));
  assert.ok(entries.every((entry) => entry.ok));
  return formatPointer(report, entries.at(-1).value);
}

function peek(sessionId, env) {
  const args = parseArgs(['--session', sessionId, '--peek', '--json'], env);
  assert.ok(args.ok);
  return rollup(args.value, env);
}

test('leaf pointers and root reads are scoped to the approved state root', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'doctrine-host-state-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const fixture = { session_id: 'fixture-session' };
  const codexRoot = join(tmp, 'codex-state');
  const genericRoot = join(tmp, 'generic-state');
  const codexEnv = { DOCTRINE_HOST: 'codex', DOCTRINE_DATA_DIR: codexRoot, CLAUDE_PLUGIN_DATA: genericRoot };
  const genericEnv = { DOCTRINE_HOST: 'generic', DOCTRINE_DATA_DIR: genericRoot };
  assert.equal(resolve(dataDir(codexEnv)), codexRoot);
  assert.equal(resolve(dataDir(genericEnv)), genericRoot);
  const codexPointer = reportsIn(fixture, codexEnv, 2);
  const genericPointer = reportsIn(fixture, genericEnv, 3);
  reportsIn(fixture, codexEnv, 1, 'sibling-task');
  const assigned = checkPointer(fixture, codexPointer, codexEnv);
  assert.ok(assigned.ok);
  assert.equal(assigned.value.result.task_id, 'fixture-task');
  assert.match(assigned.value.pointer.file, /fixture-task\.r2\.md$/);
  assert.ok(checkPointer(fixture, genericPointer, genericEnv).ok);
  assert.equal(checkPointer(fixture, genericPointer, codexEnv).ok, false);
  assert.equal(checkPointer(fixture, codexPointer, genericEnv).ok, false);
  const codexRollup = peek(fixture.session_id, codexEnv);
  assert.deepEqual(codexRollup.tasks.map((entry) => [entry.task, entry.round]), [['fixture-task', 2], ['sibling-task', 1]]);
  const genericRollup = peek(fixture.session_id, genericEnv);
  assert.deepEqual(genericRollup.tasks.map((entry) => [entry.task, entry.round]), [['fixture-task', 3]]);

  // Compare before passing the inherited environment to a command that reads or writes reports.
  const inherited = { DOCTRINE_HOST: 'codex', CLAUDE_PLUGIN_DATA: genericRoot };
  const unexpected = realpathSync(dataDir(inherited));
  assert.equal(unexpected, realpathSync(genericRoot));
  assert.notEqual(unexpected, realpathSync(codexRoot));
});

test('offline host schema distinguishes an unexpected key from a malformed known field', () => {
  const schema = JSON.parse(readFileSync(join(DEFAULT_ROOT, 'hosts/host.schema.json'), 'utf8'));
  assert.deepEqual(validate(codex, schema), []);
  assert.deepEqual(validate({ ...codex, hooks: { ...codex.hooks, eventKey: 'PreToolUse' } }, schema),
    ['$.hooks: unexpected "eventKey"']);
  assert.ok(validate({ ...codex, hooks: [] }, schema)
    .includes('$.hooks: expected object, got array'));
});

function workflowManifestFindings(contents) {
  const findings = [];
  const files = [...contents.keys()];
  const read = (file) => contents.get(file).toString().replaceAll('\r\n', '\n');
  checkWorkflowScripts({
    files,
    read,
    skills: collectSkills(files, read),
    has: (file) => contents.has(file),
    add: (...finding) => findings.push(finding),
  });
  return findings;
}

test('Claude manifest structural check isolates a faulty field from the same package control', () => {
  const contents = renderPackage(claude, { root: DEFAULT_ROOT }).contents;
  const file = claude.package.manifest;
  const control = JSON.parse(contents.get(file).toString());
  const changed = withText(contents, file, JSON.stringify({ ...control, workflows: 'workflows' }));
  assert.notEqual(sha256(contents.get(file)), sha256(changed.get(file)));
  assert.deepEqual(workflowManifestFindings(contents), []);
  const findings = workflowManifestFindings(changed);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].slice(0, 3), ['error', file, 1]);
  assert.match(findings[0][3], /^.workflows. must list exactly the workflow scripts/);
});
