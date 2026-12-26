import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const fromRoot = (path) => read('../../../' + path);
const languages = fromRoot('skills/coding/languages/README.md');

test('root and leaf can reach the language review procedure through the coding owner', () => {
  const root = fromRoot('workflows/AGENTS.root.md');
  const leaf = fromRoot('workflows/AGENTS.leaf.md');
  const coding = fromRoot('skills/coding/SKILL.md');
  assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /Changing or reviewing code[^|\r\n]*\| `doctrine:coding` \(Apply these rules\)/);
  assert.match(coding, /Load the \[language guide\]\(languages\/README\.md\).*reviewing such code/);
  assert.match(languages, /## Using a guide\s[\s\S]*?### Choose the review check/);
  assert.match(coding, /small edits inside an existing function need none/);
  assert.doesNotMatch(leaf, /Docs, specs, reports[^|\r\n]*\|[^\r\n]*languages\/README\.md/);
});

test('the critic can review a language boundary without taking ownership of changes', () => {
  const critic = fromRoot('agents/critic.md');
  assert.match(critic, /Check code against its \[language guide\]\(.*?\/languages\/README\.md\)/);
  assert.match(critic, /Treat reviewed product\/source paths as read-only/);
  assert.match(languages, /Role: shared\..*Load when: writing or reviewing code/);
  assert.match(languages, /Tooling section even when no source changes/);
});

test('select only the matching guide and keep React and plain TypeScript routes distinct', () => {
  assert.match(languages, /both react\.md and typescript-javascript\.md/);
  assert.match(languages, /plain `\.js` or `\.ts` loads only typescript-javascript\.md/);
  assert.match(languages, /\[Index\]\(#index\).*select the matching case/);
  assert.match(languages, /working case to pass and the near-miss to produce the named diagnostic/);
  assert.match(languages, /If the near-miss passes, first check that the target and flags are active/);
});

const cases = [
  ['typescript-javascript', 'conventions', ['compiler should reject', 'undocumented variant', 'revise the contract with its callers']],
  ['dart', 'conventions', ['A second run must leave the generated diff unchanged', 'stale generated binding should fail', 'Regenerate from the tracked input']],
  ['fsharp', 'conventions', ['missing invoice', 'saving is skipped', 'hidden dependency', 'Pass it at the boundary']],
  ['perl', 'conventions', ['declared minimum Perl', 'extra-argument rejection', '@EXPORT_OK', 'trying to change an attribute fails', 'keep the existing calling convention']],
  ['php', 'tooling', ['checked-in Composer scripts', 'formatting drift fixture', 'separate type mismatch', 'rerun both']],
  ['cpp', 'safety', ['one release', 'bad instantiation', 'racy teardown', 'Repair the ownership boundary']],
  ['rust', 'conventions', ['Borrowed', 'Owned', 'illegal transition', 'downstream implementation of the sealed trait', 'narrow the public API']],
  ['kotlin', 'conventions', ['Store by delegate', 'nullable mapping', 'receiver returned in place of the mapped result', 'make dispatch explicit']],
  ['swift', 'conventions', ['actor-owned mutable cache', 'non-Sendable', '@concurrent', 'rejects a late result', 'fix the crossing type']],
  ['go', 'conventions', ['useful zero value', 'errors.Is', 'invalid option', 'fail the cause assertion', 'wrap the original cause']],
  ['python', 'conventions', ['FileNotFoundError', 'file closes if decoding fails', 'broad catch', 'narrow the handler']],
  ['solidity', 'safety', ['same address on two fixture chains', 'above the client', 'floating-point conversion', 'keep the raw integer amount']],
];

for (const [guide, section, signals] of cases) {
  test(guide + ' review links to its guide and specifies distinguishing evidence', () => {
    const target = '(' + guide + '.md#' + section + ')';
    const example = languages.split(/\r?\n/).find((line) => line.startsWith('- **[') && line.includes(target));
    assert.ok(example, 'language case is missing for ' + target);
    for (const signal of signals) assert.ok(example.includes(signal), 'missing evidence: ' + signal);
    const index = languages.split('## Index')[1];
    assert.ok(index.includes('](' + guide + '.md)'), 'language guide is missing from index');
    const guideText = fromRoot('skills/coding/languages/' + guide + '.md');
    assert.ok(guideText.toLowerCase().includes('## ' + section), 'missing target heading');
  });
}

test('standalone retry, refactor and removal cases point to the responsible guides', () => {
  assert.match(languages, /Service retries.*design\.md#decoupling-and-interfaces.*debugging\/SKILL\.md.*transient recovery.*permanent failure.*exhausted budget.*open breaker without a probe slot/);
  assert.match(languages, /behavior-preserving refactor.*SKILL\.md#validation-and-completion.*establish green.*malformed input.*changed error or result stops/);
  assert.match(languages, /dead code.*maintainability\.md#change-hygiene.*published exports.*dynamic imports.*dependency manifests.*still miss a plugin.*restore that unit/);
});
