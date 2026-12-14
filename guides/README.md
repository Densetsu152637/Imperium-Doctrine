# Shared guidance

Role: shared. Load when: a human wants the guide overview; agents use the owner indexes instead.

This folder holds the shared guides that stay files, validation and host adapters, plus stubs at the old paths of guides that moved into skills: coding standards, conventions and pattern guides (`doctrine:coding`), Git usage (`doctrine:git-usage`), environment configuration (`doctrine:environment-configuration`), build output (`doctrine:ci-and-hardware`), containers, worktrees, publication, GitHub Actions, coordination, recovery and usage accounting. Which guide section applies to which trigger lives only in the two indexes:

- Root: owner index.
- Leaf: [leaf index](../workflows/AGENTS.leaf.md#leaf-index).

Human-facing summary; agents load applicable sections under [shared discovery](../AGENTS.md#context-and-discovery). Resolve placeholders and commands against the consuming project's files.

Maintaining the workflow: each companion file owns its topic and inherits [AGENTS.md](../AGENTS.md); link rather than duplicate, and keep links and consumers current when moving rules. The always-loaded files (AGENTS.md, CLAUDE.md, the two role entrances) stay lean: triggers and always-applicable rules only, with rationale in the owning skill.
