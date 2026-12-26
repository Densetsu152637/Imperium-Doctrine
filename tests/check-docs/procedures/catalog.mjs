import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guide = read('skills/coding/onboarding.md');
const body = guide.split('\n## Installed and available components\n')[1]?.split('\n## ')[0] ?? '';

/** Rows of the listing table that claim more than their own cells show. */
function unsupported(rows) {
  return rows.filter(([, , , , enablement, evaluation]) =>
    (/^(enabled|disabled)\b/.test(enablement) && !/\((listing|hook panel) \S+\)$/.test(enablement)) ||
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

test('the delivery check accepts the worked listing and fails overstated rows', () => {
  assert.equal(rows.length, 4);
  assert.deepEqual(unsupported(rows), []);
  assert.equal(new Set(rows.map(([kind, id, origin]) => `${kind} ${id} ${origin}`)).size, rows.length);
  const [first] = rows;
  assert.equal(unsupported([first.with(4, 'enabled (file present)')]).length, 1);
  assert.equal(unsupported([first.with(5, 'recorded (3/3 pass)')]).length, 1);
});
