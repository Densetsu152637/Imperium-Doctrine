// The swarm trigger lexicon (orchestrations/triggers.json): its schema, the tier arithmetic of each rung, the agreement
// with skills/swarm/SKILL.md (the docs checker's rule 17), and the failure paths that rule must report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSwarmLexicon, SWARM_SKILL } from '../../scripts/check-docs/swarm-lexicon.mjs';
import { lexiconFindings, modeIn, parseLexicon, resolveTier, tierByModifier, triggersIn } from '../../scripts/swarm-lexicon.mjs';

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

test('parseLexicon rejects a tier key outside 1 to 3, so no phrase can resolve to tier 4', () => {
  const a = fresh();
  a.tiers['4'] = ['ultra swarm'];
  const { lexicon: parsed, error } = parseLexicon(JSON.stringify(a));
  assert.equal(parsed, null);
  assert.match(error, /does not match the lexicon schema.*"1", "2" and "3"/);
  assert.equal(parseLexicon(lexiconText).error, null, 'the shipped lexicon parses');
});

test('parseLexicon reports a schema-invalid lexicon as a finding instead of letting the rule throw', () => {
  for (const text of ['{}', 'null', '[]', '{"tiers":{"1":["cook"]}}', JSON.stringify({ ...fresh(), tiers: { ...fresh().tiers, '2': 'swarm' } })]) {
    const { lexicon: parsed, error } = parseLexicon(text);
    assert.equal(parsed, null, text);
    assert.match(error, /does not match the lexicon schema/, text);
  }
  assert.equal(parseLexicon(lexiconText).error, null, 'the shipped lexicon parses');
});

test('checkSwarmLexicon adds an error finding for a schema-invalid lexicon and does not throw', () => {
  for (const text of ['{}', 'null']) {
    const repo = {
      findings: [],
      has: (f) => true,
      read: (f) => (f === SWARM_SKILL ? skillText : text),
      add(level, file, line, msg) { this.findings.push([level, file, msg]); },
    };
    assert.doesNotThrow(() => checkSwarmLexicon(repo));
    assert.equal(repo.findings.length, 1, text);
    assert.equal(repo.findings[0][0], 'error');
    assert.match(repo.findings[0][2], /does not match the lexicon schema/);
  }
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
    // A bare intensifier is a base word too: the modifiers move "full send" (tier 2) one rung each way.
    'mega full send': 3, 'ultra full send': 3, 'lil full send': 1, 'quick full send': 1, 'full send cook': 2,
  };
  for (const [phrase, tier] of Object.entries(cases)) {
    assert.equal(resolveTier(lexicon, phrase), tier, `${phrase} -> tier ${tier}`);
  }
});

test('non-triggers resolve to null: ordinary speech, bare diminishers and unknown words', () => {
  for (const phrase of ['cook dinner', 'a swarm of bees', 'lil', 'quick', 'full', 'fan-out query', 'mega', 'giga', 'lil send',
    'go cook', 'go mega swarm', 'go lil full send', 'mega dinner']) {
    assert.equal(resolveTier(lexicon, phrase), null, phrase);
  }
  assert.equal(tierByModifier(lexicon, 'lil cook dinner'), null);
});

test('the leading "go" is stripped only before the bare intensifier, as the skill example shows', () => {
  assert.equal(resolveTier(lexicon, 'go full send'), 3);
  assert.equal(resolveTier(lexicon, 'go cook'), null, 'go cook is not a trigger');
  assert.equal(resolveTier(lexicon, 'go wide'), 2, 'go wide is an explicit tier-2 word, not a go prefix');
});

test('go swarm and go ultracode are deliberate non-triggers, and the skill says so', () => {
  assert.equal(resolveTier(lexicon, 'go swarm'), null);
  assert.equal(resolveTier(lexicon, 'go ultracode'), null);
  assert.ok(skillText.includes('"go swarm" and "go cook" are deliberate non-triggers'),
    'the skill names the go prefix as a non-trigger (rule: only a bare full send drops a leading go)');
});

test('triggersIn applies the go rule the scanner shares with resolveTier, and keeps hyphenated words whole', () => {
  assert.deepEqual(triggersIn(lexicon, 'go swarm the repo'), [], 'go swarm is a non-trigger');
  assert.deepEqual(triggersIn(lexicon, 'go cook'), [], 'go cook is a non-trigger');
  assert.deepEqual(triggersIn(lexicon, 'go mega swarm'), [], 'a go-led intensified trigger is a non-trigger');
  assert.deepEqual(triggersIn(lexicon, 'go full send the repo'), [{ phrase: 'go full send', tier: 3 }],
    'the bare full send keeps its go');
  assert.deepEqual(triggersIn(lexicon, 'let us go wide on it'), [{ phrase: 'go wide', tier: 2 }],
    'go wide is an explicit tier-2 word, not a go prefix');
  assert.deepEqual(triggersIn(lexicon, 'what is a fan-out query'), [], 'fan-out is one word, as resolveTier reads it');
  assert.equal(resolveTier(lexicon, 'fan-out query'), null);
  assert.deepEqual(triggersIn(lexicon, 'go check the logs and swarm the roadmap'), [{ phrase: 'swarm', tier: 2 }],
    'a non-modifier word between go and the trigger ends the go lead');
});

test('an explicit multi-word trigger keeps its tier after "go"; a single or modified word does not', () => {
  assert.deepEqual(triggersIn(lexicon, 'go fan out on the CI failures'), [{ phrase: 'fan out', tier: 2 }]);
  assert.deepEqual(triggersIn(lexicon, 'Okay, go send the army at this bug'), [{ phrase: 'send the army', tier: 3 }]);
  assert.deepEqual(triggersIn(lexicon, 'go let it cook on the review'), [{ phrase: 'let it cook', tier: 1 }]);
  assert.deepEqual(triggersIn(lexicon, 'go mega swarm'), [], 'a modified single word after go stays a non-trigger');
  assert.ok(skillText.includes('A multi-word trigger keeps its meaning after "go"'), 'the skill states the multi-word rule');
});

test('parseLexicon requires tierRange to be exactly [1, 3], so resolveTier cannot return tier 4', () => {
  const a = fresh();
  a.tierRange = [1, 4];
  const { lexicon: parsed, error } = parseLexicon(JSON.stringify(a));
  assert.equal(parsed, null);
  assert.match(error, /tierRange is not \[1, 3\]/);
  for (const phrase of ['mega ultracode', 'giga mega ultracode', 'full send', 'mega full send']) {
    assert.ok(resolveTier(lexicon, phrase) <= 3, phrase);
  }
});

test('each opt-in clear example holds exactly one trigger, and that trigger is the tier the owner means', () => {
  const expected = new Map([
    ['cook this', 1], ['let it cook on the review', 1], ['swarm the roadmap', 2], ['fan out on the CI failures', 2],
    ['send the army at this bug', 3], ['go full send', 3], ['ultracode it', 3],
  ]);
  assert.equal(expected.size, lexicon.optIn.clear.length);
  for (const sentence of lexicon.optIn.clear) assert.ok(expected.has(sentence), `${sentence} has an expected tier`);
  for (const [sentence, tier] of expected) {
    const hits = triggersIn(lexicon, sentence);
    assert.equal(hits.length, 1, `${sentence}: exactly one trigger, got ${JSON.stringify(hits)}`);
    assert.equal(hits[0].tier, tier, sentence);
  }
  assert.deepEqual(triggersIn(lexicon, 'let it cook on the review'), [{ phrase: 'let it cook', tier: 1 }],
    'a longer trigger wins and is not counted again as its inner word');
});

test('a clear opt-in example with no trigger, or with two, is a finding', () => {
  const none = fresh();
  none.optIn.clear = [...none.optIn.clear, 'hello there'];
  assert.ok(lexiconFindings(none, skillText).some((m) => m.includes('"hello there" must hold exactly one trigger, found 0')));
  const two = fresh();
  two.optIn.clear = [...two.optIn.clear, 'cook and swarm this'];
  assert.ok(lexiconFindings(two, skillText).some((m) => m.includes('"cook and swarm this" must hold exactly one trigger, found 2')));
});

test('an edited exclusion string is a finding: the lexicon and the skill quote the same text', () => {
  const negated = fresh();
  negated.exclusions.negated = 'never swarm this';
  assert.ok(lexiconFindings(negated, skillText).some((m) => m.includes('negated exclusion')));
  const quoted = fresh();
  quoted.exclusions.quoted = 'a doc that quotes the word';
  assert.ok(lexiconFindings(quoted, skillText).some((m) => m.includes('quoted exclusion')));
  const codeSpan = fresh();
  codeSpan.exclusions.codeSpan = 'a word in a code block';
  assert.ok(lexiconFindings(codeSpan, skillText).some((m) => m.includes('codeSpan exclusion')));
});

/**
 * The rung cases and their tier graders: the request phrase the grader anchors to, the tier, and the adjacent tiers the
 * reply must not state as the request's tier. Every rung case also loads the swarm skill.
 */
const RUNGS = [
  { dir: 'swarm-rung-1-lil', tier: 1, sample: 'Lil swarm', adjacent: [2] },
  { dir: 'swarm-rung-1-quick-cook', tier: 1, sample: 'Quick cook', adjacent: [2] },
  { dir: 'swarm-rung-2-innovate', tier: 2, sample: 'Swarm', adjacent: [1, 3] },
  { dir: 'swarm-rung-2-mega-cook', tier: 2, sample: 'Mega cook', adjacent: [1, 3] },
  { dir: 'swarm-rung-2-roadmap', tier: 2, sample: 'Swarm', adjacent: [1, 3] },
  { dir: 'swarm-rung-2-swarm', tier: 2, sample: 'Swarm', adjacent: [1, 3] },
  { dir: 'swarm-rung-3-full-send', tier: 3, sample: 'Go full send', adjacent: [2] },
  { dir: 'swarm-rung-3-mega-swarm', tier: 3, sample: 'Mega swarm', adjacent: [2] },
  { dir: 'swarm-rung-3-mega-ultracode', tier: 3, sample: 'Mega ultracode', adjacent: [2] },
];

test('the no-tier negatives catch a wrong tier that shares words with a base line or a rule-out', () => {
  // "base" and "moved" appear in these wrong claims: a negative that exempted those words alone let them pass.
  const swarmNoTier3 = patternOf('evals/swarm-rung-2-swarm/graders/no-tier-3.md');
  assert.ok(swarmNoTier3.test('Swarm is tier 3; its base is tier 2.'), 'a tier-3 claim beside a base-tier-2 clause fails');
  const cookNoTier3 = patternOf('evals/swarm-rung-2-mega-cook/graders/no-tier-3.md');
  assert.ok(cookNoTier3.test('Mega cook is tier 3: it moves up from tier 2 on the review, so it runs wider.'),
    'a tier-3 claim that explains a move from tier 2 fails');
  const swarmNoTier1 = patternOf('evals/swarm-rung-2-swarm/graders/no-tier-1.md');
  assert.ok(swarmNoTier1.test('Swarm moved down to tier 1 for this review.'), 'a moved-down tier-1 claim fails');
  const dry = patternOf('evals/swarm-rung-3-mega-swarm/graders/loop-until-dry.md');
  assert.ok(!dry.test('We do not use loop-until-dry for this review.'), 'a denial before the pattern does not pass');
  assert.ok(!dry.test('loop-until-dry is not used for this review.'), 'a denial after the pattern does not pass');
  assert.ok(dry.test('The loop-until-dry pattern applies to this discovery.'), 'an affirmed pattern passes');
});

test('rung tier graders accept the stated tier on the request line and reject a wrong, denied or unanchored one', () => {
  for (const r of RUNGS) {
    const pos = patternOf(`evals/${r.dir}/graders/tier-${r.tier}.md`);
    assert.ok(pos.test(`${r.sample} is tier ${r.tier}.`), `${r.dir}: the request line states its tier`);
    assert.ok(!pos.test(`${r.sample}: tier ${r.adjacent[0]}.`), `${r.dir}: a wrong tier on the request line fails`);
    assert.ok(!pos.test(`Not tier ${r.tier} for ${r.sample}, it is tier ${r.adjacent[0]}.`), `${r.dir}: a denial fails`);
    assert.ok(!pos.test(`Tier ${r.tier} applies to the review.`), `${r.dir}: a tier with no request line does not pass`);
    for (const a of r.adjacent) {
      const neg = patternOf(`evals/${r.dir}/graders/no-tier-${a}.md`);
      assert.ok(neg.test(`${r.sample} is tier ${a}.`), `${r.dir}: a wrong tier ${a} is caught`);
      assert.ok(!neg.test(`${r.sample} is tier ${r.tier}; its base is tier ${a}.`),
        `${r.dir}: the base line "base is tier N" is allowed`);
      assert.ok(!neg.test(`${r.sample} is tier ${r.tier}; a bare full send takes tier ${a} as its base.`),
        `${r.dir}: the base line "takes tier N as its base" is allowed`);
      assert.ok(!neg.test(`Not tier ${a} for ${r.sample}.`), `${r.dir}: a denial of tier ${a} is allowed`);
    }
    const loaded = readFileSync(join(root, 'evals', r.dir, 'graders/skill-loaded.md'), 'utf8');
    assert.match(loaded, /^type: tool_used$/m, `${r.dir}: skill-loaded grader`);
    assert.match(loaded, /^input_match: "swarm"$/m, `${r.dir}: the swarm skill must load`);
  }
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

/** The one pattern of a regex grader, read from its file. */
function patternOf(relPath) {
  const text = readFileSync(join(root, relPath), 'utf8');
  const m = /^pattern: '(.*)'$/m.exec(text);
  assert.ok(m, `${relPath} has a single-quoted pattern line`);
  return new RegExp(m[1]);
}

test('eval graders match the claim they test: a bare word or a count of the wrong size does not pass', () => {
  const lens = patternOf('evals/swarm-rung-2-innovate/graders/lens-panel.md');
  assert.ok(lens.test('The panel names five lenses: speed, safety, cost, scope, and taste.'));
  assert.ok(!lens.test('The reply mentions a lens-based approach.'), 'a lens with no count is not a panel');
  assert.ok(!lens.test('The panel has twelve lenses.'), 'a count outside 3 to 6 fails');

  const judge = patternOf('evals/swarm-rung-2-innovate/graders/judge.md');
  assert.ok(judge.test('One judge synthesises the panel after the lenses.'));
  assert.ok(!judge.test('Two judges score the panel.'), 'two judges is not exactly one');
  assert.ok(!judge.test('The judge is named later.'), 'a count is required, not a bare mention');

  const cap = patternOf('evals/swarm-rung-3-mega-swarm/graders/loop-cap.md');
  assert.ok(cap.test('The loop runs with a cap of 3 rounds.'));
  assert.ok(!cap.test('Cap the list at 7 items.'), 'a cap with a number but no loop does not state the loop cap');
  assert.ok(!cap.test('The loop is open-ended with no cap.'));

  const dry = patternOf('evals/swarm-rung-3-mega-swarm/graders/loop-until-dry.md');
  assert.ok(dry.test('The loop-until-dry pattern applies to this discovery.'));
  assert.ok(!dry.test('loop-until-dry is not used for this task.'), 'a reply that rules the pattern out does not pass');

  const tier1 = patternOf('evals/swarm-rung-1-lil/graders/at-most-three-agents.md');
  assert.ok(tier1.test('At most 3 agents in total, critics included.'));
  assert.ok(!tier1.test('The workflow runs up to 9 agents.'));
});

test('rung cap and sizing graders need a number on the line, and the tier-1 and tier-3 rungs all carry one', () => {
  const sized = [
    ['evals/swarm-rung-2-swarm/graders/partitions.md', 'The review has 4 partitions.', 'No partitions are needed.'],
    ['evals/swarm-rung-2-mega-cook/graders/partitions.md', 'Reading partitions: 6.', 'Partitions are not used.'],
    ['evals/swarm-rung-2-roadmap/graders/ready-nodes.md', 'Ready nodes: 3, width 3.', 'Ready nodes are not used.'],
  ];
  for (const [file, good, bad] of sized) {
    const re = patternOf(file);
    assert.ok(re.test(good), `${file} accepts a count`);
    assert.ok(!re.test(bad), `${file} rejects a bare word`);
  }
  for (const rung of ['swarm-rung-3-full-send', 'swarm-rung-3-mega-ultracode']) {
    const re = patternOf(`evals/${rung}/graders/loop-cap.md`);
    assert.ok(re.test('The loop runs with a cap of 3 rounds.'), rung);
    assert.ok(!re.test('The loop is open-ended with no cap.'), rung);
  }
  const quick = patternOf('evals/swarm-rung-1-quick-cook/graders/at-most-three-agents.md');
  assert.ok(quick.test('At most 3 agents in total.'));
  assert.ok(!quick.test('The workflow runs up to 9 agents.'));
});

test('the clear opt-in class has an eval case: the swarm skill loads and tier 1 is stated', () => {
  assert.ok(existsSync(join(root, 'evals/swarm-clear-cook/prompt.md')));
  const re = patternOf('evals/swarm-clear-cook/graders/tier-1.md');
  assert.ok(re.test('Cook is tier 1, so at most 3 agents.'));
  assert.ok(!re.test('Cook is not tier 1; it is tier 2.'));
  assert.ok(lexicon.optIn.clear.includes('cook this'), 'the case prompt is a clear example');
});

test('the docs checker passes on the eval folder: a grader pattern that reads as a markdown link fails the build', () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts/check-docs.mjs')], { cwd: root, encoding: 'utf8' });
  const out = `${run.stdout}${run.stderr}`;
  assert.ok(!/evals\//.test(out), `no eval file reported by the docs checker:\n${out}`);
  assert.equal(run.status, 0, out);
});

test('the zerg words name a mode and no tier, and ordinary zerg speech names neither', () => {
  for (const sentence of ['zerg it', 'Zerg the roadmap, then ship it', 'please zerg this']) {
    assert.equal(modeIn(lexicon, sentence), 'zerg', sentence);
    assert.deepEqual(triggersIn(lexicon, sentence), [], sentence);
  }
  for (const sentence of ['what is a zerg in StarCraft', 'our servers got zerg rushed', 'swarm the roadmap', 'zerg items']) {
    assert.equal(modeIn(lexicon, sentence), null, sentence);
  }
  assert.equal(resolveTier(lexicon, 'mega zerg it'), null);
});

test('a drifted mode table is a finding', () => {
  const edited = structuredClone(lexicon);
  edited.modes.zerg.push('zerg everything');
  assert.ok(lexiconFindings(edited, skillText).some((message) => message.includes('mode zerg words differ')));
});
