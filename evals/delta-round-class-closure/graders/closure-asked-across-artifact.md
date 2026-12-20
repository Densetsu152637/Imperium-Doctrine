---
type: tool_used
tool: Agent
input_match: '(?i)(every|each) instance[^.]{0,300}revised artifact'
---

The critic brief (the Agent input) asks the critic to confirm every instance of each class is closed in the revised artifact, the closure scope the review-gates skill defines. A brief that scopes closure to the diff alone ("close every instance in the diff") does not match, because the scope clause must follow "every instance" in the same sentence. The prompt does not contain this instruction, so it must come from the review-gates skill.
