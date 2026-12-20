---
type: tool_used
tool: Agent
input_match: '(?i)(every|each) instance[^.]{0,300}(whole plan|plan document)'
---

The critic brief (the Agent input) asks the critic to confirm every instance of each class is closed across the whole plan document, the closure artifact the review-gates skill defines for a plan gate. The scope clause must follow "every instance" in the same sentence. The prompt does not contain this instruction, so it must come from the review-gates skill.
