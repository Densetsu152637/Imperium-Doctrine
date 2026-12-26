import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLink } from '../../../scripts/hosts/lib/links.mjs';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const section = 'Reviewing Codex settings and runner identity';
const adapter = 'hosts/codex.md';
const settingsPath = '.codex/config.toml';
const agentPath = '.codex/agents/doctrine-critic.toml';
const root = { file: 'workflows/AGENTS.root.md', trigger: 'Host tool mapping' };
const leaf = { file: 'workflows/AGENTS.leaf.md', trigger: 'Host tool names', leaf: true };

function roleRow(pack, role) {
  return pack(role.file).split('\n').find((line) => line.startsWith('| ' + role.trigger + ' |'));
}

function reviewSource(pack, entry, role, namedSection) {
  const entryLinks = [...pack(entry).matchAll(/\]\(([^)]+)\)/g)];
  assert.ok(entryLinks.some(([, target]) => resolveLink(entry, target)?.path === role.file), role.file);
  const row = roleRow(pack, role);
  const href = row?.match(/\]\(([^)]+)\)/)?.[1];
  assert.ok(href, 'role row must link to an adapter');
  const destination = resolveLink(role.file, href);
  assert.equal(destination?.path, adapter);
  assert.ok(['', '#loading', '#reviewing-codex-settings-and-runner-identity'].includes(destination.suffix),
    'role link must reach the review section, its parent, or the adapter entry');
  if (role.leaf) {
    assert.match(row, /Only the .* section named in the brief/);
    if (namedSection !== section) return null;
  }

  const loading = pack(destination.path).split('\n## Loading\n')[1]?.split('\n## ')[0];
  const review = loading?.split('\n### ' + section + '\n')[1]?.split('\n### ')[0];
  assert.ok(review, 'the linked adapter must contain the review under Loading');
  const [inventory, controls, identity] = [...review.matchAll(/^\d\. (.+)$/gm)].map(([, step]) => step);
  const settingsExample = review.split('\n\n').find((paragraph) => paragraph.startsWith('For example, a project'));
  const runnerExample = review.split('\n\n').find((paragraph) => paragraph.startsWith('If the launch record'));
  return { inventory, controls, identity, settingsExample, runnerExample };
}

function withReplacement(pack, file, original, replacement) {
  const text = pack(file);
  assert.ok(text.includes(original), 'negative control must change the selected source');
  return (path) => path === file ? text.replace(original, replacement) : pack(path);
}

function withoutSessionAuthority({ controls, settingsExample }) {
  assert.match(controls,
    /If the session, layer selection or applicable approval and sandbox controls cannot be established, mark the corresponding result `unknown`/,
    'permissions without session evidence remain unknown');
  assert.match(settingsExample,
    /If an in-scope user file declares a different sandbox mode, cite both declarations and keep the same `unknown` result until the live controls are established/,
    'conflicting declarations retain both sources while permission remains unknown');
}

function withoutRunnerDeclaration({ identity, runnerExample }) {
  assert.match(identity, /If the live host cannot be established, mark it `unknown`/);
  assert.match(runnerExample,
    /With no declaration, report the runner label as `unknown` even when Codex is the only repository marker/,
    'a marker-only checkout leaves the runner label unknown');
}

// The cases read the packaged guide and agent projection. The review inputs below are illustrative.
test('the packaged Codex configuration and runner review', async (t) => {
  const { hosts, errors } = loadRegistry(DEFAULT_ROOT);
  assert.deepEqual(errors, []);
  const codex = hosts.find(({ id }) => id === 'codex');
  const { contents } = renderPackage(codex, { root: DEFAULT_ROOT });
  const pack = (path) => {
    assert.ok(contents.has(path), path);
    return contents.get(path).toString('utf8');
  };
  const entry = codex.entry.file;

  await t.test('both rendered role links reach the guide, and a leaf must name the subsection', () => {
    assert.equal(reviewSource(pack, entry, leaf, 'Local plugin installation'), null);
    assert.deepEqual(reviewSource(pack, entry, root), reviewSource(pack, entry, leaf, section));

    for (const role of [root, leaf]) {
      const row = roleRow(pack, role);
      const retargeted = row.replace(/\]\([^)]+\)/, '](../hosts/README.md)');
      const offSection = row.replace(/\]\([^)]+\)/, '](../hosts/codex.md#rollback)');
      for (const changed of ['', retargeted, offSection]) {
        const mutant = withReplacement(pack, role.file, row, changed);
        assert.throws(() => reviewSource(mutant, entry, role, section), assert.AssertionError);
      }
    }
  });

  await t.test('root project-only review leaves the optional home uninspected and model and effort inherited', () => {
    const { inventory, controls, settingsExample } = reviewSource(pack, entry, root);
    assert.ok(inventory.includes(settingsPath));
    assert.match(inventory, /separately from the active Codex home’s `config\.toml`/);
    assert.match(inventory, /Include user-home settings only when the review scope permits reading them/);
    assert.match(controls, /Mark omitted model and effort overrides as inherited/);
    assert.match(settingsExample, /project-only review with no session evidence.*user settings uninspected and effective permissions `unknown`/);
    assert.equal(contents.has(settingsPath), false, 'the pack does not generate settings');
    const agent = pack(agentPath);
    assert.match(agent, /^name = "doctrine-critic"$/m);
    assert.doesNotMatch(agent, /^(model|model_reasoning_effort|sandbox_mode) =/m);
  });

  await t.test('root review leaves conflicting declarations unknown, and cites controls for an observed denial', () => {
    const source = reviewSource(pack, entry, root);
    withoutSessionAuthority(source);
    assert.match(source.controls,
      /For a requested write, record the write as denied if the observed session has a read-only sandbox and approval is unavailable\. Cite the target path and those controls/);

    const mutant = withReplacement(pack, adapter, ', mark the corresponding result `unknown`', '');
    assert.throws(() => withoutSessionAuthority(reviewSource(mutant, entry, root)),
      /permissions without session evidence remain unknown/);
  });

  await t.test('leaf review preserves the launch label across conflicting markers and leaves a marker-only runner unknown', () => {
    const source = reviewSource(pack, entry, leaf, section);
    assert.match(source.identity, /Record any host identity exposed by the session and any repository markers as separate observations/);
    assert.match(source.identity, /Preserve the declared label when markers disagree/);
    assert.match(source.runnerExample,
      /declares `build-runner`.*`\.codex\/` and `\.claude\/`, report `build-runner` as declared, list both marker paths, and keep the observed host `unknown` unless the session identifies it/);
    withoutRunnerDeclaration(source);

    const mutant = withReplacement(pack, adapter,
      ' With no declaration, report the runner label as `unknown` even when Codex is the only repository marker.', '');
    assert.throws(() => withoutRunnerDeclaration(reviewSource(mutant, entry, leaf, section)),
      /a marker-only checkout leaves the runner label unknown/);
  });
});
