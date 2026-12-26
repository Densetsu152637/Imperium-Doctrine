import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const leaf = read('../../../workflows/AGENTS.leaf.md');
const root = read('../../../workflows/AGENTS.root.md');
const guide = read('../../../skills/security-assessment/SKILL.md');

function toolingSection(heading) {
  const tooling = guide.split('\n## Agent tooling\n')[1]?.split('\n## ')[0];
  return tooling?.split(`\n### ${heading}\n`)[1]?.split('\n### ')[0] ?? '';
}

const readDecision = /Use authorized event evidence[^\n]+Require the native event's permission decision before any file bytes reach completion\./;
const grantDecision = /Report the projected grants and omitted capabilities\. Reject extra grants, including a broader fallback for an unsupported grant\./;

function checkScopedRoute(workflow, trigger) {
  const rows = workflow.split('\n').filter((line) => line.startsWith('| ') &&
    line.split('|')[1].toLowerCase().includes(trigger));
  assert.equal(rows.length, 1, 'Expected one route for ' + trigger);
  assert.match(rows[0], /\| `doctrine:security-assessment`, from Scope and threat model\. The ceiling section is root only \|$/);
}

for (const [role, entry, route, triggers] of [
  ['root', root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/, ['threats', 'vulnerabilities']],
  ['assigned reviewer', leaf, /^## Leaf index$/m, ['authorization boundaries']],
]) {
  test(`${role} uses the scoped procedure before selecting an available runner`, () => {
    assert.match(entry, route);
    for (const trigger of triggers) checkScopedRoute(leaf, trigger);
    const scope = guide.split('\n## Scope and threat model\n')[1]?.split('\n## ')[0] ?? '';
    assert.match(scope, /For scoped evidence review[\s\S]+\[tool authority and evidence\]\(#tool-authority-and-evidence\)[\s\S]+before choosing a runner[\s\S]+even when a runner is available[\s\S]+For other focused threat reviews or agent-tooling vetting, run `workflow security-assess`/);
    assert.match(toolingSection('Tool authority and evidence'), readDecision);
    assert.match(toolingSection('Tool authority and evidence'), grantDecision);
  });
}

test('a security route that skips the scope and threat model section is rejected', () => {
  const mutant = leaf.replace('from Scope and threat model.', 'from Specialized capability ceiling.');
  assert.notEqual(mutant, leaf);
  assert.throws(() => checkScopedRoute(mutant, 'authorization boundaries'), { name: 'AssertionError' });
});

test('a threat-only trigger cannot stand in for an authorization-boundary request', () => {
  const mutant = leaf.replace('authorization boundaries or ', '');
  assert.notEqual(mutant, leaf);
  assert.throws(() => checkScopedRoute(mutant, 'authorization boundaries'), (error) =>
    error instanceof assert.AssertionError && error.actual === 0 && error.expected === 1 &&
    error.message.startsWith('Expected one route for authorization boundaries'));
});

test('removing only the vulnerability cue loses that route', () => {
  const mutant = leaf.replace('Threats, vulnerabilities,', 'Threats,');
  assert.notEqual(mutant, leaf);
  checkScopedRoute(mutant, 'threats');
  checkScopedRoute(mutant, 'authorization boundaries');
  assert.throws(() => checkScopedRoute(mutant, 'vulnerabilities'), (error) =>
    error instanceof assert.AssertionError && error.actual === 0 && error.expected === 1 &&
    error.message.startsWith('Expected one route for vulnerabilities'));
});

test('a configured inline read requires an observed decision before disclosure', () => {
  const section = toolingSection('Tool authority and evidence');
  assert.match(section, /caller, role, action, target and grant expiry/);
  assert.match(section, /missing or expired grant leaves the read unauthorized/);
  assert.match(section, /ordinary tool read leaves inline enforcement unverified/);
  assert.match(section, /allow for `notes\/agenda\.txt` and a denial for `notes\/draft\.txt`/);
  assert.match(section, /the same allow after the first file bytes reach completion fails the review/);

  const lateDecision = section.replace("before any file bytes reach completion", "after any file bytes reach completion");
  assert.notEqual(lateDecision, section);
  assert.doesNotMatch(lateDecision, readDecision);
});

test('a role projection omits unsupported grants and cannot grant a broader substitute', () => {
  const section = toolingSection('Tool authority and evidence');
  assert.match(section, /keeps `read-notes` and reports `list-notes` omitted/);
  assert.match(section, /a projection substituting `manage-notes` for `list-notes` also fails/);
  assert.match(section, /An advisory allowlist leaves enforcement unverified/);
  assert.match(section, /Keep generated material separate from the canonical source/);

  const widerFallback = section.replace('Reject extra grants, including a broader fallback', 'Allow extra grants, including a broader fallback');
  assert.notEqual(widerFallback, section);
  assert.doesNotMatch(widerFallback, grantDecision);
});

test('guest and teardown success require a matching trusted affirmative supervisor result', () => {
  const section = toolingSection('Sandbox receipt');
  assert.match(section, /candidate package digest and verifier digest/);
  assert.match(section, /matching authorization-scoped supervisor record from the existing trusted evidence source/);
  assert.match(section, /Require an affirmative supervisor verdict/);
  assert.match(section, /A failed verdict from that source fails the check/);
  assert.match(section, /Missing or unsupported supervisor evidence leaves the check unverified/);
  assert.match(section, /With the same guest result, identities and teardown, a guest copy of the verdict leaves the check unverified, and a trusted failed verdict fails the check/);
  assert.match(section, /different verifier digest makes the receipt stale/);
  assert.match(section, /missing teardown result leaves cleanup unverified/);
  assert.match(section, /failed teardown fails the sandbox check/);
});

test('the same authorized reader can receive only the verified immutable version', () => {
  const section = toolingSection('Direct upload ownership');
  assert.match(section, /target record, authenticated uploader and stored object/);
  assert.match(section, /actual bytes of that exact object version/);
  assert.match(section, /Mismatched ownership or bytes block attachment/);
  assert.match(section, /Bind the attachment to that immutable verified object identity/);
  assert.match(section, /Check current access again at serving and constrain delivery, including any issued download URL, to the same verified identity/);
  assert.match(section, /Deny serving if the identity differs or cannot be proven/);
  assert.match(section, /authorized reader receives the verified version `photo-v1`\. The same reader is denied if delivery resolves to `photo-v2`/);
  assert.match(section, /different account or a formerly authorized reader is denied/);
});

test('the adapter emits safe correlated errors and drops detail if redaction is uncertain', () => {
  const section = toolingSection('Tool error diagnostics');
  assert.match(section, /bounded error code and opaque correlation ID/);
  assert.match(section, /\bref-42\b[\s\S]+\bsame ID\b/);
  assert.match(section, /different ID cannot support correlation/);
  assert.match(section, /When redaction cannot establish safety, omit detail/);
  assert.match(section, /Keep provider responses, arguments and secrets out of model context/);
});
