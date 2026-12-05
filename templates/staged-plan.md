# Dependency-graph plan

Owns the dependency-graph plan document skeleton for [root implementation planning](../workflows/root-planning.md#plan-document). Keep it concise; link related docs instead of copying them.

````markdown
# Plan: <topic>

Revision: <date or commit SHA> (last updated)
Goals: boolean goals, each with its verifying command or observation
Scope / non-goals:
Assumptions:
Relevant paths:
Related docs: links, with which wins on conflict

## Dependency graph

```mermaid
graph TD
  N1 --> N3
  N2 --> N3
  N3 --> N4
```

Ready set: pending nodes whose dependencies are all done
Critical path: longest dependency chain to the goals

## Node N1: <name>
- Objective:
- Depends on: none | node IDs, each optionally with what it consumes (interface, artifact, decision)
- Owned paths:
- Acceptance checks: boolean goal; verifying command
- Status: pending | in progress | done | blocked (reason)
- Outcome: commit SHA / evidence
- Handoff notes: decisions, gotchas, open questions

## Node N2: <name>
...
````
