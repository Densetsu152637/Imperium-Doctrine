const OVERRIDE = { 2: 'implementers_per_repo', 13: 'builds_use_hardware_lock', 14: 'root_edits_code' };
const POLICY = {
  1: { 'merge.gate': 'fixture-gate' },
  3: { 'pool.keepAtCap': true, 'pool.ciWaitHoldsSlot': true },
  4: { 'usage.claudeImplementerMaxPct': 17 },
  5: { 'local.requireLocks': ['fixture-lock'], 'local.environment': 'fixture-environment' },
  6: { 'ci.securityOs': ['fixture-security'] },
  7: { 'ci.experimentalOs': 9, 'ci.macosOnlyOnPromotion': false },
  8: { 'release.allow': 'fixture-release' },
  10: { 'pool.prsBeforeFeatures': false },
  12: { 'guards.failClosed': false },
  15: { 'pool.featuresAfter': 'FIXTURE-GATE' },
};

export const PRIVATE = 'SYNTHETIC-FIXTURE-NOT-FOR-DIAGNOSTICS';

/** Generate synthetic input shared by source and installed-host replays. */
export function fixtureBatch() {
  const entries = Array.from({ length: 16 }, (_, i) => {
    const n = i + 1;
    return {
      id: 'D-OWN-' + String(n).padStart(3, '0'),
      date: '2001-02-03', kind: 'owner', topic: 'fixture-topic', rule: 'Synthetic rule ' + n,
      quote: '  ' + PRIVATE + '\t\n', quoteVerbatim: n % 2 === 0, source: 'synthetic fixture',
      supersedes: null, active: false,
      ...(OVERRIDE[n] ? { override: OVERRIDE[n] } : {}),
      ...(POLICY[n] ? { policy: POLICY[n] } : {}),
      ...(n === 6 ? { scope: 'security-boundary', overrides: ['D-OWN-007'] } : {}),
    };
  });
  return { schema: 'doctrine-ledger-seed/1', mode: 'historical', entries };
}
