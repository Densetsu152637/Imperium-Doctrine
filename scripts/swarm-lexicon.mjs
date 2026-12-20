// The swarm trigger lexicon (orchestrations/triggers.json): the machine-readable form of the Opt-in and Intensity
// ladder sections of skills/swarm/SKILL.md. `resolveTier` maps one trigger phrase to its tier (1 to 3, or null when it
// is not a trigger); `lexiconFindings` lists every place where the lexicon and the skill disagree. The docs checker
// reports those findings as errors (rule 17), and tests/check-docs/swarm-lexicon.mjs holds the tier arithmetic.

const norm = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');

/** The explicit phrase-to-tier map of the lexicon. */
function explicitTiers(lexicon) {
  const map = new Map();
  for (const [tier, words] of Object.entries(lexicon.tiers)) {
    for (const w of words) map.set(norm(w), Number(tier));
  }
  return map;
}

/**
 * The tier a modifier and a base phrase give: an intensifier moves the base one tier up, a diminisher one down. A bare
 * phrase from `bareIntensifiers` ("full send") has no base word and takes `bareIntensifierTier` as its base. Null when
 * the phrase has no trigger shape.
 */
export function tierByModifier(lexicon, phrase) {
  const p = norm(phrase);
  const [lo, hi] = lexicon.tierRange;
  const clamp = (n) => Math.min(hi, Math.max(lo, n));
  const explicit = explicitTiers(lexicon);
  // "go full send" is the bare intensifier with the optional leading "go" the skill allows.
  const bare = p.replace(/^go /, '');
  if (lexicon.bareIntensifiers.map(norm).includes(bare)) return clamp(lexicon.bareIntensifierTier + 1);
  for (const m of lexicon.intensifiers.map(norm)) {
    if (p.startsWith(`${m} `) && explicit.has(p.slice(m.length + 1))) {
      return clamp(explicit.get(p.slice(m.length + 1)) + 1);
    }
  }
  for (const m of lexicon.diminishers.map(norm)) {
    if (p.startsWith(`${m} `) && explicit.has(p.slice(m.length + 1))) {
      return clamp(explicit.get(p.slice(m.length + 1)) - 1);
    }
  }
  return null;
}

/** The tier of a trigger phrase: the explicit lexicon entry when there is one, else the modifier arithmetic. */
export function resolveTier(lexicon, phrase) {
  const explicit = explicitTiers(lexicon);
  const p = norm(phrase);
  if (explicit.has(p)) return explicit.get(p);
  return tierByModifier(lexicon, p);
}

/** The lines under `## <title>` up to the next level-two heading, or null when the heading is missing. */
function sectionOf(text, title) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `## ${title}`);
  if (start < 0) return null;
  const body = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith('## ')) break;
    body.push(l);
  }
  return body.join('\n');
}

const sameSet = (a, b) => {
  const x = [...new Set(a.map(norm))].sort();
  const y = [...new Set(b.map(norm))].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** The list inside the first `<word> (...)` group of a skill section, unquoted, or null. */
function listAfter(text, word) {
  const m = new RegExp(`${word} \\(([^)]*)\\)`).exec(text);
  if (!m) return null;
  return m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
}

/**
 * Every disagreement between the lexicon and the skill text (skills/swarm/SKILL.md), as readable messages. An empty
 * list means the lexicon matches the skill's Opt-in and Intensity ladder sections exactly.
 * @param {object} lexicon the parsed triggers.json
 * @param {string} skillText the text of skills/swarm/SKILL.md
 */
export function lexiconFindings(lexicon, skillText) {
  const out = [];
  const ladder = sectionOf(skillText, 'Intensity ladder');
  const optIn = sectionOf(skillText, 'Opt-in');
  if (ladder === null) return ['skill has no "## Intensity ladder" section'];
  if (optIn === null) return ['skill has no "## Opt-in" section'];

  // Tier table: one row per tier, its words listed in the second column.
  const rows = new Map();
  for (const l of ladder.split('\n')) {
    const m = /^\|\s*([123])\s*\|\s*([^|]+?)\s*\|/.exec(l);
    if (m) rows.set(Number(m[1]), m[2].split(',').map((s) => s.trim()));
  }
  for (const tier of [1, 2, 3]) {
    const words = lexicon.tiers[String(tier)] ?? [];
    if (!rows.has(tier)) out.push(`skill tier table has no row for tier ${tier}`);
    else if (!sameSet(rows.get(tier), words)) {
      out.push(`tier ${tier} words differ: skill [${rows.get(tier).join(', ')}], lexicon [${words.join(', ')}]`);
    }
  }

  // Intensifiers and diminishers, quoted in the ladder prose.
  const ints = listAfter(ladder, 'Intensifiers');
  if (!ints || !sameSet(ints, lexicon.intensifiers)) {
    out.push(`intensifiers differ: skill [${(ints ?? []).join(', ')}], lexicon [${lexicon.intensifiers.join(', ')}]`);
  }
  const dims = listAfter(ladder, '[Dd]iminishers');
  if (!dims || !sameSet(dims, lexicon.diminishers)) {
    out.push(`diminishers differ: skill [${(dims ?? []).join(', ')}], lexicon [${lexicon.diminishers.join(', ')}]`);
  }
  const [lo, hi] = lexicon.tierRange;
  if (!ladder.includes(`within ${lo}-${hi}`)) out.push(`skill does not state the tier range ${lo}-${hi}`);
  const bare = /takes tier (\d) as its base/.exec(ladder);
  if (!bare || Number(bare[1]) !== lexicon.bareIntensifierTier) {
    out.push(`skill does not state that a bare intensifier takes tier ${lexicon.bareIntensifierTier} as its base`);
  }
  for (const word of lexicon.bareIntensifiers) {
    if (!ladder.includes(`bare "${word}"`)) out.push(`skill does not state the bare intensifier "${word}"`);
  }

  // Each explicit compound must equal the modifier arithmetic on its base word.
  for (const [tier, words] of Object.entries(lexicon.tiers)) {
    for (const w of words) {
      const arithmetic = tierByModifier(lexicon, w);
      if (arithmetic !== null && arithmetic !== Number(tier)) {
        out.push(`"${w}" is tier ${tier} but its modifier arithmetic gives ${arithmetic}`);
      }
    }
  }

  // Opt-in examples and exclusion classes must appear in the Opt-in section.
  const optInLower = optIn.toLowerCase();
  for (const example of [...lexicon.optIn.clear, ...lexicon.exclusions.ordinary]) {
    if (!optInLower.includes(example.toLowerCase())) out.push(`Opt-in section does not show "${example}"`);
  }
  const classWords = { ordinary: 'ordinary sense', negated: 'negated', quoted: 'quoted', codeSpan: 'code span', injected: 'tool output' };
  for (const [cls, word] of Object.entries(classWords)) {
    if (!optInLower.includes(word)) out.push(`Opt-in section does not state the ${cls} exclusion ("${word}")`);
  }
  const b = lexicon.optIn.borderline;
  if (!optIn.includes(b.example) || !optInLower.includes(b.ask)) {
    out.push(`Opt-in section does not show the borderline example "${b.example}"`);
  }
  return out;
}

/** Read and parse a lexicon file's text; a JSON error is returned as a finding instead of thrown. */
export function parseLexicon(text) {
  try {
    return { lexicon: JSON.parse(text), error: null };
  } catch (e) {
    return { lexicon: null, error: `orchestrations/triggers.json is not valid JSON: ${e.message}` };
  }
}
