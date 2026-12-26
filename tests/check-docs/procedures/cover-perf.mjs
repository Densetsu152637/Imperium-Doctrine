import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const readGuide = (guide) => readFileSync(new URL(`../../../skills/${guide}/performance.md`, import.meta.url), 'utf8');
const timingRecords = Array.from(
  readGuide('operations').matchAll(/^```json\r?\n([\s\S]*?)^```$/gm),
  ([, record]) => JSON.parse(record),
);
assert.equal(timingRecords.length, 2, 'the guide contains independently persisted timing records');

function buildGroup(run, mode) {
  const group = run.groups?.[mode];
  return {
    revision: run.revision,
    date: run.date,
    conditions: {
      workload: run.workload,
      metric: run.metric,
      environment: run.environment,
      mode,
      protocol: { reset: group?.reset, warmups: group?.warmups, repeats: group?.repeats },
    },
    samples: group?.samples,
    failures: group?.failures,
  };
}

const requiredText = {
  workload: ['input', 'command', 'coverage'],
  metric: ['name', 'unit', 'boundary'],
  environment: ['runner', 'toolchain', 'load'],
  protocol: ['reset'],
};
const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

function invalidCondition(run) {
  if (!hasText(run.revision)) return 'revision';
  if (!hasText(run.date) || !Number.isFinite(Date.parse(run.date))) return 'date';

  const { conditions } = run;
  const incomplete = Object.entries(requiredText).find(
    ([key, fields]) => fields.some((field) => !hasText(conditions[key]?.[field])),
  );
  if (incomplete) return incomplete[0];
  if (!['lower', 'higher'].includes(conditions.metric.direction)) return 'metric';
  if (!['cold', 'warm'].includes(conditions.mode)) return 'mode';
  const { warmups, repeats } = conditions.protocol;
  if (!Number.isInteger(warmups) || warmups < 0 || !Number.isInteger(repeats) || repeats < 5) return 'protocol';
  return undefined;
}

function summarize(samples) {
  const sorted = samples.toSorted((left, right) => left - right);
  const min = sorted[0];
  const max = sorted.at(-1);
  const count = sorted.length;
  const median = (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
  return { min, max, count, median };
}

function invalidSamples({ samples, failures, conditions }) {
  if (!Array.isArray(failures) || failures.some((failure) => !hasText(failure?.reason))) return 'failures';
  if (!Array.isArray(samples) || samples.length !== conditions.protocol.repeats || !samples.every(Number.isFinite)) {
    return 'samples';
  }
  return undefined;
}

function compare(baseline, candidate) {
  const fields = Object.keys(baseline.conditions);
  const issue = invalidCondition(baseline) ?? invalidCondition(candidate) ??
    fields.find((field) => !isDeepStrictEqual(baseline.conditions[field], candidate.conditions[field])) ??
    invalidSamples(baseline) ?? invalidSamples(candidate);
  if (issue) return { verdict: 'incomparable', field: issue };

  const before = summarize(baseline.samples);
  const after = summarize(candidate.samples);
  const noise = Math.max(before.max - before.min, after.max - after.min);
  const lowerIsBetter = baseline.conditions.metric.direction === 'lower';
  const delta = lowerIsBetter ? before.median - after.median : after.median - before.median;
  return { verdict: delta > noise ? 'improvement beyond noise' : 'no demonstrated improvement', before, after, delta, noise };
}

function assessTimingBudget(comparison, { projectMaximum, reference }) {
  if (!comparison.after) return { status: 'unverified' };
  const measured = comparison.after.median;
  if (projectMaximum !== undefined) {
    return { status: measured <= projectMaximum ? 'met' : 'missed', measured, maximum: projectMaximum };
  }
  return { status: 'advisory', measured, reference, difference: measured - reference };
}

test('performance procedure compares independently recorded same-state builds a week apart', () => {
  const [baseline, candidate] = timingRecords;
  assert.notEqual(baseline.revision, candidate.revision);
  assert.equal((Date.parse(candidate.date) - Date.parse(baseline.date)) / (24 * 60 * 60 * 1000), 7);
  assert.deepEqual(compare(buildGroup(baseline, 'cold'), buildGroup(candidate, 'cold')), {
    verdict: 'improvement beyond noise',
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
  const [baseline, candidate] = timingRecords;
  const cold = buildGroup(baseline, 'cold');
  const warm = buildGroup(candidate, 'warm');
  assert.ok(summarize(warm.samples).median < summarize(cold.samples).median);
  assert.deepEqual(compare(cold, warm), { verdict: 'incomparable', field: 'mode' });
});

test('performance procedure rejects changed, missing, and incomplete environment provenance', () => {
  const [baseline, candidate] = timingRecords;
  const changed = { ...candidate, environment: { ...candidate.environment, runner: 'Linux x64, 4 dedicated vCPUs, 4 GiB RAM' } };
  const { environment: missingEnvironment, ...withoutEnvironment } = candidate;
  const bothIncomplete = { ...baseline, environment: { runner: missingEnvironment.runner } };
  const baselineWithoutEnvironment = { ...baseline, environment: undefined };
  const mismatchedEnvironment = { verdict: 'incomparable', field: 'environment' };

  assert.deepEqual(compare(buildGroup(baseline, 'cold'), buildGroup(changed, 'cold')), mismatchedEnvironment);
  assert.deepEqual(compare(buildGroup(baseline, 'cold'), buildGroup(withoutEnvironment, 'cold')), mismatchedEnvironment);
  assert.deepEqual(compare(buildGroup(withoutEnvironment, 'cold'), buildGroup(changed, 'cold')), mismatchedEnvironment);
  assert.deepEqual(compare(buildGroup(baselineWithoutEnvironment, 'cold'), buildGroup(withoutEnvironment, 'cold')), mismatchedEnvironment);
  assert.deepEqual(compare(buildGroup(bothIncomplete, 'cold'), buildGroup(bothIncomplete, 'cold')), mismatchedEnvironment);
});

test('performance procedure names changed workload and refuses incomplete samples with a recorded failure', () => {
  const [baseline, candidate] = timingRecords;
  const changedInput = { ...candidate, workload: { ...candidate.workload, input: 'site-600-pages/v2' } };
  const reference = buildGroup(baseline, 'cold');
  assert.deepEqual(compare(reference, buildGroup(changedInput, 'cold')), { verdict: 'incomparable', field: 'workload' });

  const failure = { attempt: 5, reason: 'build exited before completing' };
  const cold = { ...candidate.groups.cold, samples: candidate.groups.cold.samples.slice(0, -1), failures: [failure] };
  const incomplete = buildGroup({ ...candidate, groups: { ...candidate.groups, cold } }, 'cold');
  assert.deepEqual(incomplete.failures, [failure]);
  assert.deepEqual(compare(reference, incomplete), { verdict: 'incomparable', field: 'samples' });
});

test('performance procedure distinguishes a missed project budget from an advisory reference', () => {
  const [baseline, candidate] = timingRecords.map((record) => buildGroup(record, 'cold'));
  const comparison = compare(baseline, candidate);
  assert.equal(comparison.verdict, 'improvement beyond noise');
  assert.deepEqual(assessTimingBudget(comparison, { projectMaximum: 750, reference: 780 }), {
    status: 'missed', measured: 776, maximum: 750,
  });
  assert.deepEqual(assessTimingBudget(comparison, { reference: 780 }), {
    status: 'advisory', measured: 776, reference: 780, difference: -4,
  });
  const incomplete = compare(baseline, { ...candidate, samples: [] });
  assert.deepEqual(assessTimingBudget(incomplete, { projectMaximum: 750 }), { status: 'unverified' });
});

const retentionExample = readGuide('operations').match(/^## Retained memory\r?\n([\s\S]*?)(?=^## )/m);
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
