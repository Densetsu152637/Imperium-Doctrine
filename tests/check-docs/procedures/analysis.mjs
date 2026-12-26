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

const rows = (heading) => section(heading).split(/\r?\n/)
  .filter((line) => line.startsWith('|')).slice(2)
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

test('root and leaf route supplied quantitative analyses through the data analysis owner', () => {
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

test('align report denominators before bridging totals and retain the residual and missingness', () => {
  const [reportA, reportB, exportOnly] = rows('Metric reconciliation');
  const [aEligible, aGross, aAdjustment, aMissing] = reportA.slice(1).map(Number);
  const [bEligible, bGross, bAdjustment, bMissing] = reportB.slice(1).map(Number);
  assert.deepEqual([aEligible, aMissing], [bEligible, bMissing]);
  assert.notEqual(Number(exportOnly[1]), aEligible);
  assert.deepEqual([(aGross - aAdjustment) / aEligible, (aGross - aAdjustment + aMissing) / aEligible], [0.8, 98 / 120]);
  assert.equal((aGross - aAdjustment) - (bGross - bAdjustment), 1);
  assert.match(section('Metric reconciliation'), /1 completion exceeds the 0\.5-completion tolerance/);
  assert.match(section('Metric reconciliation'), /export-only rate stays unverified/);
});

test('the benchmark ledger rejects regressions and noise before confirming a variant', () => {
  const [baseline, ...variants] = rows('Benchmark variants');
  const measurements = (row) => row[1].split(', ').map(Number);
  const samples = measurements(baseline);
  assert.equal(samples.length, 5);
  const noise = Math.max(...samples) - Math.min(...samples);
  const median = (values) => [...values].sort((a, b) => a - b)[2];
  const deltas = variants.map((row) => median(samples) - median(measurements(row)));
  assert.deepEqual(deltas, [24, 2, 10]);
  assert.deepEqual(variants.map((row) => row[2]), ['fail', 'pass', 'pass']);
  assert.deepEqual(variants.map((row) => row[3]), ['reject: changed output', 'reject: within noise', 'confirm']);
  assert.ok(deltas[1] <= noise && deltas[2] > noise);
});

test('pipeline evidence catches a dropped row despite an apparently faster load', () => {
  const [before, after, dropped] = rows('Pipeline throughput');
  const [baseline, candidate, invalid] = [before, after, dropped].map((row) => row.slice(1, 7).map(Number));
  assert.deepEqual(baseline, [6, 8, 4, 1000, 1000, 998]);
  assert.deepEqual(candidate, [6, 4, 4, 1000, 1000, 998]);
  assert.equal(candidate[4] - candidate[5], 2);
  assert.equal(invalid[3] - invalid[4], 1);
  assert.equal(candidate.slice(0, 3).reduce((a, b) => a + b), 14);
  assert.deepEqual([after[7], dropped[7]], ['10:00', '09:59']);
  assert.match(section('Pipeline throughput'), /Reject the dropped-row result/);
});

test('timestamped billing evidence separates recurring discrepancies from an unexplained charge', () => {
  const cases = rows('Billing reconciliation');
  const priced = cases.filter((row) => row[1] === 'r7');
  const [june, july, unpriced] = cases;
  assert.deepEqual(priced.map((row) => Number(row[3]) - 200 * Number(row[2])), [300, 300]);
  assert.deepEqual([june[0], july[0]], ['2026-06-01T10:00Z', '2026-07-01T10:00Z']);
  assert.equal(unpriced[1], 'missing');
  assert.match(section('Billing reconciliation'), /the third charge remains unverified/);
});

test('stockout sales give a lower bound rather than an observed demand point', () => {
  const [regular, event, constrained] = rows('Demand under stock constraints');
  const lift = Number(event[3]) - Number(regular[3]);
  assert.equal(lift, 4);
  assert.equal(Number(constrained[3]), 6);
  assert.equal(constrained[2], 'stockout');
  assert.match(section('Demand under stock constraints'), /14 units for a comparable event day/);
  assert.match(section('Demand under stock constraints'), /6 units is a lower bound/);
});

test('offline evidence can favor a candidate on cost while withholding parity and promotion', () => {
  const [candidate, heuristic] = rows('Review supplied model evidence');
  const [candidateMiss, heuristicMiss] = [candidate, heuristic].map((row) => Number(row[1]));
  const [candidateFalse, heuristicFalse] = [candidate, heuristic].map((row) => Number(row[2]));
  assert.deepEqual([candidateMiss * 5 + candidateFalse, heuristicMiss * 5 + heuristicFalse], [26, 34]);
  assert.deepEqual([candidate[3], heuristic[3]], ['3/10', '2/10']);
  assert.match(section('Review supplied model evidence'), /30% exceeds the 20% slice limit/);
  assert.match(section('Review supplied model evidence'), /CPU logs alone leave GPU repeatability and serving parity unverified/);
  assert.match(section('Review supplied model evidence'), /timeout or invalid input.*heuristic/);
  assert.match(section('Review supplied model evidence'), /09:59 UTC can pass the timing check, while using a label recorded at 10:01 UTC as an input feature invalidates/);
});
