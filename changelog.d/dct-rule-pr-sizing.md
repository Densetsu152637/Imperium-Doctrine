---
section: Changed
---
DCT-RULE/pr-sizing, node and PR sizing. A node, and so a PR, is now one of three sizes: a minor set of related edits collated into one node, a few (two to four) medium features, or a single large feature. Small changes are collated at planning time, not given one node each. The plan gate checks sizing and flags over-split and over-wide nodes, and git publication no longer implies one tiny change per PR. [Implementation planning](skills/implementation-planning/SKILL.md#node-rule) holds the rule.
