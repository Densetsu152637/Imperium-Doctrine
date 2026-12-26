import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guide = read('skills/coding/onboarding.md');
const body = guide.split('\n## Installed and available components\n')[1]?.split('\n## ')[0] ?? '';

/** Rows of the listing table that claim more than their own cells show. */
function unsupported(rows) {
  return rows.filter(([, , , , enablement, evaluation]) =>
    (/^(enabled|disabled)\b/.test(enablement) && !/\((listing|plugin listing|hook panel) \S+\)$/.test(enablement)) ||
    (/^(recorded|stale)\b/.test(evaluation) && !/revision \d+/.test(evaluation)));
}

const rows = body.split('\n').filter((line) => /^\| (skill|workflow|agent|hook) \|/.test(line))
  .map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim()));

test('a listing request reaches the component procedure and a vetting request does not', () => {
  const leaf = read('workflows/AGENTS.leaf.md').split('\n');
  const owners = leaf.filter((line) => /^\|.*component list/.test(line));
  assert.equal(owners.length, 1);
  assert.match(owners[0], /\]\(\.\.\/skills\/coding\/onboarding\.md\) \|$/);
  const vetting = leaf.find((line) => /^\|.*private vulnerability intake/.test(line));
  assert.doesNotMatch(vetting, /component list|onboarding/);
  assert.match(guide, /^Role: shared\..*listing installed and available skills, workflows, agents and hooks\.$/m);
});

test('the procedure stays read-only and hands neighbouring requests to their owners', () => {
  assert.match(body, /gives no authority to install, enable, trust, load or run/);
  for (const owner of ['#repository-host-inventory', '#agent-tooling', '#inspect-hook-declarations']) {
    assert.ok(body.includes(`${owner})`), owner);
  }
  assert.match(body, /otherwise write `unknown`/);
  assert.match(body, /never as empty/);
});

test('component locations come from the host registry and evaluation gaps are not misses', () => {
  for (const field of ['hosts/<id>/host.json', 'skills.roots', 'agents.dir', 'agents.format', 'hooks.mode',
    '`.codex/agents/doctrine-<name>.toml`', '`.agents/agents/doctrine-<name>.md`',
    '`unsupported`', 'claude plugin list --json']) {
    assert.ok(body.includes(field), field);
  }
  assert.ok(body.includes('Built host packages omit `evals/`, so look for cases and results in the source checkout '
    + 'at the installed revision. If that is unavailable, write `unknown` and report the unread source as a gap, '
    + 'not `not found`.'));
});

test('only agent and workflow files are called Claude Code layout and missing host records have a fallback', () => {
  const layout = body.split(/(?<=[.;]) /).filter((sentence) => /Claude Code (layout|only)/.test(sentence));
  assert.equal(layout.length, 1);
  assert.match(layout[0], /`agents\/\*\.md` and `workflows\/\*\.js` are the Claude Code layout/);
  assert.doesNotMatch(layout[0], /skills\/|hooks\/hooks\.json/);
  assert.ok(body.includes('Codex plugins register `skills/` and their `hooks/hooks.json`; standalone Codex uses '
    + '`.agents/skills` stubs; Generic reads `skills/`.'));
  assert.ok(body.includes('Without a packaged `host.json`, use the '
    + '[adapter table](../../hosts/README.md#adapter-documents) (Agents column), the adapter or that revision\'s '
    + 'source `host.json`; Generic has no hooks.'));
  assert.match(read('hosts/README.md'), /^\| Generic AGENTS\.md host \|.*\| none \| inherit \|/m);
  assert.equal(JSON.parse(read('hosts/generic/host.json')).hooks.mode, 'none');
});

test('the delivery check accepts the worked listing and fails overstated rows', () => {
  assert.equal(rows.length, 5);
  assert.deepEqual(unsupported(rows), []);
  assert.equal(new Set(rows.map(([kind, id, origin]) => `${kind} ${id} ${origin}`)).size, rows.length);
  const [first] = rows;
  assert.equal(unsupported([first.with(4, 'enabled (file present)')]).length, 1);
  assert.equal(unsupported([first.with(5, 'recorded (3/3 pass)')]).length, 1);
});

test('Imperium components come from its workflow manifest, not a host record', () => {
  assert.ok(body.includes('Imperium has no `host.json`; read `imperium-workflow.toml`'));
  assert.ok(body.includes('`[ratio.packages]` registers its workflows (`wf_support` is a library)'));
  const manifest = read('imperium-workflow.toml');
  assert.match(manifest, /^\[ratio\.packages\]$/m);
  assert.match(manifest, /^wf_support = /m);
});
