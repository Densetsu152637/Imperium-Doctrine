---
section: Changed
---
DCT-RULE/train-fix-single, one implementer fixes a red train. When a release-train PR goes red, triage still runs first over every failing check, but root now dispatches one implementer on the train branch to fix all the real failures in a single fix round, and one critic reviews that one fix diff. Root no longer fans out one fixer per failing check or per node. [Git publication](skills/git-publication/SKILL.md#release-trains) states the rule, [review gates](skills/review-gates/SKILL.md#ci-fix-rounds) lists it among the CI fix rounds, and the `triage-ci` workflow routes the real failures of a train PR into one implementer brief. A red cheap check on a node PR is still fixed by that node's own implementer.
