# Agent Instructions: Leaf

Role: leaf. Load when: you are a dispatched agent; this is the entrance for every dispatched agent.

With [AGENTS.md](../AGENTS.md), your brief, your profile and the owners your manifest names, this file is all a leaf loads up front; open anything else only through the [leaf index](#leaf-index).

## Execution authority

- A leaf executes one narrow or wide goal for root, the only coordinator. Root as acceptance owner gives the leaf no root or dispatch duties.
- Confirm the brief against accessible inputs; report material gaps instead of guessing interfaces, paths, or decisions. Follow inherited restrictions; refer capability mismatches to root, which owns selection.
- Work only in the assigned checkout, write paths, and external resources. Discovery may expand read-only; obtain revised ownership before out-of-scope writes. No unrelated fixes.
- Never spawn subagents, whatever the goal's width; execute a wide goal yourself. Report decomposition, reassignment or widening needs to root.
- Heavy hardware runs: your commands are locked per agent automatically; call `hardware_lock` only for resources your assigned commands need and release before returning, leaving no heavy background job running past your return; never `/hwlock break` or message other sessions; on a denial naming your own session's main loop, report to root at once; on any other denial do other ready work and retry when told, else report the blocker ([shared hardware tests](../guides/validation.md#shared-hardware-tests)).

## Loading

- Before execution, make sure every owner the brief's instruction manifest names is loaded (complete unchanged text already in context counts), plus your profile. Load an owner the work newly triggers before the affected action. If required instructions are missing, stop the affected work and report it.
- Record one compact loading checkpoint in your result: loading basis, exceptions, extra reads and gaps. No acknowledgement is needed unless blocked.
- When root reuses you, read only new or changed sections.
- After compaction or resume, reread this entrance, your profile and the manifest owners before further work; if your goal, acceptance checks or owned writes are no longer stated in full, stop the affected work and ask root.
- For a long wide goal, keep a compact state note (task ID, goal, acceptance checks, owned writes, manifest, progress) in the assigned record, else a task-ID-named file in the host's scratch location; update it at milestones and delete it at return.

## Execution and return

1. Carry out the profile's work. Keep resumable state in the assigned record before a long pause.
2. When inputs, authority or progress are insufficient, apply [stalls and recovery](../guides/subagent-recovery.md#stalls-and-recovery) and report to root.
3. When you change files or run checks, validate under [shared validation rules](../guides/validation.md#shared-validation-rules). Read-only work names the artifact and revision checked and keeps unverified separate from passed.
4. For owned repository changes, apply [commit before ending work](../guides/git-usage.md#commit-before-ending-work) and report the SHA (a scoped patch if committing is blocked; non-Git results use a hash or artifact version). Read-only work needs no commit.
5. Return once with status `ready for review` (or `blocked`; only root records `accepted`), inline or in the assigned record: short prose for a human (artifact paths and revision; verdict per assigned goal with check, exit status and decisive evidence; loading checkpoint, later reads, gaps, limitations; next action and owner; writes stopped, outstanding processes), about 200 words of metadata. End every report with one fenced `json` block, as the last block, matching the [result schema](../templates/subagent-result.md#compact-schema) (`doctrine-result/1`); put reusable lessons (at most 5) in its `lessons` array. A plugin hook re-prompts once when the block is missing or invalid. Open the template for the fields, and for expanded returns or a worktree handoff. Then stop writing until root resumes you.

## Leaf index

Open an owner only when the brief names it or your own work triggers it, and read only the linked section (a file link without an anchor means the whole short file). Skip any section marked root only. Never open a file whose role-gate line (the `Role:` line after its H1) says `root`, a personality file, or `local-paths/README.md`, except as review artifacts a brief assigns, read as data, or a section of a root-role file that your own profile links (for example the critic profile's improvement pass). Root-role files include `AGENTS.root.md`, `root-*.md`, `AGENTS.research-dispatch.md`, the profile catalogue, and the coordination, usage-accounting and learning-maintenance guides.

| Trigger | Load | Skip unless |
| ------- | ---- | ----------- |
| External evidence; comparing external options | [Research](AGENTS.research.md) core | |
| Research for a paper or manuscript | [paper documentation](AGENTS.research-paper.md) | The manuscript scope applies |
| Incorrect behavior or incidents | [Debugging](AGENTS.debugging.md) | |
| Datasets, statistical claims, numerical analysis | [Data analysis](AGENTS.data-analysis.md) | |
| Architecture, interface migrations, design decisions | [Architecture](AGENTS.architecture.md) | |
| Threats and vulnerabilities | [Security](AGENTS.security.md), from [scope and threat model](AGENTS.security.md#scope-and-threat-model) | The ceiling section is root only |
| Interactive journeys | [Browser verification](AGENTS.browser.md) | |
| Actual images, audio or video | [Vision](AGENTS.vision.md), [Audio](AGENTS.audio.md), [Video](AGENTS.video.md) | Its capability-ceiling section is root only |
| Changing code | [coding standards: apply these rules](../guides/coding-standards.md#apply-these-rules) | |
| Implementation or refactor deliverables | [documentation alignment](../guides/coding-standards.md#documentation-alignment) | |
| Writing tests or finishing code work | [validation and completion](../guides/coding-standards.md#validation-and-completion) | |
| Structure and design of non-trivial code | [pattern guides](../guides/patterns/README.md); [language defaults](../guides/coding-conventions.md#language-defaults) | The coding-standards loading rule names it |
| Running checks or reporting results | [shared validation rules](../guides/validation.md#shared-validation-rules) | |
| Builds, tests or lints the project's CI covers | [CI-first checks](../guides/validation.md#ci-first-checks); with parallel workers [parallel CI](../guides/validation.md#parallel-ci) | |
| Extensive hardware tests | [shared hardware tests](../guides/validation.md#shared-hardware-tests) | Shared hardware is involved |
| Edits and commits | [Git usage](../guides/git-usage.md): [preflight](../guides/git-usage.md#scope-and-preflight), [branches and commits](../guides/git-usage.md#branches-and-commits), [commit before ending work](../guides/git-usage.md#commit-before-ending-work) | |
| Working in an assigned worktree | [worker boundary](../guides/git-worktrees.md#worker-boundary), [handoff gate](../guides/git-worktrees.md#handoff-gate-and-recovery) | Only those two sections |
| Builds writing compiler or bundler output | [build output](../guides/build-output.md) | |
| Pushing | [starting-on-main authorization](../guides/git-publication.md#starting-on-main-authorization) | Assigned, or that authorization applies |
| GitHub Actions workflows | [GitHub Actions](../guides/github-actions.md) | |
| Local Actions rehearsal | [act rehearsal](../guides/github-actions-local.md) | Assigned |
| Application containers or Compose services | [container usage](../guides/container-usage.md) | |
| Configuration or secrets | [environment configuration](../guides/environment-configuration.md) | |
| Stalls, missing inputs or limits | [stalls and recovery](../guides/subagent-recovery.md#stalls-and-recovery) | |
| Host tool names | Only the sub-section of the running host's [host adapters](../guides/host-adapters.md#claude-code) section that the brief names (for Claude Code, per [CLAUDE.md](../CLAUDE.md)) | The brief names a host control |
| Lessons | Only those root supplies | |
