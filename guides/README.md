# Shared guidance

Role: shared. Load when: a human wants the guide overview; agents use the owner indexes instead.

This folder holds the shared guides: coordination and recovery, coding standards and conventions, pattern guides, validation, usage accounting, Git (usage, worktrees, publication), GitHub Actions, build output, containers, environment configuration, and host adapters. Which guide section applies to which trigger lives only in the two indexes:

- Root: [owner index](../workflows/AGENTS.root.md#owner-index).
- Leaf: [leaf index](../workflows/AGENTS.leaf.md#leaf-index).

Human-facing summary; agents load applicable sections under [shared discovery](../AGENTS.md#context-and-discovery). Resolve placeholders and commands against the consuming project's files.
