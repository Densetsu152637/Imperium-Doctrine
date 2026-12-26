import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { collectAnchors } from '../../../scripts/check-docs/markdown.mjs';
import { checkWorkflowScripts } from '../../../scripts/check-docs/workflow-scripts.mjs';
import { dataDir } from '../../../scripts/hooks/lib/data-dir.mjs';
import { checkPointer, formatPointer, saveReport } from '../../../scripts/hooks/lib/report-inbox.mjs';
import { lintInstructions } from '../../../scripts/hosts/lib/lint.mjs';
import { renderPackage, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { validate } from '../../../scripts/hosts/lib/schema.mjs';
import { parseArgs, rollup } from '../../../scripts/inbox.mjs';

const source = 'skills/git-usage/SKILL.md';
const stub = '.agents/skills/git-usage/SKILL.md';
const registry = loadRegistry();
const codex = registry.hosts.find((host) => host.id === 'codex');
const claude = registry.hosts.find((host) => host.id === 'claude-code');
const projected = renderPackage(codex, { root: DEFAULT_ROOT }).contents;
const fenceStart = /^ {0,3}(~{3,}|`{3,})\s*(\S*)/;
const shellLabels = new Set(['sh', 'bash']);
// Only stand-alone printf examples with a literal format and one argument.
// More shell syntax and dialects need a manual projection check.
const printfExpansion = /^\s*printf[ \t]+(?:'[^']*'|"[^"$]*")[ \t]+(?:"\$(?:ARGUMENTS|\{ARGUMENTS\})"|\$(?:ARGUMENTS|\{ARGUMENTS\}))(?:[ \t]+#.*)?[ \t]*$/;

function shellFindings(text, skillPath) {
  const findings = [];
  let fence = '';
  let executable = false;
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const marker = fenceStart.exec(line);
    if (fence) {
      if (marker && !marker[2] && marker[1][0] === fence[0] && marker[1].length >= fence.length
        && !line.slice(marker[0].length).trim()) {
        fence = '';
      } else if (executable && printfExpansion.test(line)) {
        findings.push({ projected: skillPath, origin: skillPath, line: index + 1, problem: 'unbound $ARGUMENTS in shell example' });
      }
    } else if (marker) {
      fence = marker[1];
      executable = shellLabels.has(marker[2].toLowerCase());
    }
  }
  return findings;
}

function checkCodexSkill(contents, skillPath = source, stubPath = stub) {
  const lines = contents.get(stubPath).toString().split(/\r?\n/);
  const end = lines.indexOf('---', 1);
  const location = { projected: stubPath, origin: skillPath };
  if (lines[0] !== '---' || end < 0) return [{ ...location, line: 1, problem: 'missing generated frontmatter' }];
  const keys = lines.slice(1, end).map((line) => line.split(':', 1)[0]);
  const missing = ['name', 'description'].filter((key) => !keys.includes(key)).map((key) => ({
    ...location, line: 1, problem: 'missing key ' + key,
  }));
  const diagnostics = lines.slice(1, end).flatMap((line, index) => {
    const [, key, value] = /^([\w-]+):\s*(.+)$/.exec(line) ?? [];
    if (!key) return [{ ...location, line: index + 2, problem: 'malformed frontmatter entry' }];
    if (!['name', 'description'].includes(key)) {
      return [{ ...location, line: index + 2, problem: 'unsupported key ' + key }];
    }
    const shape = key === 'name' ? /^[a-z0-9-]+$/ : /^"(?:[^"\\\u0000-\u001f]|\\["\\bfnrt]|\\u[\da-fA-F]{4})+"$/;
    return shape.test(value) ? [] : [{ ...location, line: index + 2, problem: 'malformed value for ' + key }];
  });
  return [...missing, ...diagnostics, ...shellFindings(contents.get(skillPath).toString(), skillPath)];
}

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

test('all generated Codex skill stubs and their packaged instructions pass the destination check', () => {
  const skillPaths = [...projected.keys()].filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file));
  assert.ok(skillPaths.includes(source));
  for (const skillPath of skillPaths) {
    const stubPath = '.agents/' + skillPath;
    assert.ok(projected.has(stubPath), stubPath);
    assert.deepEqual(checkCodexSkill(projected, skillPath, stubPath), []);
  }
});

test('Codex link lint passes both controls while the shell check rejects the foreign substitution', () => {
  const text = projected.get(source).toString().trimEnd();
  const prose = text + '\n\nThe source host calls its argument placeholder `$ARGUMENTS`.\n';
  const literalLines = ["# printf '%s\\n' $ARGUMENTS", "printf '%s\\n' '$ARGUMENTS'", "printf '%s\\n' \\$ARGUMENTS"];
  const expansionExamples = [['bash', 'printf "%s\\n" "$ARGUMENTS"'], ['sh', "printf '%s\\n' ${ARGUMENTS}"]];
  for (const [dialect, expansion] of expansionExamples) {
    const prefix = [prose, '~~~' + dialect, ...literalLines];
    const controlText = [...prefix, '~~~', ''].join('\n');
    const candidateText = [...prefix, expansion, '~~~', ''].join('\n');
    const control = withText(projected, source, controlText);
    const broken = withText(projected, source, candidateText);
    assert.deepEqual(lintInstructions(codex, broken), []);
    assert.deepEqual(checkCodexSkill(control), [], dialect);
    assert.deepEqual(checkCodexSkill(broken), [{
      projected: source,
      origin: source,
      line: candidateText.split(/\r?\n/).length - 2,
      problem: 'unbound $ARGUMENTS in shell example',
    }], dialect);
  }
});

test('Codex link lint passes the generated stub with a source-only key while the metadata check rejects it', () => {
  const stubText = projected.get(stub).toString();
  const broken = withText(projected, stub, stubText.replace('\n---\n', '\nargument-hint: review target\n---\n'));
  const malformed = withText(projected, stub, stubText.replace(/^description: .*$/m, 'description: [review target]'));
  assert.deepEqual(lintInstructions(codex, broken), []);
  assert.deepEqual(checkCodexSkill(projected), []);
  assert.deepEqual(checkCodexSkill(broken), [{
    projected: stub, origin: source, line: 4, problem: 'unsupported key argument-hint',
  }]);
  assert.deepEqual(checkCodexSkill(malformed), [{
    projected: stub, origin: source, line: 3, problem: 'malformed value for description',
  }]);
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
  checkWorkflowScripts({
    files: [...contents.keys()],
    has: (file) => contents.has(file),
    read: (file) => contents.get(file).toString(),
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
