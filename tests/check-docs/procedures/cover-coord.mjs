import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { readFile, readJson, timeOf } from '../../../scripts/pursue/check-in/files.mjs';
import { readLeases } from '../../../scripts/pursue/check-in/hardware.mjs';
import { coversPath } from '../../../scripts/pursue/check-in/pool-plan.mjs';

const asOf = '2030-01-15T10:05:00Z';
const maxAgeSeconds = 120;
const sessions = ['west', 'east'];

function documentedExample(file, heading, language) {
  const doc = readFileSync(new URL(`../../../skills/pursue/${file}.md`, import.meta.url), 'utf8');
  const section = doc.replaceAll('\r\n', '\n').split(`## ${heading}\n`)[1];
  const fence = '\x60\x60\x60';
  return section.split(`${fence}${language}\n`)[1].split(`\n${fence}`)[0];
}

function scratchFile(t, name) {
  const directory = mkdtempSync(join(tmpdir(), 'cover-coord-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, name);
}

function observation(timestamp) {
  const at = timeOf(timestamp);
  if (at === null || at > timeOf(asOf)) {
    return { observed_at: at === null ? null : timestamp, age_seconds: null, freshness: 'unknown' };
  }
  const ageSeconds = (timeOf(asOf) - at) / 1000;
  return {
    observed_at: timestamp,
    age_seconds: ageSeconds,
    freshness: ageSeconds > maxAgeSeconds ? 'stale' : 'current',
  };
}

const snapshots = [
  {
    session: 'west',
    tasks: [{ task: 'A', at: '2030-01-15T10:04:50Z' }],
    events: [],
  },
  {
    session: 'east',
    tasks: [{ task: 'B', at: '2030-01-15T10:04:40Z' }],
    events: [
      { event: 'e17', task: 'B', at: '2030-01-15T10:01:00Z' },
      { event: 'e18', task: 'C' },
    ],
  },
];

const taskKey = (session, task) => JSON.stringify([session, task]);
const leases = [
  { session: 'west', task: 'A', at: '2030-01-15T10:04:55Z', expiresAt: '2030-01-15T10:04:58Z' },
];

function taskLease(evidence, { session, task }) {
  const matches = evidence.filter((row) => row.session === session && row.task === task);
  if (matches.length !== 1 || timeOf(matches[0].at) === null) {
    return { ...observation(), expires_at: null, expiry: 'unknown' };
  }
  const { at, expiresAt } = matches[0];
  const expires = timeOf(expiresAt);
  if (expires === null) return { ...observation(at), expires_at: null, expiry: 'unknown' };
  return {
    ...observation(at), expires_at: expiresAt,
    expiry: expires <= timeOf(asOf) ? 'expired' : 'not elapsed',
  };
}

// The examples exercise the manual procedure over fixture records. There is no live export or writer.
function project(sources, lanes, taskLeases = []) {
  const tasks = sources.flatMap(({ session, tasks }) => tasks.map(({ task, at }) => {
    const lane = lanes.get(taskKey(session, task)) ?? null;
    return {
      session, task, lane, lane_status: lane === null ? 'unknown' : 'known',
      ...observation(at), lease: taskLease(taskLeases, { session, task }),
    };
  }));
  const byTask = new Map(tasks.map((row) => [taskKey(row.session, row.task), row]));
  const events = sources.flatMap(({ session, events }) => events.map(({ event, task, at }) => {
    const match = byTask.get(taskKey(session, task));
    return {
      session, event, task: task ?? null, lane: match?.lane ?? null,
      reference: match ? 'matched' : (task == null ? 'unknown' : 'orphan'),
      ...observation(at),
    };
  }));
  return { tasks, events };
}

test('coordination handoff reads back stable keys, independent ages and unresolved references', (t) => {
  const lanes = new Map([[taskKey('west', 'A'), 'build']]);
  const handoff = {
    as_of: asOf,
    max_age_seconds: maxAgeSeconds,
    scope: { sessions, complete: false },
    ...project(snapshots, lanes, leases),
  };
  const path = scratchFile(t, 'lane-handoff.json');
  writeFileSync(path, JSON.stringify(handoff));
  const receipt = readJson(path);
  assert.equal(receipt.ok, true);
  const expected = JSON.parse(documentedExample('ledger', 'Private lane handoff', 'json'));
  assert.deepEqual(receipt.value.value, expected);
});

test('a fresh ordinary session lease cannot establish task freshness or expiry', (t) => {
  const hardwareRoot = scratchFile(t, 'hardware');
  const leaseDir = join(hardwareRoot, 'v2', 'leases', 'sample');
  const now = timeOf(asOf);
  mkdirSync(leaseDir, { recursive: true });
  writeFileSync(join(leaseDir, 'lease.json'), JSON.stringify({
    v: 2, sessionId: 'east', agentId: 'B', heartbeatAt: now - 1000,
    kind: 'reservation', amounts: { cpu: 1 }, reservedUntil: now + 1000,
  }));
  const observed = readLeases({ hardwareRoot, session: 'east' }, now);
  assert.equal(observed.ok, true);
  assert.deepEqual(observed.value, { at: now, value: [{ status: 'reserved', resources: ['cpu'] }] });
  const afterExpiry = readLeases({ hardwareRoot, session: 'east' }, now + 1000);
  assert.deepEqual(afterExpiry, { ok: true, value: { at: now + 1000, value: [] } });
  const sessionSnapshot = { ...snapshots[1], leases: observed.value };
  const sameTaskOtherSession = [{ session: 'west', task: 'B', at: asOf, expiresAt: asOf }];
  const { tasks } = project([sessionSnapshot], new Map(), sameTaskOtherSession);
  assert.deepEqual(tasks[0].lease, {
    observed_at: null, age_seconds: null, freshness: 'unknown', expires_at: null, expiry: 'unknown',
  });
});

test('a valid future observation keeps its timestamp and differs from a missing timestamp', () => {
  const future = '2030-01-15T10:05:01Z';
  const sources = [{
    ...snapshots[1],
    events: [{ event: 'e19', task: 'B', at: future }, { event: 'e20', task: 'B' }],
  }];
  const { events } = project(sources, new Map());
  assert.deepEqual(events.map(({ observed_at, age_seconds, freshness }) => ({
    observed_at, age_seconds, freshness,
  })), [
    { observed_at: future, age_seconds: null, freshness: 'unknown' },
    { observed_at: null, age_seconds: null, freshness: 'unknown' },
  ]);
});

test('a missing task reference stays unknown and a same-named task in another session cannot supply a lane', () => {
  const sources = [snapshots[0], {
    session: 'east', tasks: [],
    events: [{ event: 'e19', task: 'A' }, { event: 'e20' }],
  }];
  const { events } = project(sources, new Map([[taskKey('west', 'A'), 'build']]));
  assert.deepEqual(events.map(({ event, lane, reference }) => ({ event, lane, reference })), [
    { event: 'e19', lane: null, reference: 'orphan' },
    { event: 'e20', lane: null, reference: 'unknown' },
  ]);
});

const consumer = { session: 'east', task: 'B', path: 'docs/render.mjs', revision: 'r20' };
const provider = { task: 'A', path: 'lib/format.mjs', revision: 'r21' };

function inspectFixtureImport(source, module, taskAt, taskLeases = []) {
  const task = observation(taskAt).freshness;
  if (source === undefined) return { edge: 'unknown', reason: 'source not supplied', task };
  if (!source.ok) return { edge: 'unknown', reason: source.error };
  for (const [index, line] of source.value.text.split('\n').entries()) {
    // Match the simple one-line named import in this fixture only. Production review uses the project's module rules.
    const specifier = /^\s*import \{ \w+ \} from '(\.[^']+)';\s*$/.exec(line)?.[1];
    if (!specifier || posix.join(posix.dirname(consumer.path), specifier) !== provider.path) continue;
    if (!module?.ok) return { edge: 'unknown', reason: 'target source unavailable' };
    return {
      edge: 'observed',
      from: consumer.task,
      to: provider.task,
      locator: `${consumer.revision}:${consumer.path}:${index + 1}`,
      target: `${provider.revision}:${provider.path}`,
      task,
      lease: taskLease(taskLeases, consumer).freshness,
    };
  }
  return { edge: 'not found' };
}

test('a direct source dependency can link disjoint write sets without clearing stale task or missing lease evidence', (t) => {
  const consumerFile = scratchFile(t, 'render.mjs');
  const providerFile = scratchFile(t, 'format.mjs');
  writeFileSync(consumerFile, documentedExample('check-in', 'Reconcile parallel assignments', 'js'));
  assert.deepEqual(inspectFixtureImport(readFile(consumerFile), readFile(providerFile)), {
    edge: 'unknown', reason: 'target source unavailable',
  });
  writeFileSync(providerFile, 'export const format = (value) => String(value);');
  assert.equal(coversPath(provider.path, consumer.path), false);
  assert.equal(coversPath(consumer.path, provider.path), false);
  assert.deepEqual(inspectFixtureImport(readFile(consumerFile), readFile(providerFile), '2030-01-15T10:01:00Z'), {
    edge: 'observed', from: 'B', to: 'A',
    locator: 'r20:docs/render.mjs:1', target: 'r21:lib/format.mjs',
    task: 'stale', lease: 'unknown',
  });
});

test('a commented import, missing file and stale status alone yield different evidence', (t) => {
  const path = scratchFile(t, 'render.mjs');
  assert.deepEqual(inspectFixtureImport(readFile(path)), { edge: 'unknown', reason: 'missing' });
  const source = documentedExample('check-in', 'Reconcile parallel assignments', 'js');
  writeFileSync(path, `// ${source}`);
  assert.deepEqual(inspectFixtureImport(readFile(path)), { edge: 'not found' });
  assert.deepEqual(inspectFixtureImport(undefined, undefined, '2030-01-15T10:01:00Z'), {
    edge: 'unknown', reason: 'source not supplied', task: 'stale',
  });
});

function assessFixtureWrite(path, assignments, { subtree = false } = {}) {
  const target = posix.normalize(path);
  if (target === '..' || target.startsWith('../') || posix.isAbsolute(target)) {
    return { target, result: 'hold', reason: 'outside worktree' };
  }
  const fresh = assignments.filter((row) => observation(row.at).freshness === 'current');
  const conflict = fresh.find(({ owner, path }) => owner !== 'B' &&
    (coversPath(path, target) || (subtree && coversPath(target, path))));
  if (conflict) {
    return { target, result: 'hold', root: { owner: conflict.owner, revision: conflict.revision } };
  }
  const own = fresh.some(({ owner, path }) => owner === 'B' && coversPath(path, target));
  return { target, result: own ? 'eligible' : 'scope unverified' };
}

test('a current overlap holds the exact target and its alias without blocking a disjoint write', () => {
  const assignments = [
    { owner: 'B', path: 'shared.txt', revision: 'r21', at: '2030-01-15T10:01:00Z' },
    { owner: 'A', path: 'shared.txt', revision: 'r22', at: '2030-01-15T10:04:50Z' },
    { owner: 'B', path: 'notes', revision: 'r22', at: '2030-01-15T10:04:50Z' },
  ];
  const held = { target: 'shared.txt', result: 'hold', root: { owner: 'A', revision: 'r22' } };
  assert.deepEqual(assessFixtureWrite('shared.txt', assignments), held);
  assert.deepEqual(assessFixtureWrite('notes/../shared.txt', assignments), held);
  assert.deepEqual(assessFixtureWrite('notes/summary.txt', assignments), {
    target: 'notes/summary.txt', result: 'eligible',
  });
  assert.equal(assessFixtureWrite('shared.txt', assignments.slice(0, 1)).result, 'scope unverified');
  assert.equal(assessFixtureWrite('../notes/summary.txt', assignments).result, 'hold');
});

test('a nested reservation holds a directory rename while keeping a disjoint file eligible', () => {
  const assignments = [
    { owner: 'B', path: 'notes', revision: 'r22', at: asOf },
    { owner: 'B', path: 'archive', revision: 'r22', at: asOf },
    { owner: 'A', path: 'notes/shared.txt', revision: 'r22', at: asOf },
  ];
  const endpoints = ['notes', 'archive'].map((path) =>
    assessFixtureWrite(path, assignments, { subtree: true }));
  assert.deepEqual(endpoints, [
    { target: 'notes', result: 'hold', root: { owner: 'A', revision: 'r22' } },
    { target: 'archive', result: 'eligible' },
  ]);
  assert.deepEqual(assessFixtureWrite('notes/summary.txt', assignments), {
    target: 'notes/summary.txt', result: 'eligible',
  });
});
