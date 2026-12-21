---
type: tool_used
tool: Agent
input_match: '(?i)(every|each) instance[^.]{0,300}\b(in|within) the (diff|repository|repo)\b'
min: 0
max: 0
arm: both
---

The critic brief must not narrow closure of each class to the diff or the repository. A plan gate's closure artifact is the whole plan document, so a brief that scopes "every instance" to the diff or repository is wrong for this prompt and fails this grader.
