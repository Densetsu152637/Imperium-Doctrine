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

test('a lead or assigned reviewer can reach the tool authority procedure through the existing security owner', () => {
  assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /\| Threats and vulnerabilities \| `doctrine:security-assessment`, from Scope and threat model\./);
  assert.match(guide, /\[tool authority and evidence\]\(#tool-authority-and-evidence\)/);
  assert.match(guide, /## Scope and threat model[\s\S]+if no runner or not permitted, follow the steps below/);
  assert.notEqual(toolingSection('Tool authority and evidence'), '');
});

test('a configured inline read needs current scoped authority and an observed native decision', () => {
  const section = toolingSection('Tool authority and evidence');
  assert.match(section, /caller, role, action, target and grant expiry/);
  assert.match(section, /missing or expired grant leaves the read unauthorized/);
  assert.match(section, /different target is denied, leave the finding open/);
  assert.match(section, /ordinary tool read leaves inline enforcement unverified/);
  assert.match(section, /allow for `notes\/agenda\.txt` and a denial for `notes\/draft\.txt`/);
});

test('the declared role subset reports omissions and rejects extra grants or an advisory declaration', () => {
  const section = toolingSection('Tool authority and evidence');
  assert.match(section, /keeps `read-notes` and reports `list-notes` omitted/);
  assert.match(section, /Adding `write-notes` fails the review/);
  assert.match(section, /An advisory allowlist leaves enforcement unverified/);
  assert.match(section, /Keep generated material separate from the canonical source/);
});

test('the sandbox receipt distinguishes guest observations from supervisor and cleanup failures', () => {
  const section = toolingSection('Sandbox receipt');
  assert.match(section, /candidate package digest and verifier digest/);
  assert.match(section, /guest asserts that the sample file opens/);
  assert.match(section, /supervisor identifies the matching package and verifier and confirms teardown/);
  assert.match(section, /different verifier digest makes the receipt stale/);
  assert.match(section, /missing teardown result leaves cleanup unverified/);
  assert.match(section, /failed teardown fails the sandbox check/);
});

test('a direct upload needs byte verification at attachment and independent authorization at serving', () => {
  const section = toolingSection('Direct upload ownership');
  assert.match(section, /target record, authenticated uploader and stored object/);
  assert.match(section, /actual bytes of that exact object version/);
  assert.match(section, /Mismatched ownership or bytes block attachment/);
  assert.match(section, /Check current access again at serving/);
  assert.match(section, /different account or a formerly authorized reader is denied/);
});

test('the adapter emits safe correlated errors and drops diagnostic detail if redaction is uncertain', () => {
  const section = toolingSection('Tool error diagnostics');
  assert.match(section, /bounded error code and opaque correlation ID/);
  assert.match(section, /\bref-42\b[\s\S]+\bsame ID\b/);
  assert.match(section, /different ID cannot support correlation/);
  assert.match(section, /When redaction cannot establish safety, omit detail/);
  assert.match(section, /Keep provider responses, arguments and secrets out of model context/);
});
