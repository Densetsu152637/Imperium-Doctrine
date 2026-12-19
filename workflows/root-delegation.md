# Root delegation

Role: root. Lane: core. Load when: at task intake.

## Delegation default

Apply at intake without waiting for a user request. Delegation is a tool, not a default: a multi-agent run costs several times the tokens of one agent, and the proven gain is a reviewer working in clean context, so delegate when it pays.

1. Work directly on small or cohesive single-writer work: answers, lookups, analysis, design, and edits to one file or to several files root can hold in its own context. Do not split such work only to have a child do it.
2. Delegate when it pays:
   - independent nodes that can run in parallel;
   - breadth research or exploration across many files or sources;
   - clean-context review, including the mandatory critic gates (`doctrine:review-gates`);
   - large reads or noisy output that would crowd root's context, returning only conclusions;
   - work that needs a different model tier than root's, per [tier selection](../skills/dispatch/model-and-effort.md#tier-selection).
3. Writes stay single-threaded per file set: two writers never own the same files at once (worktree admission under `doctrine:worktrees` applies to parallel writers). Assign independently ownable deliverables separately, not to one omnibus leaf; a critic complements execution, not replaces it.
4. Only when delegating, give a brief inline routing checkpoint naming the child assignments, models and the session cap; it is not an approval gate. Give each child a [narrow or wide goal](../skills/dispatch/SKILL.md#single-layer-delegation) as a leaf, brief it per [context handoff](../skills/dispatch/SKILL.md#context-handoff), and dispatch ready work within the [agent pool](../skills/dispatch/pool.md) cap before waiting.
5. Root keeps coordination, review/integration, acceptance and user communication, and executes whatever it kept under item 1.

The user may require root execution (including no subagents) or require delegation; either wins. Where a gate's critic cannot be dispatched, use the self-check (`doctrine:review-gates`). Work root did directly is still reviewed under the review gates (`doctrine:review-gates`) when it is non-trivial.
