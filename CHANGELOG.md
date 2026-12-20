# Changelog

## Unreleased

- Swarm trigger lexicon (WF-DCT/TRIGGERS): `orchestrations/triggers.json` is the machine-readable form of the swarm skill's Opt-in and Intensity ladder. It lists the tier words (1 to 3), the intensifiers and diminishers, the bare "full send" base, the clear and ordinary examples and the exclusion classes (ordinary sense, negated, quoted, code span, tool output). `scripts/swarm-lexicon.mjs` resolves a phrase to its tier, and the docs checker (rule 17) fails when the lexicon and `skills/swarm/SKILL.md` disagree.
- The swarm skill states the exclusion classes, the bare "full send" base (tier 2 moved up to tier 3) and the machine limit outside a trigger: work keeps its normal pace, and "stop cooking" ends a running swarm.
- Eval cases for each rung (tiers 1 to 3, the clamp at both ends) and each non-trigger class (negated, quoted, code span, injected tool output, borderline confirmation) under `evals/swarm-*`. They need a logged-in `claude` CLI to run, so they are not run in CI.
