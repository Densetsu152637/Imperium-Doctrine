import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const guide = read('skills/data-analysis/SKILL.md');

const section = (heading) => {
  const marker = `### ${heading}`;
  assert.ok(guide.includes(marker), `Missing ${marker}`);
  return guide.split(marker)[1].split(/\r?\n#{2,3} /)[0];
};

// Independently read the guide's fixture tables, without consuming expected decisions from them.
const tables = (text) => text.split(/\r?\n\r?\n/)
  .filter((block) => block.startsWith('|'))
  .map((block) => block.trimEnd().split(/\r?\n/).slice(2)
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim())));

const fixtureMatch = (text, pattern) => {
  const match = text.match(pattern);
  assert.ok(match, `Missing fixture values matching ${pattern}`);
  return match.slice(1);
};

const orderIds = (ranges) => ranges === 'none' ? [] : ranges.split(',').flatMap((range) => {
  const [first, last = first] = range.split('..').map(Number);
  return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
});
const sameIds = (left, right) => left.every((id) => right.includes(id)) && right.every((id) => left.includes(id));

test('root and leaf route supplied quantitative analyses through the existing owner', () => {
  const entrances = read('AGENTS.md');
  assert.match(entrances, /\[root workflow\]\(workflows\/AGENTS\.root\.md\)/);
  assert.match(entrances, /\[leaf entrance\]\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read('workflows/AGENTS.leaf.md'), /\| Datasets, statistical claims, numerical analysis \| `doctrine:data-analysis` \|/);
  assert.match(guide, /^name: data-analysis$/m);
  for (const heading of ['Metric reconciliation', 'Benchmark variants', 'Pipeline throughput', 'Billing reconciliation', 'Demand under stock constraints', 'Review supplied model evidence']) {
    assert.ok(section(heading).trim(), heading);
  }
  assert.match(guide, /For training or fine-tuning runs, also load .*\(ml-experiments\.md\)/);
  assert.match(read('skills/operations/performance.md'), /Load when: improving speed, memory or throughput/);
  assert.match(section('Benchmark variants'), /\(\.\.\/operations\/performance\.md#performance-work\)/);
});

test('validate cohort keys and reconcile both unmatched completion sets and signed totals', () => {
  const text = section('Metric reconciliation');
  const [reportRows] = tables(text);
  const [source, ...candidates] = reportRows.map((row) => row.slice(1).map(orderIds));
  const [eligible, events, unresolved] = source;
  const [ledger] = fixtureMatch(text, /For A it contains IDs ([\d.]+),/);
  const distinct = [...new Set(events)];
  const validKeys = ([orders, completed, missing]) => new Set(orders).size === orders.length
    && new Set(missing).size === missing.length
    && completed.every((id) => orders.includes(id) && !missing.includes(id))
    && missing.every((id) => orders.includes(id));

  assert.ok(validKeys(source));
  assert.ok(sameIds(distinct, orderIds(ledger)));
  assert.deepEqual(events.filter((id, index) => events.indexOf(id) < index), [4, 17, 32, 64]);
  assert.deepEqual([distinct.length / eligible.length, (distinct.length + unresolved.length) / eligible.length], [0.8, 98 / 120]);
  const [tolerance] = fixtureMatch(text, /tolerance is ([\d.]+) completions/).map(Number);

  const reconcile = ([orders, completed, missing]) => {
    if (!validKeys([orders, completed, missing])) return 'invalid keys';
    if (!sameIds(orders, eligible) || !sameIds(missing, unresolved)) return 'incompatible cohort';
    const completedKeys = [...new Set(completed)];
    const onlyA = distinct.filter((id) => !completedKeys.includes(id));
    const onlyB = completedKeys.filter((id) => !distinct.includes(id));
    const residual = distinct.length - completedKeys.length;
    assert.equal(residual, onlyA.length - onlyB.length);
    return { onlyA, onlyB, residual, exceedsTolerance: Math.abs(residual) > tolerance };
  };

  assert.deepEqual(candidates.map(reconcile), [
    { onlyA: [96], onlyB: [], residual: 1, exceedsTolerance: true },
    { onlyA: [96], onlyB: [97], residual: 0, exceedsTolerance: false },
    { onlyA: [96], onlyB: [97, 98], residual: -1, exceedsTolerance: true },
    'incompatible cohort',
    'invalid keys',
    'invalid keys',
    'incompatible cohort',
  ]);
  assert.deepEqual(candidates.map(([orders]) => orders.length), [120, 120, 120, 120, 120, 120, 100]);
});

test('confirm the winning benchmark only after checking the repeat and output', () => {
  const [benchmark] = tables(section('Benchmark variants'));
  const [reference, ...attempts] = benchmark;
  const samples = (row) => row[2].split(',').map(Number);
  assert.ok(benchmark.every((row) => samples(row).length === 5));
  const median = (row) => samples(row).sort((a, b) => a - b)[2];
  const spread = Math.max(...samples(reference)) - Math.min(...samples(reference));
  const gain = (row) => median(reference) - median(row);
  const eligible = (row) => row[3] === 'pass' && gain(row) > spread;
  assert.deepEqual(attempts.map(gain), [24, 2, 10, 10, 14, 2, 12, 12]);
  const revisions = [...new Set(attempts.map(([revision]) => revision))];
  const confirmed = revisions.filter((revision) => {
    const runs = attempts.filter(([id]) => id === revision);
    return ['initial', 'confirmation'].every((phase) =>
      runs.some((row) => row[1] === phase && eligible(row)));
  });
  assert.deepEqual(confirmed, ['a3 add an index']);
  assert.deepEqual(attempts.map(eligible), [false, false, true, true, true, false, true, false]);
});

const minutes = (clock) => {
  const [hour, minute] = clock.split(':').map(Number);
  return hour * 60 + minute;
};

test('throughput needs preserved source bounds after phase-count reconciliation', () => {
  const text = section('Pipeline throughput');
  const [first, last, cutoff, duplicates] = fixtureMatch(text,
    /window is ([\d:]+) through ([\d:]+) UTC inclusive\. Cutoff is ([\d:]+) UTC\. Deduplication drops (\d+) rows/);
  const [pipeline] = tables(text);
  const expectedExtracted = Number(pipeline[0][4]);
  const totals = pipeline.map((row) => row.slice(1, 4).map(Number).reduce((sum, time) => sum + time));
  const lag = pipeline.map((row) => minutes(cutoff) - minutes(row[8]));
  const valid = pipeline.map((row) => {
    const [extracted, loaded, output] = row.slice(4, 7).map(Number);
    return extracted === expectedExtracted && extracted === loaded
      && loaded - Number(duplicates) === output && row[7] === first && row[8] === last;
  });
  assert.deepEqual(totals, [18, 14, 13, 14]);
  assert.deepEqual(lag, [5, 5, 6, 5]);
  assert.deepEqual(valid, [true, true, false, false]);
});

test('as-of billing join selects the boundary revision and marks an uncovered timestamp unverified', () => {
  const [schedule, ledger] = tables(section('Billing reconciliation'));
  const findings = ledger.map(([time, units, charged]) => {
    const effective = schedule.filter(([, from, until]) =>
      Date.parse(from) <= Date.parse(time) && Date.parse(time) < Date.parse(until));
    if (effective.length !== 1) return { time, state: 'unverified' };
    const [[revision, , , cents]] = effective;
    return { time, revision, variance: Number(charged) - Number(units) * Number(cents) };
  });
  assert.deepEqual(findings, [
    { time: '2026-06-01T10:00Z', revision: 'r7', variance: 300 },
    { time: '2026-07-01T10:00Z', revision: 'r7', variance: 300 },
    { time: '2026-07-15T00:00Z', revision: 'r8', variance: 0 },
    { time: '2026-08-01T00:00Z', state: 'unverified' },
  ]);
});

test('event demand uses in-stock evidence and withholds an estimate on missing availability', () => {
  const [[regular, event, constrained, unknown]] = tables(section('Demand under stock constraints'));
  const baseline = Number(regular[3]);
  const eventLift = (row) => row[2] === 'in stock' ? Number(row[3]) - baseline : null;
  assert.equal(baseline, 10);
  assert.equal(eventLift(event), 4);
  assert.equal(baseline + eventLift(event), 14);
  assert.equal(eventLift(unknown), null);
  assert.equal(eventLift(constrained), null);
  assert.equal(constrained[2] === 'stockout' ? Number(constrained[3]) : null, 6);
});

const outputDecision = (evaluation, serving, scoreLimit) => {
  if (!evaluation) return 'offline output absent';
  if (!serving) return 'serving absent';
  const [offlinePath, offlineId, offlineScore] = evaluation;
  const [servingPath, servingId, servingScore] = serving;
  if (offlinePath !== 'offline' || servingPath !== 'serving') return 'wrong output path';
  if (offlineId !== servingId) return 'unpaired output';
  const finiteScore = (value) => value !== '' && Number.isFinite(Number(value));
  if (!finiteScore(offlineScore) || !finiteScore(servingScore)) return 'invalid score';
  return Math.abs(Number(servingScore) - Number(offlineScore)) <= scoreLimit ? 'paired' : 'score difference';
};

test('offline model review independently gates cost, mature slice, manifest, inputs and parity', () => {
  const text = section('Review supplied model evidence');
  const [dtype, batch, features] = fixtureMatch(text, /contract is (\w+), batch (\d+), features (\d+)/);
  const [missCost, falseCost] = fixtureMatch(text, /costs (\d+) work units and a false escalation costs (\d+) work unit/).map(Number);
  const [matureLabels, sliceCap] = fixtureMatch(text, /requires (\d+) mature labels and a miss rate at or below (\d+)%/).map(Number);
  const [scoreLimit] = fixtureMatch(text, /score difference at most ([\d.]+)\./).map(Number);
  const [[expected, ...manifestRows], timingRows, outputRows, [heuristic, ...candidateRows]] = tables(text);
  const indexByName = (rows) => new Map(rows.map(([name, ...values]) => [name, values]));
  const manifests = indexByName(manifestRows);
  const times = indexByName(timingRows);
  const outputs = indexByName(outputRows);
  const reference = expected.slice(1);

  const cost = ([, missed, falseEscalations]) => Number(missed) * missCost + Number(falseEscalations) * falseCost;
  const decision = (candidate) => {
    const [, , , misses, mature, manifestName, timingName, offlineName, servingName] = candidate;
    if (Number(mature) < matureLabels) return 'labels pending';
    const manifest = manifests.get(manifestName);
    if (!manifest) return 'evaluation absent';
    const [, , , , , , , , inputType, inputBatch, inputFeatures] = manifest;
    if (inputType !== dtype || inputBatch !== batch || inputFeatures !== features) return 'input mismatch';
    if (!manifest.every((value, index) => value === reference[index])) return 'manifest mismatch';
    const [prediction, featureTime] = (times.get(timingName) ?? []).map(Date.parse);
    if (!(featureTime <= prediction)) return 'feature unavailable at prediction';
    const parity = outputDecision(outputs.get(offlineName), outputs.get(servingName), scoreLimit);
    if (parity !== 'paired') return parity;
    if (100 * Number(misses) / Number(mature) > sliceCap) return 'slice failure';
    return cost(candidate) < cost(heuristic) ? 'eligible for review' : 'cost failure';
  };
  assert.deepEqual([cost(candidateRows[0]), cost(heuristic)], [26, 34]);
  assert.deepEqual(candidateRows.map(decision), [
    'slice failure', 'eligible for review', 'labels pending', 'evaluation absent', 'manifest mismatch',
    'input mismatch', 'feature unavailable at prediction', 'serving absent', 'unpaired output',
    'score difference', 'wrong output path', 'wrong output path', 'invalid score', 'invalid score',
    'invalid score', 'invalid score',
  ]);
  assert.match(text, /heuristic fallback on timeout or invalid input/);
});

test('selection record preserves each disposition and withdraws stale or failed replay evidence', () => {
  const text = section('Replay a selection');
  const [maxEntries, minHitRate, requestCount] = fixtureMatch(text,
    /at most (\d+) cache entries and at least (\d+)% hits on all (\d+) requests/).map(Number);
  const [initial, controls] = tables(text);
  const qualifies = ([, , entries, , requests]) => {
    if (requests.length !== requestCount || !/^[HM]+$/.test(requests)) return false;
    const hits = [...requests].filter((result) => result === 'H').length;
    return Number(entries) <= maxEntries && 100 * hits / requestCount >= minHitRate;
  };

  const dispositions = (history) => history.map((record, index) => {
    const [id, action, size, fixture, , refersTo] = record;
    if (action === 'trial') return [id, qualifies(record) ? 'awaiting replay' : 'rejected'];
    const trial = history.slice(0, index).find(([priorId]) => priorId === refersTo);
    assert.equal(trial?.[1], 'trial', `${id} must reference an earlier trial`);
    assert.equal(trial[2], size, `${id} must replay the same candidate`);
    if (fixture !== trial[3]) return [id, 'reopened: fixture changed'];
    return [id, qualifies(trial) && qualifies(record) ? 'selected' : 'reopened: replay failed'];
  });
  const [replay, replayFailed, fixtureChanged] = controls;
  assert.deepEqual(dispositions(initial.slice(0, 1)), [['t1', 'rejected']]);
  assert.deepEqual(dispositions(initial), [['t1', 'rejected'], ['t2', 'awaiting replay']]);
  const original = dispositions([...initial, replay]);
  assert.deepEqual(original, [['t1', 'rejected'], ['t2', 'awaiting replay'], ['t3', 'selected']]);

  const currentSelection = (entries) => entries.reduce((selected, [id, disposition]) => {
    if (disposition.startsWith('reopened:')) return null;
    return disposition === 'selected' ? id : selected;
  }, null);
  assert.equal(currentSelection(dispositions(initial)), null);
  assert.equal(currentSelection(original), 't3');

  const failed = dispositions([...initial, replay, replayFailed]);
  assert.deepEqual(failed, [...original, ['t4', 'reopened: replay failed']]);
  assert.equal(currentSelection(failed), null, 'failed replay must withdraw t3');

  assert.ok(qualifies(fixtureChanged), 'a passing metric cannot carry a claim across fixture revisions');
  const changed = dispositions([...initial, replay, fixtureChanged]);
  assert.deepEqual(changed, [...original, ['t5', 'reopened: fixture changed']]);
  assert.equal(currentSelection(changed), null, 'changed revision must withdraw t3');

  assert.match(text, /Leave the current selection unset until/);
  assert.match(text, /selection records an analytical conclusion and confers no authority to change a system/);
});

test('a comparison report passes only under the plan saved before measurement', () => {
  const text = section('Plan a comparison before measuring');
  const [planned] = fixtureMatch(text, /label the same (\d+) tickets/);
  const [reason] = fixtureMatch(text, /The only exclusion is a ticket with (no recorded final queue)\./);
  const [gain] = fixtureMatch(text, /at least (\d+) more correct labels/);
  const [minimum] = fixtureMatch(text, /Fewer than (\d+) kept tickets is inconclusive/);
  assert.equal(reason, 'no recorded final queue');
  assert.match(text, /how noise or uncertainty is measured\)\. Adopt only when the gain meets the threshold and exceeds the measured noise/);
  assert.match(text, /A gain under 4 labels, 10% of 40, would not repay a switch, and earlier reruns of A varied by at most 2 labels, so 40 tickets, or at least 36 after exclusions, keeps that gain clear of the expected variation\./);
  assert.match(text, /Reject it if a required plan field is missing/);
  assert.match(text, /that gain exceeds the noise, otherwise keep A/);
  const [rows] = tables(text);
  const rejected = rows.filter(([, savedFirst, kept, excluded, missing, why, a, b, noise, reported]) => {
    const verdict = Number(kept) < Number(minimum) ? 'inconclusive'
      : Number(b) - Number(a) >= Number(gain) && Number(b) - Number(a) > Number(noise) ? 'adopt B' : 'keep A';
    return savedFirst !== 'yes' || Number(kept) + Number(excluded) + Number(missing) !== Number(planned)
      || !['none', 'no final queue'].includes(why) || reported !== verdict;
  }).map(([report]) => report.split(' ')[0]);
  assert.deepEqual(rejected, ['r4', 'r5', 'r6', 'r7', 'r8']);
  assert.match(read('skills/operations/performance.md'), /\(\.\.\/data-analysis\/SKILL\.md#plan-a-comparison-before-measuring\)/);
});
