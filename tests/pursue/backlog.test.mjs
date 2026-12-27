import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../../scripts/pursue-checkin.mjs';
import { validBacklogThresholds } from '../../scripts/pursue/check-in/backlog-runs.mjs';
import { makeTmp, replay, rmTmp } from './helpers.mjs';

const NOW = Date.UTC(2026, 11, 20, 12);
const MINUTE = 60_000;
const SESSION = 'root-backlog';
const REPO = 'example/app';
const SHA = 'a'.repeat(40);
const RAW = 'private fixture text';
const POLICY = {
  'ci.affectedOnly': true, 'ci.experimentalOs': 2, 'ci.macosOnlyOnPromotion': true,
  'local.environment': 'fixture-environment', 'local.requireLocks': ['gpu', 'vram'],
};

function run(databaseId = 1, extra = {}) {
  return { databaseId, workflowDatabaseId: 7, number: databaseId, headSha: SHA, createdAt: NOW - 31 * MINUTE, status: 'queued', ...extra };
}

function family(name, plannedOs = ['linux', 'windows', 'macos'], requiredOs = ['linux']) {
  return { family: name, plannedOs, requiredOs };
}

function fact(extra = {}) {
  return {
    id: 1, workflow: 7, number: 1, sha: SHA, changeClass: 'feature', securityBoundary: false, promotion: false,
    affectedOnly: false, affectedOnlySafe: true, jobFamilies: [family('unit')],
    ...extra,
  };
}

const replacement = { id: 2, workflow: 7, number: 2, sha: 'b'.repeat(40), coversRequiredChecks: true };
const local = (kind, authorized = true, checks = ['unit-tests']) => ({
  kind, authorized, checks, environment: 'fixture-environment',
});
const owner = (id, policy, extra = {}) => ({ id, kind: 'owner', policy, quote: RAW, ...extra });

function setup(t) {
  const data = makeTmp();
  t.after(() => rmTmp(data));
  const github = path.join(data, 'github.json');
  const factsPath = path.join(data, 'facts.json');
  const ledger = path.join(data, 'pursue', 'ledger.jsonl');
  const workflow = path.join(data, 'workflow');
  const overrides = path.join(workflow, 'local-paths', 'overrides.md');
  const key = createHash('sha256').update(SESSION).digest('hex');
  const snapshot = path.join(data, 'pursue', 'check-ins', key, 'state.json');
  const hardware = path.join(data, 'hardware');
  let launchCount = 0;
  const invoke = (command, flags = [], now = NOW) => main(
    [command, '--session', SESSION, '--data-dir', data, ...flags],
    { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: workflow },
    { clock: () => now, launch: () => { launchCount++; assert.fail('offline check-in launched a command'); } },
  );
  function write(file, contents) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
  const setLedger = (entries) => write(ledger, entries.map((row) => JSON.stringify(row)).join('\n') + '\n');
  setLedger([owner('POLICY', POLICY)]);
  return {
    sources: [github, factsPath, ledger, overrides], snapshot, setLedger,
    setOverride: (flag) => write(overrides, 'builds_use_hardware_lock: ' + flag + '\n'),
    launches: () => launchCount,
    async collect(queued, { facts, exportAt = NOW, complete, flags = [], offline = true } = {}) {
      if (offline) write(github, JSON.stringify({
        repo: REPO, observed_at: exportAt, queued, queued_complete: complete, in_progress: [], pulls: [],
      }));
      if (facts) write(factsPath, JSON.stringify({ schema: 'doctrine-pursue-backlog/1', repo: REPO, session: SESSION, observedAt: NOW, ...facts }));
      const result = await invoke('collect', [
        '--hardware-root', hardware, ...(offline ? ['--github-json', github] : []),
        ...(facts ? ['--backlog-json', factsPath] : []), ...flags,
      ]);
      assert.equal(result.code, 0, result.out);
      const report = await invoke('report');
      assert.equal(report.code, 0, report.out);
      return report.out;
    },
    report: (now = NOW, flags = []) => invoke('report', flags, now),
    invoke,
  };
}

export const CASES = [
  replay('backlog-queued-cap', async (t) => {
    const fixture = setup(t);
    const out = await fixture.collect([run()], { flags: ['--backlog-queued', '50'] });
    assert.match(out, /over 50 runs/);
    const rejected = await fixture.invoke('collect', ['--backlog-queued', '51']);
    assert.equal(rejected.code, 2);
    assert.match(rejected.out, /^error: invalid backlog threshold/);
    assert.equal(validBacklogThresholds({ queued: 50, minutes: 30 }), true);
    assert.equal(validBacklogThresholds({ queued: 51, minutes: 30 }), false);
  }),

  replay('backlog-job-families', async (t) => {
    const fixture = setup(t);
    const collect = (jobFamilies) => fixture.collect([run()], { facts: { runs: [fact({ jobFamilies })] } });
    const spread = family('unit', ['linux', 'windows', 'macos'], ['linux']);
    assert.match(await collect([spread]), /defer optional macOS checks/);
    // The run as a whole keeps macOS-free coverage, but the packaging family would lose its required OS.
    const loses = await collect([spread, family('package', ['linux', 'windows', 'macos'], ['macos'])]);
    assert.doesNotMatch(loses, /defer optional macOS/);
    // Another family's OS legs do not stand in for a family left below the experimental minimum.
    const thin = await collect([spread, family('bundle', ['linux', 'macos'], ['linux'])]);
    assert.doesNotMatch(thin, /defer optional macOS/);
    for (const invalid of [
      undefined, [], [family('bad family')], [family('unit'), family('unit')], [family('unit', ['beos'])],
      [family('unit', ['linux'], null)],
    ]) {
      const out = await collect(invalid);
      assert.match(out, /Proposals unavailable \(invalid data\)/);
      assert.doesNotMatch(out, /Proposal for owner review/);
    }
  }),

  replay('backlog-check-ids', async (t) => {
    const fixture = setup(t);
    const collect = (checks) => fixture.collect([run()], {
      facts: { hostedOnly: false, runs: [fact({ local: local('script test', true, checks) })] },
    });
    const out = await collect(['unit-tests', 'lint.docs', 'hooks_2']);
    assert.match(out, /consider a local script test check \| checks unit-tests, lint\.docs, hooks_2 \|/);
    for (const invalid of [null, [], ['has space'], ['ok', 'ok'], ['line\nbreak'], [7], 'unit-tests']) {
      const rejected = await collect(invalid);
      assert.match(rejected, /Proposals unavailable \(invalid data\)/);
      assert.doesNotMatch(rejected, /consider a local|has space/);
    }
  }),

  replay('backlog-seeded-ledger', async (t) => {
    const fixture = setup(t);
    const facts = (kind) => ({ hostedOnly: false, runs: [fact({ local: local(kind) })] });
    const rows = (active) => [
      owner('D-OWN-005', { 'local.requireLocks': ['gpu', 'vram'], 'local.environment': 'fixture-environment' }, { active }),
      { id: 'D-OWN-013', kind: 'owner', override: 'builds_use_hardware_lock', quote: RAW, active },
    ];
    fixture.setOverride(false);
    fixture.setLedger(rows(false));
    assert.match(await fixture.collect([run()], { facts: facts('script build') }), /Local plan unknown/);
    fixture.setLedger(rows(true));
    for (const kind of ['script build', 'script test']) {
      const out = await fixture.collect([run()], { facts: facts(kind) });
      assert.match(out, /Doctrine build\/test lease waived by active override/);
      assert.doesNotMatch(out, /required locks/);
    }
    assert.match(await fixture.collect([run()], { facts: facts('GPU model') }), /required locks gpu, vram/);
    assert.equal(fixture.launches(), 0);
  }),

  replay('backlog-report', async (t) => {
    const planted = setup(t);
    planted.setOverride(false);
    const queue = Array.from({ length: 11 }, (_, index) => run(index + 1));
    const report = await planted.collect(queue, { facts: { hostedOnly: false, runs: [fact({ local: local('script test') })] } });
    assert.match(report, /threshold exceeded at observation/);
    assert.match(report, /consider a local script test check \| checks unit-tests/);
    assert.equal(planted.launches(), 0);
    const fixture = setup(t);
    const equality = Array.from({ length: 10 }, (_, index) => run(index + 1, { createdAt: NOW - 30 * MINUTE }));
    const equal = await fixture.collect(equality);
    assert.match(equal, /below or at thresholds at observation/);
    assert.match(equal, /queued 10 \| oldest creation age 1800s/);
    const count = await fixture.collect([...equality, run(11, { workflowDatabaseId: 12, createdAt: NOW })]);
    assert.match(count, /threshold exceeded at observation/);
    assert.match(count, /Workflow 7 \| queued 10/);
    assert.match(count, /Workflow 12 \| queued 1/);
    const old = await fixture.collect([run(1, { createdAt: NOW - 30 * MINUTE - 1 })]);
    assert.match(old, /threshold exceeded at observation/);
    assert.match(old, /queued 1 \| oldest creation age 1800\.001s/);
    const flags = ['--backlog-queued', '11', '--backlog-minutes', '32'];
    const custom = await fixture.collect([run()], { flags });
    assert.match(custom, /over 11 runs or over 32m since creation.*below or at thresholds/);
    assert.equal((await fixture.invoke('report', flags)).code, 2);
    assert.equal((await fixture.invoke('collect', ['--backlog-minutes', '0'])).code, 2);
  }),

  replay('backlog-locks', async (t) => {
    const fixture = setup(t);
    const facts = (kind) => ({ hostedOnly: false, runs: [fact({ local: local(kind) })] });
    const gpu = await fixture.collect([run()], { facts: facts('GPU model') });
    assert.match(gpu, /Proposal for owner review: consider a local GPU model check \| checks unit-tests \| required locks gpu, vram/);
    fixture.setOverride(false);
    for (const kind of ['script build', 'script test']) {
      const out = await fixture.collect([run()], { facts: facts(kind) });
      assert.match(out, new RegExp('local ' + kind + ' check \\| checks unit-tests \\| Doctrine build/test lease waived by active override'));
      assert.match(out, /host lock enforcement and hosted CI requirements still apply/);
    }
    assert.match(await fixture.collect([run()], { facts: facts('GPU model') }), /GPU model check \| checks unit-tests \| required locks gpu, vram/);
    fixture.setLedger([owner('POLICY', { ...POLICY, 'local.requireLocks': ['gpu'] })]);
    assert.match(await fixture.collect([run()], { facts: facts('GPU model') }), /Local plan unknown/);
    fixture.setOverride(true);
    assert.match(await fixture.collect([run()], { facts: facts('script test') }), /script test check \| checks unit-tests \| required locks gpu/);
    fixture.setLedger([owner('HISTORY', POLICY, { active: false })]);
    assert.doesNotMatch(await fixture.collect([run()], { facts: facts('GPU model') }), /Proposal for owner review/);
  }),

  replay('backlog-guards', async (t) => {
    const fixture = setup(t);
    const facts = (extra = {}, envelope = {}) => ({
      hostedOnly: false, runs: [fact({ replacement, local: local('GPU model'), ...extra })], ...envelope,
    });
    const out = await fixture.collect([run()], { facts: facts({ queueReason: 'concurrency' }) });
    assert.match(out, /queue reason concurrency/);
    assert.match(out, /Proposal for owner review: verify supersession by run 2/);
    assert.match(out, /Proposal for owner review: consider affected-only PR checks/);
    assert.match(out, /Proposal for owner review: defer optional macOS checks/);
    assert.doesNotMatch(out, /private fixture text|fixture-environment/);
    const conflict = await fixture.collect([run(), run(2)], { facts: facts() });
    assert.doesNotMatch(conflict, /verify supersession/);

    fixture.setLedger([
      owner('POLICY', POLICY),
      owner('SECURITY', { 'ci.securityOs': ['macos'] }, { scope: 'security-boundary' }),
    ]);
    for (const scope of [{ securityBoundary: true }, { promotion: true }]) {
      const protectedRun = await fixture.collect([run()], { facts: facts(scope) });
      assert.match(protectedRun, /Retain all protected OS coverage/);
      assert.doesNotMatch(protectedRun, /defer optional|supersession|consider affected-only/);
    }
    const boundary = await fixture.collect([run()], { facts: facts({ securityBoundary: true }) });
    assert.match(boundary, /Retain all protected OS coverage including linux, windows, macos/);

    const affected = await fixture.collect([run()], { facts: facts({
      affectedOnly: true, jobFamilies: [family('unit', undefined, ['linux', 'macos'])],
    }) });
    assert.match(affected, /Affected-only coverage reported/);
    assert.doesNotMatch(affected, /consider affected-only|defer optional/);
    const wrongHead = await fixture.collect([run()], { facts: facts({ sha: 'c'.repeat(40) }) });
    assert.match(wrongHead, /without matched facts/);
    assert.doesNotMatch(wrongHead, /Proposal for owner review/);

    const hosted = await fixture.collect([run()], { facts: facts({}, { hostedOnly: true }) });
    assert.match(hosted, /Local plan unavailable under hosted-only session policy/);
    assert.doesNotMatch(hosted, /consider a local/);
    const unspecified = await fixture.collect([run()], { facts: facts({}, { hostedOnly: undefined }) });
    assert.match(unspecified, /Local plan unavailable under hosted-only session policy/);
    assert.doesNotMatch(unspecified, /consider a local/);
    const unauthorized = await fixture.collect([run()], { facts: facts({ local: local('GPU model', false) }) });
    assert.match(unauthorized, /Local plan has no explicit authorization/);
    assert.doesNotMatch(unauthorized, /consider a local/);
  }),

  replay('backlog-unknowns', async (t) => {
    const fixture = setup(t);
    const missing = await fixture.collect(undefined, { offline: false });
    assert.match(missing, /unknown \(no input\) \| queued count unknown \| oldest age unknown/);
    const legacy = await fixture.collect([{ databaseId: 1, status: 'queued' }]);
    assert.match(legacy, /threshold status unknown/);
    assert.match(legacy, /queued 1 \| oldest creation age unknown/);
    assert.match(legacy, /Workflow identity unknown for 1 observed runs/);
    const saved = JSON.parse(fs.readFileSync(fixture.snapshot, 'utf8'));
    delete saved.sources.queued.value.queue;
    delete saved.backlogThresholds;
    fs.writeFileSync(fixture.snapshot, JSON.stringify(saved));
    assert.match((await fixture.report()).out, /Queue run metadata unavailable in this snapshot/);
    const incomplete = await fixture.collect([run()], { complete: false });
    assert.match(incomplete, /queued at least 1 \| oldest creation age at least 1860s/);
    assert.match(incomplete, /Offline queue export was marked incomplete/);
    const staleAge = await fixture.collect([run(1, { createdAt: NOW + 1 }), run(2)]);
    assert.match(staleAge, /threshold exceeded at observation/);
    assert.match(staleAge, /queued 2 \| oldest creation age at least 1860s/);
    const partial = await fixture.collect([run(), run(1), run(2, { status: 'completed' })], { facts: { runs: [fact()] } });
    assert.match(partial, /queued at least 1 \| oldest creation age at least 1860s/);
    assert.match(partial, /invalid or duplicate rows/);
    assert.match(partial, /Proposals unavailable \(incomplete queue evidence\)/);
    const limited = await fixture.collect(Array.from({ length: 51 }, (_, index) => run(index + 1)));
    assert.match(limited, /queued at least 51/);
    assert.match(limited, /reached its query limit/);
    const oversized = await fixture.collect(Array.from({ length: 52 }, (_, index) => run(index + 1)));
    assert.match(oversized, /unknown \(over limit\) \| queued count unknown/);
    assert.doesNotMatch(oversized, /Proposal for owner review/);
  }),

  replay('backlog-stale-snapshot', async (t) => {
    const fixture = setup(t);
    const facts = { runs: [fact({ replacement })] };
    await fixture.collect([run()], { facts });
    const stale = await fixture.report(NOW + 121_000);
    assert.match(stale.out, /stale evidence \| threshold exceeded at observation/);
    assert.match(stale.out, /queued 1 \| oldest creation age 1860s/);
    assert.match(stale.out, /Proposals unavailable \(stale or future-dated evidence\)/);
    assert.doesNotMatch(stale.out, /Proposal for owner review/);
    assert.doesNotMatch((await fixture.report(NOW + 121_000, ['--max-age-sec', '3600'])).out, /Proposal for owner review/);
    const staleSource = await fixture.collect([run()], { facts, exportAt: NOW - 121_000 });
    assert.match(staleSource, /stale evidence/);
    assert.doesNotMatch(staleSource, /Proposal for owner review/);
    const staleFacts = await fixture.collect([run()], { facts: { ...facts, observedAt: NOW - 121_000 } });
    assert.match(staleFacts, /Proposals unavailable \(stale input\)/);
  }),

  replay('backlog-no-action', async (t) => {
    const fixture = setup(t);
    fixture.setOverride(false);
    const facts = { hostedOnly: false, runs: [fact({ local: local('GPU model'), replacement, command: RAW })] };
    const initial = await fixture.collect([run(1, { title: RAW })], { facts });
    assert.match(initial, /Proposal for owner review/);
    const before = fs.readFileSync(fixture.snapshot, 'utf8');
    assert.doesNotMatch(before, /private fixture text|fixture-environment|"command"|"title"/);
    for (const file of fixture.sources) fs.unlinkSync(file);
    const lock = path.join(path.dirname(fixture.snapshot), 'collector.lock');
    fs.mkdirSync(lock);
    const report = await fixture.report();
    assert.equal(report.code, 0, report.out);
    assert.equal(report.out, initial);
    assert.equal(fs.readFileSync(fixture.snapshot, 'utf8'), before);
    assert.deepEqual(fs.readdirSync(lock), []);
    assert.equal(fixture.launches(), 0);
  }),
];
