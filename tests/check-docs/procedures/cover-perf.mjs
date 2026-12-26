import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const readGuide = (guide) => readFileSync(new URL(`../../../skills/${guide}/performance.md`, import.meta.url), 'utf8');
const timingExample = readGuide('operations').match(/^```json\r?\n([\s\S]*?)^```$/m);
assert.ok(timingExample, 'the documented timing record is available as JSON');
const timing = JSON.parse(timingExample[1]);

function buildGroup(run, mode) {
  return {
    revision: run.revision,
    conditions: {
      workload: timing.workload,
      metric: timing.metric,
      environment: timing.environment,
      mode,
      protocol: timing.groups[mode],
    },
    samples: run[mode],
  };
}

function summarize(samples) {
  const sorted = samples.toSorted((left, right) => left - right);
  const min = sorted[0];
  const max = sorted.at(-1);
  const count = sorted.length;
  const median = (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
  return { min, max, count, median };
}

function compare(baseline, candidate) {
  const fields = Object.keys(baseline.conditions);
  const mismatch = fields.find((field) => !isDeepStrictEqual(baseline.conditions[field], candidate.conditions[field]));
  if (mismatch) return { verdict: 'incomparable', field: mismatch };
  const repeats = baseline.conditions.protocol.repeats;
  if ([baseline, candidate].some(({ samples }) => samples.length !== repeats || !samples.every(Number.isFinite))) {
    return { verdict: 'incomparable', field: 'samples' };
  }
  const before = summarize(baseline.samples);
  const after = summarize(candidate.samples);
  const noise = Math.max(before.max - before.min, after.max - after.min);
  const delta = before.median - after.median;
  return { verdict: delta > noise ? 'clears timing threshold' : 'no demonstrated improvement', before, after, delta, noise };
}

test('performance procedure compares same-state builds a week apart', () => {
  const [baseline, candidate] = timing.runs;
  assert.notEqual(baseline.revision, candidate.revision);
  assert.equal((Date.parse(candidate.date) - Date.parse(baseline.date)) / (24 * 60 * 60 * 1000), 7);
  assert.deepEqual(compare(buildGroup(baseline, 'cold'), buildGroup(candidate, 'cold')), {
    verdict: 'clears timing threshold',
    before: { min: 802, max: 810, count: 5, median: 806 },
    after: { min: 772, max: 780, count: 5, median: 776 },
    delta: 30,
    noise: 8,
  });
  const warm = compare(buildGroup(baseline, 'warm'), buildGroup(candidate, 'warm'));
  assert.equal(warm.verdict, 'no demonstrated improvement');
  assert.equal(warm.delta, 1);
  assert.equal(warm.noise, 4);
});

test('performance procedure rejects the faster warm candidate against a cold baseline', () => {
  const [baseline, candidate] = timing.runs;
  const cold = buildGroup(baseline, 'cold');
  const warm = buildGroup(candidate, 'warm');
  assert.ok(summarize(warm.samples).median < summarize(cold.samples).median);
  assert.deepEqual(compare(cold, warm), { verdict: 'incomparable', field: 'mode' });
});

test('performance procedure names changed input and missing samples', () => {
  const [baseline, candidate] = timing.runs.map((run) => buildGroup(run, 'cold'));
  const workload = { ...candidate.conditions.workload, input: 'site-600-pages/v2' };
  const changedInput = { ...candidate, conditions: { ...candidate.conditions, workload } };
  assert.deepEqual(compare(baseline, changedInput), { verdict: 'incomparable', field: 'workload' });
  assert.deepEqual(compare(baseline, { ...candidate, samples: candidate.samples.slice(1) }), {
    verdict: 'incomparable',
    field: 'samples',
  });
});

const retentionExample = readGuide('coding').match(/^### Retained memory\r?\n([\s\S]*?)(?=^### )/m);
assert.ok(retentionExample, 'the documented heap example is available');

function observedCounts(label) {
  const row = retentionExample[1].split(/\r?\n/).find((line) => line.startsWith(`| ${label} |`));
  assert.ok(row, `missing heap observation row: ${label}`);
  return row.split('|').slice(2, -1).map((value) => Number(value.trim()));
}

function retainingPaths(root, kind, path = []) {
  if (root?.kind === kind) return [path.join(' → ')];
  if (!root || typeof root !== 'object') return [];
  return Object.entries(root).flatMap(([edge, child]) => retainingPaths(child, kind, [...path, edge]));
}

function runPanelCycle(state, teardown) {
  const panel = { kind: 'detached panel' };
  const registration = { callback: { panel } };
  const previousRegistrations = state.settled.window.resizeRegistrations;
  const opened = {
    window: { resizeRegistrations: [...previousRegistrations, registration] },
    view: { panel, buffer: { kind: 'render buffer' } },
    layoutCache: state.settled.layoutCache ?? { kind: 'cached layout' },
  };
  const resizeRegistrations = teardown ? previousRegistrations : opened.window.resizeRegistrations;
  return {
    actions: state.actions + 1,
    buffersSeen: state.buffersSeen + retainingPaths(opened, 'render buffer').length,
    settled: { window: { resizeRegistrations }, layoutCache: opened.layoutCache },
  };
}

function replayPanel(teardown) {
  const checkpoints = observedCounts('Observation at settled action counts');
  const initial = { actions: 0, buffersSeen: 0, settled: { window: { resizeRegistrations: [] } } };
  const steps = [initial];
  for (const actions of checkpoints.slice(1)) {
    const previous = steps.at(-1);
    const batch = Array.from({ length: actions - previous.actions });
    steps.push(batch.reduce((state) => runPanelCycle(state, teardown), previous));
  }
  return steps;
}

function panelCounts(snapshots) {
  return snapshots.map(({ settled }) => retainingPaths(settled, 'detached panel').length);
}

function panelOwners(snapshot) {
  const paths = snapshot ? retainingPaths(snapshot, 'detached panel') : [];
  return paths.length ? { status: 'observed', paths } : { status: 'unverified' };
}

test('performance procedure observes growing retained panels and their owner in synthetic snapshots', () => {
  const snapshots = replayPanel(false);
  assert.deepEqual(panelCounts(snapshots), observedCounts('Open/close with listener left registered, retained panels'));
  const { status, paths: owners } = panelOwners(snapshots.at(-1).settled);
  assert.equal(status, 'observed');
  assert.equal(owners.length, 60);
  assert.ok(owners.every((path) => /^window → resizeRegistrations → \d+ → callback → panel$/.test(path)));
});

test('performance procedure replays teardown at identical settled action counts', () => {
  const snapshots = replayPanel(true);
  assert.deepEqual(snapshots.map(({ actions }) => actions), replayPanel(false).map(({ actions }) => actions));
  assert.deepEqual(panelCounts(snapshots), observedCounts('Open/close with listener removed, retained panels'));
  assert.deepEqual(retainingPaths(snapshots.at(-1).settled, 'detached panel'), []);
});

test('performance procedure distinguishes transient buffers and bounded warmup from retained growth', () => {
  for (const snapshots of [replayPanel(false), replayPanel(true)]) {
    const cacheCounts = snapshots.map(({ settled }) => retainingPaths(settled, 'cached layout').length);
    const bufferCounts = snapshots.map(({ settled }) => retainingPaths(settled, 'render buffer').length);
    assert.deepEqual(cacheCounts, observedCounts('Bounded layout cache, entries'));
    assert.deepEqual(bufferCounts, observedCounts('Render buffers still reachable from roots'));
    assert.deepEqual(snapshots.map(({ buffersSeen }) => buffersSeen), [0, 20, 40, 60]);
  }
});


test('performance procedure leaves ownership open when the retaining paths are unavailable', () => {
  const snapshots = replayPanel(false);
  const counts = panelCounts(snapshots);
  assert.ok(counts.at(-1) > counts[1]);
  assert.deepEqual(panelOwners(undefined), { status: 'unverified' });
});
