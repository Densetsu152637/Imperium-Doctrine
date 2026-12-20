// Rule 17 of the docs checker: the swarm trigger lexicon (orchestrations/triggers.json) agrees with the Opt-in and
// Intensity ladder sections of skills/swarm/SKILL.md. The comparison lives in scripts/swarm-lexicon.mjs; this rule
// only reads the two files and reports each disagreement as an error on the lexicon file.
import { CONFIG } from './config.mjs';
import { lexiconFindings, parseLexicon } from '../swarm-lexicon.mjs';

export const SWARM_SKILL = 'skills/swarm/SKILL.md';

/** Repository rule: a checkout that carries the lexicon must keep it in step with the swarm skill. */
export function checkSwarmLexicon(repo) {
  const file = CONFIG.swarmLexicon;
  if (!repo.has(file)) { repo.add('error', file, 1, `${file} is missing: the swarm trigger lexicon has nothing to check`); return; }
  const { lexicon, error } = parseLexicon(repo.read(file));
  if (error) { repo.add('error', file, 1, error); return; }
  if (!repo.has(SWARM_SKILL)) { repo.add('error', file, 1, `${SWARM_SKILL} is missing: the lexicon has nothing to agree with`); return; }
  for (const msg of lexiconFindings(lexicon, repo.read(SWARM_SKILL))) repo.add('error', file, 1, msg);
}
