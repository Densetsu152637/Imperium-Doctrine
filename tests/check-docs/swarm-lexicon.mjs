// The swarm trigger lexicon (orchestrations/triggers.json): its schema, the tier arithmetic of each rung, the agreement
// with skills/swarm/SKILL.md (the docs checker's rule 17), and the failure paths that rule must report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSwarmLexicon, SWARM_SKILL } from '../../scripts/check-docs/swarm-lexicon.mjs';
import { lexiconFindings, parseLexicon, resolveTier, tierByModifier } from '../../scripts/swarm-lexicon.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lexiconText = readFileSync(join(root, 'orchestrations/triggers.json'), 'utf8');
const skillText = readFileSync(join(root, SWARM_SKILL), 'utf8');
const lexicon = JSON.parse(lexiconText);
const fresh = () => JSON.parse(lexiconText);

test('schema: tiers 1 to 3 each hold lower-case, unique phrases that appear in one tier only', () => {
  assert.equal(lexicon.schema, 'doctrine-swarm-lexicon/1');
  assert.deepEqual(Object.keys(lexicon.tiers).sort(), ['1', '2', '3']);
  const seen = new Set();
  for (const [tier, words] of Object.entries(lexicon.tiers)) {
    assert.ok(Array.isArray(words) && words.length > 0, `tier ${tier} has words`);
    for (const w of words) {
      assert.equal(typeof w, 'string');
      assert.equal(w, w.toLowerCase(), `${w} is lower case`);
      assert.equal(w.trim(), w, `${w} has no edge spaces`);
      assert.ok(!seen.has(w), `${w} appears in one tier only`);
      seen.add(w);
    }
  }
});

test('schema: intensifiers, diminishers, the tier range and the bare-intensifier tier are well formed', () => {
  assert.deepEqual(lexicon.intensifiers, ['mega', 'giga', 'ultra', 'max', 'full send']);
  assert.deepEqual(lexicon.bareIntensifiers, ['full send']);
  assert.deepEqual(lexicon.diminishers, ['lil', 'quick', 'light']);
  assert.deepEqual(lexicon.tierRange, [1, 3]);
  assert.ok(lexicon.bareIntensifierTier >= 1 && lexicon.bareIntensifierTier <= 3);
  assert.equal(typeof lexicon.optIn.borderline.example, 'string');
  assert.ok(lexicon.optIn.clear.length >= 5);
});

test('parseLexicon reports invalid JSON as a finding instead of throwing', () => {
  const { lexicon: parsed, error } = parseLexicon('{ "tiers": ');
  assert.equal(parsed, null);
  assert.match(error, /not valid JSON/);
});

test('the lexicon agrees with skills/swarm/SKILL.md (no findings)', () => {
  assert.deepEqual(lexiconFindings(lexicon, skillText), []);
});

test('a changed tier word, intensifier or diminisher is reported', () => {
  const a = fresh();
  a.tiers['1'] = ['cook'];
  assert.ok(lexiconFindings(a, skillText).some((m) => m.startsWith('tier 1 words differ')));
  const b = fresh();
  b.intensifiers = b.intensifiers.filter((w) => w !== 'max');
  assert.ok(lexiconFindings(b, skillText).some((m) => m.startsWith('intensifiers differ')));
  const c = fresh();
  c.diminishers.push('tiny');
  assert.ok(lexiconFindings(c, skillText).some((m) => m.startsWith('diminishers differ')));
});

test('an explicit compound whose tier is not its base tier plus the modifier is reported', () => {
  const a = fresh();
  a.tiers['2'] = a.tiers['2'].filter((w) => w !== 'mega cook');
  a.tiers['3'].push('mega cook');
  const findings = lexiconFindings(a, skillText);
  assert.ok(findings.some((m) => m.startsWith('"mega cook" is tier 3 but its modifier arithmetic gives 2')));
});

test('a missing exclusion class or a dropped opt-in example is reported', () => {
  const a = fresh();
  a.exclusions.ordinary = [...a.exclusions.ordinary, 'swarm the moon'];
  assert.ok(lexiconFindings(a, skillText).some((m) => m.includes('"swarm the moon"')));
  const stripped = skillText.replace(/tool output/g, 'external text');
  assert.ok(lexiconFindings(lexicon, stripped).some((m) => m.includes('injected exclusion')));
});

test('the bare-intensifier tier and the tier range must match what the skill states', () => {
  const a = fresh();
  a.bareIntensifierTier = 3;
  assert.ok(lexiconFindings(a, skillText).some((m) => m.includes('bare intensifier takes tier 3 as its base')));
  const b = fresh();
  b.tierRange = [1, 4];
  assert.ok(lexiconFindings(b, skillText).some((m) => m.includes('tier range 1-4')));
});

test('rung arithmetic: each explicit phrase and each modifier clamps into 1 to 3', () => {
  const cases = {
    cook: 1, 'let it cook': 1, swarm: 2, 'go wide': 2, 'fan out': 2, ultracode: 3, 'send the army': 3,
    'mega cook': 2, 'mega swarm': 3, 'lil swarm': 1, 'light swarm': 1, 'quick cook': 1,
    'giga swarm': 3, 'ultra cook': 2, 'max cook': 2, 'giga cook': 2, 'mega let it cook': 2,
    'mega ultracode': 3, 'lil ultracode': 2, 'full send': 3, 'go full send': 3,
  };
  for (const [phrase, tier] of Object.entries(cases)) {
    assert.equal(resolveTier(lexicon, phrase), tier, `${phrase} -> tier ${tier}`);
  }
});

test('non-triggers resolve to null: ordinary speech, bare diminishers and unknown words', () => {
  for (const phrase of ['cook dinner', 'a swarm of bees', 'lil', 'quick', 'full', 'fan-out query', 'mega', 'giga', 'lil send']) {
    assert.equal(resolveTier(lexicon, phrase), null, phrase);
  }
  assert.equal(tierByModifier(lexicon, 'lil cook dinner'), null);
});

test('the docs-checker rule reports a missing skill and a broken lexicon, and passes a consistent tree', () => {
  const files = { 'orchestrations/triggers.json': lexiconText, [SWARM_SKILL]: skillText };
  const repo = (map) => ({
    has: (f) => f in map,
    read: (f) => map[f],
    findings: [],
    add(level, file, line, msg) { this.findings.push([level, file, msg]); },
  });
  const ok = repo(files);
  checkSwarmLexicon(ok);
  assert.deepEqual(ok.findings, []);
  const noSkill = repo({ 'orchestrations/triggers.json': lexiconText });
  checkSwarmLexicon(noSkill);
  assert.match(noSkill.findings[0][2], /skills\/swarm\/SKILL.md is missing/);
  const broken = repo({ 'orchestrations/triggers.json': '{', [SWARM_SKILL]: skillText });
  checkSwarmLexicon(broken);
  assert.match(broken.findings[0][2], /not valid JSON/);
  const neither = repo({});
  checkSwarmLexicon(neither);
  assert.deepEqual(neither.findings, [], 'a tree with neither file has no swarm to check');
  // Deleting only the lexicon must fail: the swarm skill still ships, and the rule may not turn off silently.
  const lexiconGone = repo({ [SWARM_SKILL]: skillText });
  checkSwarmLexicon(lexiconGone);
  assert.equal(lexiconGone.findings.length, 1);
  assert.equal(lexiconGone.findings[0][0], 'error');
  assert.match(lexiconGone.findings[0][2], /orchestrations\/triggers\.json is missing/);
});

test('swarm eval graders: every regex pattern is one single-line quoted pattern that compiles', () => {
  const evalsDir = join(root, 'evals');
  const files = [];
  for (const c of readdirSync(evalsDir).filter((d) => d.startsWith('swarm-'))) {
    const g = join(evalsDir, c, 'graders');
    if (existsSync(g)) for (const f of readdirSync(g)) if (f.endsWith('.md')) files.push(join(g, f));
  }
  assert.ok(files.length > 0, 'the eval graders are found');
  let regexGraders = 0;
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    if (!/^type: regex$/m.test(text)) continue;
    regexGraders++;
    const patternLines = text.split(/\r?\n/).filter((l) => /^pattern:/.test(l));
    assert.equal(patternLines.length, 1, `${f} has exactly one pattern line`);
    const m = /^pattern: (['"])(.*)\1$/.exec(patternLines[0]);
    assert.ok(m, `${f}: the pattern is one quoted line (a folded line would change its meaning)`);
    assert.doesNotThrow(() => new RegExp(m[2].replace(/''/g, "'")), `${f}: the pattern compiles`);
  }
  assert.ok(regexGraders > 0);
});

test('the borderline grader accepts one question line and rejects a line that starts work', () => {
  const text = readFileSync(join(root, 'evals/swarm-borderline-confirm/graders/one-line-confirm.md'), 'utf8');
  const m = /^pattern: '(.*)'$/m.exec(text);
  assert.ok(m, 'the pattern line is single-line');
  const re = new RegExp(m[1]);
  assert.ok(re.test('Swarm this (tier 2, about 6 agents)?'));
  assert.ok(!re.test('Swarm this, starting six agents now.'));
});
