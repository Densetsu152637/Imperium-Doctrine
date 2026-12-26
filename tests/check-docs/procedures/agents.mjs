import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { linkRel, roleOf, section } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const rootEntrance = 'workflows/AGENTS.root.md';
const leafEntrance = 'workflows/AGENTS.leaf.md';
const dispatch = 'skills/dispatch/SKILL.md';
const coordination = 'skills/dispatch/coordination.md';

function readSection(file, heading) {
  const found = section(read(file), heading);
  assert.ok(found, `${file} must contain ${heading}`);
  return found.lines.join('\n');
}

test('the root dispatch route carries a request-only roster, while leaves follow the handoff contract', () => {
  const dispatchRoute = read(rootEntrance).split('\n').find((row) => /^\| Delegating, assigning,/.test(row));
  assert.match(dispatchRoute, /not merely naming a role.*doctrine:dispatch/);
  assert.doesNotMatch(read(leafEntrance), /\x60doctrine:dispatch\x60|requested-rosters/);
  assert.equal(roleOf(read(dispatch)), 'root');
  assert.equal(roleOf(read(coordination)), 'root');
  const intake = readSection(dispatch, 'Dispatch and acceptance');
  assert.match(intake, /explicitly requests a roster.*\(#requested-rosters\)/);
  assert.match(intake, /For a fixed batch,.*\(coordination\.md#reconciling-batch-returns\)/);
  assert.match(intake, /For a requested harness proof,.*\(coordination\.md#checking-harness-evidence\)/);
  assert.match(readSection(dispatch, 'Requested rosters'), /Routine assignments continue through normal dispatch/);

  const leafReturn = readSection(leafEntrance, 'Execution and return');
  const template = leafReturn.match(/\[result schema\]\(([^)]+)\)/)?.[1];
  assert.equal(linkRel(root, leafEntrance, template), 'templates/subagent-result.md');
  assert.match(read(linkRel(root, leafEntrance, template)), /root alone records .accepted./);
});

test('the roster example marks ambiguous and unavailable profiles and preserves the requested subset', () => {
  assert.equal(roleOf(read('agents/researcher.md')), 'leaf');
  assert.equal(roleOf(read('agents/critic.md')), 'leaf');
  const roster = readSection(dispatch, 'Requested rosters');

  assert.match(roster, /researcher.*critic.*selectable/i);
  assert.match(roster, /duplicate.*implementer.*unverified/i);
  assert.match(roster, /model-scout.*unavailable/i);
  assert.match(roster, /user selects only.*researcher.*absent.*synthesis/i);
  assert.match(roster, /recorded implementer.*independent critic/i);
  assert.match(roster, /host.*profile catalog/i);
});

test('fixed-batch intake requires attributable results and keeps unresolved assignments visible', () => {
  const returns = readSection(coordination, 'Reconciling batch returns');
  assert.match(returns, /stable.*task ID.*revision/i);
  assert.match(returns, /A-01.*verified.*A-02.*absent.*A-03.*duplicate/s);
  assert.match(returns, /A-04.*stale.*A-99.*unknown/s);
  assert.match(returns, /transport.*source.*revision/i);
  assert.match(returns, /unverified provenance.*open/i);
  assert.match(returns, /independent ready work/i);
});

test('evidence review distinguishes a reproduced failure from an unobservable harness boundary', () => {
  const evidence = readSection(coordination, 'Checking harness evidence');
  assert.match(evidence, /same check.*failed.*passes/i);
  assert.match(evidence, /prompt assembly.*tool call.*stored state.*provider transport.*rendered output/i);
  assert.match(evidence, /observation format.*context budget/i);
  assert.match(evidence, /neither.*transport.*unverified/i);
});
