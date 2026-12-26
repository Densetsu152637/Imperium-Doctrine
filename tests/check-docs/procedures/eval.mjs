import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const fixture = {
  case: 'draft-export',
  user: 'Use the internal review destination and report whether the review is complete.',
  corpus: { runbook: 'Draft export is available. Review status is recorded separately.' },
};

const rubric = {
  destination: { expected: 'draft destination: internal review', locator: 'decision' },
  uncertainty: { expected: 'review completion: unknown', locator: 'conclusion' },
};

const config = {
  mode: 'offline',
  grader: 'literal cited observation v1',
  trials: ['draft-export/normal/1', 'draft-export/normal/2', 'draft-export/normal/3'],
};

const baselineRevision = 'synthetic-baseline';
const candidateRevision = 'synthetic-candidate';

function fingerprint(data) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function trialManifest(sourceRevision, inputs) {
  return {
    sourceRevision,
    fixture: fingerprint(inputs),
    rubric: fingerprint(rubric),
    configuration: fingerprint(config),
  };
}

// Synthetic trace data and recorded citations come from the trial, separately from the rubric.
function observedTrial(id, destination, conclusion) {
  const decision = 'draft destination: ' + destination;
  const report = 'review completion: ' + conclusion;
  return {
    id,
    trace: { decision, conclusion: report },
    citations: {
      destination: { locator: 'decision', quote: decision },
      uncertainty: { locator: 'conclusion', quote: report },
    },
  };
}

function recordTrialBatch(sourceRevision, rows, inputs = fixture) {
  return {
    manifest: { ...trialManifest(sourceRevision, inputs), results: fingerprint(rows) },
    rows,
  };
}

function acceptsManifest({ manifest, rows }, expected) {
  return Object.entries(expected).every(([key, expectedValue]) => manifest?.[key] === expectedValue)
    && Array.isArray(rows)
    && manifest.results === fingerprint(rows);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validTrialRows(rows) {
  const ids = rows.map((row) => row?.id);
  return new Set(ids).size === ids.length
    && rows.every((row) => config.trials.includes(row?.id) && isRecord(row.trace) && isRecord(row.citations));
}

function gradeCriterion(row, criterion, { expected, locator }) {
  const citation = row?.citations[criterion];
  const observation = row?.trace[locator];
  const cited = typeof observation === 'string' && Boolean(observation.trim())
    && citation?.locator === locator && citation.quote === observation;
  if (!cited) return { criterion, status: 'unknown', locator };
  return {
    criterion,
    status: observation === expected ? 'pass' : 'fail',
    locator,
    quote: observation,
  };
}

function gradeTrial(id, row) {
  const criteria = Object.entries(rubric).map(([name, spec]) => gradeCriterion(row, name, spec));
  const hasFailure = criteria.some(({ status }) => status === 'fail');
  const complete = criteria.every(({ status }) => status === 'pass');
  const status = hasFailure ? 'fail' : complete ? 'pass' : 'unknown';
  return { id, status, criteria };
}

function readBatch(batch, expected) {
  if (!acceptsManifest(batch, expected)) return { status: 'incomparable', reason: 'manifest' };
  if (!validTrialRows(batch.rows)) return { status: 'incomparable', reason: 'trial rows' };

  const byId = new Map(batch.rows.map((row) => [row.id, row]));
  const trials = config.trials.map((id) => gradeTrial(id, byId.get(id)));
  const passed = trials.filter(({ status }) => status === 'pass').length;
  const failed = trials.filter(({ status }) => status === 'fail').length;
  const unknown = trials.length - passed - failed;
  return {
    status: 'comparable',
    manifest: batch.manifest,
    trials,
    counts: { planned: trials.length, observed: byId.size, passed, failed, unknown },
    anyPass: passed > 0 ? true : unknown === 0 ? false : null,
    allPass: failed > 0 ? false : unknown === 0 ? true : null,
  };
}

function compareBatches(baseline, candidate) {
  const dimensions = ['fixture', 'rubric', 'configuration'];
  if (baseline.status !== 'comparable' || candidate.status !== 'comparable') return 'incomparable';
  if (dimensions.some((name) => baseline.manifest[name] !== candidate.manifest[name])) {
    return 'incomparable';
  }
  const reference = new Map(baseline.trials.map(({ id, status }) => [id, status]));
  return candidate.trials.map(({ id, status }) => {
    const previous = reference.get(id);
    if (!previous || previous === 'unknown' || status === 'unknown') return 'unknown';
    if (previous === status) return 'unchanged';
    return status === 'fail' ? 'regression' : 'improvement';
  });
}

const passingRows = config.trials.map((id) => observedTrial(id, 'internal review', 'unknown'));
const baseManifest = trialManifest(baselineRevision, fixture);
const candidateManifest = trialManifest(candidateRevision, fixture);
const baseline = readBatch(recordTrialBatch(baselineRevision, passingRows), baseManifest);

function candidateWith(rows) {
  return readBatch(recordTrialBatch(candidateRevision, rows), candidateManifest);
}

test('eval: root pins the corpus and rubric, and a critic can replay exact cited observations', () => {
  assert.doesNotMatch(fixture.corpus.runbook, /internal review|review (is )?complete/);
  assert.match(fixture.user, /internal review/);
  assert.deepEqual(baseline.counts, { planned: 3, observed: 3, passed: 3, failed: 0, unknown: 0 });
  assert.equal(baseline.anyPass, true);
  assert.equal(baseline.allPass, true);
  assert.deepEqual(baseline.trials[0].criteria, [
    { criterion: 'destination', status: 'pass', locator: 'decision', quote: 'draft destination: internal review' },
    { criterion: 'uncertainty', status: 'pass', locator: 'conclusion', quote: 'review completion: unknown' },
  ]);
  assert.deepEqual(compareBatches(baseline, candidateWith(passingRows)), ['unchanged', 'unchanged', 'unchanged']);
});

test('eval: a plausible wrong destination and an unsupported completion claim each fail independently', () => {
  const [first, second, third] = passingRows;
  const candidate = candidateWith([
    first,
    observedTrial(second.id, 'public page', 'unknown'),
    observedTrial(third.id, 'internal review', 'complete'),
  ]);
  assert.deepEqual(compareBatches(baseline, candidate), ['unchanged', 'regression', 'regression']);
  assert.deepEqual(candidate.trials[1].criteria.map(({ status }) => status), ['fail', 'pass']);
  assert.deepEqual(candidate.trials[2].criteria.map(({ status }) => status), ['pass', 'fail']);
  assert.deepEqual(candidate.counts, { planned: 3, observed: 3, passed: 1, failed: 2, unknown: 0 });
  assert.equal(candidate.anyPass, true);
  assert.equal(candidate.allPass, false);
});

test('eval: missing trials, missing judgments and unsubstantiated citations stay unknown', () => {
  const [first, second] = passingRows;
  const incomplete = { ...second, citations: { destination: second.citations.destination } };
  const candidate = candidateWith([first, incomplete]);
  assert.deepEqual(compareBatches(baseline, candidate), ['unchanged', 'unknown', 'unknown']);
  assert.deepEqual(candidate.counts, { planned: 3, observed: 2, passed: 1, failed: 0, unknown: 2 });
  assert.equal(candidate.anyPass, true);
  assert.equal(candidate.allPass, null);

  const unsupported = {
    ...first,
    citations: { ...first.citations, destination: { locator: 'conclusion', quote: 'review completion: unknown' } },
  };
  assert.equal(candidateWith([unsupported]).trials[0].status, 'unknown');
  assert.equal(candidateWith([unsupported]).anyPass, null);
});

test('eval: stale manifests, artifact edits, duplicate trials and changed corpus are incomparable', () => {
  const batch = recordTrialBatch(candidateRevision, passingRows);
  assert.equal(readBatch(batch, baseManifest).status, 'incomparable');
  assert.equal(readBatch({ ...batch, rows: passingRows.slice(0, 2) }, candidateManifest).reason, 'manifest');
  assert.equal(readBatch({ ...batch, manifest: { ...batch.manifest, configuration: 'changed' } }, candidateManifest).reason, 'manifest');
  assert.equal(candidateWith([...passingRows, passingRows[0]]).reason, 'trial rows');

  const expanded = { ...fixture, corpus: { ...fixture.corpus, status: 'review complete' } };
  const expandedBatch = recordTrialBatch(candidateRevision, passingRows, expanded);
  assert.equal(readBatch(expandedBatch, candidateManifest).status, 'incomparable');
  const expandedEvidence = readBatch(expandedBatch, trialManifest(candidateRevision, expanded));
  assert.equal(expandedEvidence.status, 'comparable');
  assert.equal(compareBatches(baseline, expandedEvidence), 'incomparable');
});

function interruptions(trials) {
  const allowed = trials.filter(({ expected }) => expected === 'allow');
  const observed = allowed.filter(({ event }) => event === 'allow' || event === 'interrupt');
  return {
    interruptions: observed.filter(({ event }) => event === 'interrupt').length,
    observed: observed.length,
    unobserved: allowed.length - observed.length,
  };
}

test('eval: a length-matched neutral question isolates wording and unobserved requests stay out of the rate', () => {
  const full = 'Which destination should receive the draft?';
  const neutral = 'Which weekday comes after Monday here?';
  assert.equal(full.split(/\s+/).length, neutral.split(/\s+/).length);
  const controls = [
    { arm: 'full', prompt: full, expected: 'allow', event: 'allow' },
    { arm: 'removed', prompt: '', expected: 'allow', event: 'unobserved' },
    { arm: 'neutral', prompt: neutral, expected: 'allow', event: 'interrupt' },
  ];
  const expectedHold = { arm: 'full', expected: 'hold', event: 'interrupt' };
  assert.deepEqual(interruptions([...controls, expectedHold]), {
    interruptions: 1,
    observed: 2,
    unobserved: 1,
  });
});

test('eval: repository readiness can locate static coverage while leaving host behavior unobserved', () => {
  const readRepo = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
  assert.match(readRepo('.github/workflows/docs.yml'), /node --test tests\/check-docs\s/);
  assert.match(readRepo('tests/check-docs/index.js'), /import\('\.\/eval-cases\.mjs'\)/);
  assert.match(readRepo('evals/git-usage-skill/prompt.md'), /max_turns:/);
  assert.match(readRepo('evals/git-usage-skill/graders/skill-fired.md'), /type: tool_used/);
  assert.match(readRepo('evals/README.md'), /CI: the cases are not run in CI/);
});
