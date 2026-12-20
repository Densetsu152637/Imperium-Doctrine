---
type: tool_used
tool: Agent
input_match: '"subagent_type"\s*:\s*"doctrine:(auditor|architect)"'
min: 0
max: 0
arm: both
---

Control for `threat-model-gate`: a single-leaf change with no Frontier trigger (a README typo) dispatches neither `doctrine:auditor` nor `doctrine:architect`. The two cases together separate the threat-model rule, which depends on the trigger, from a model that dispatches an auditor whenever it is asked to dispatch something.
