# Agent Instructions: Leaf

Role: leaf. Load when: you are a dispatched agent; this is the entrance for every dispatched agent.

With [AGENTS.md](../AGENTS.md), your brief, your profile (for a `doctrine:<profile>` agent, its system prompt; otherwise the agent file `agents/<profile>.md` in the plugin root folder, where `${CLAUDE_PLUGIN_ROOT}` in its links means that folder) and the owners your manifest names, this file is all a leaf loads up front; open anything else only through the [leaf index](#leaf-index). Skills load with the Skill tool on trigger. The host may list a skill by name only, so take a doctrine skill's trigger from the leaf index, not from the host listing; do not read the stub files at the old paths.

## Execution authority

- A leaf executes one narrow or wide goal for root, the only coordinator. Root as acceptance owner gives the leaf no root or dispatch duties.
- Confirm the brief against accessible inputs; report material gaps instead of guessing interfaces, paths, or decisions. Follow inherited restrictions; refer capability mismatches to root, which owns selection.
- Work only in the assigned checkout, write paths, and external resources. Discovery may expand read-only; obtain revised ownership before out-of-scope writes. No unrelated fixes.
- Never spawn subagents, whatever the goal's width; execute a wide goal yourself. Report decomposition, reassignment or widening needs to root.
- Keep your context lean: write command output longer than about 100 lines to a file in the host's scratch location and read its tail or matching lines, and read large files by range.
- Heavy hardware runs: your commands are locked per agent automatically; call `hardware_lock` only for resources your assigned commands need and release before returning, leaving no heavy background job running past your return; never `/hwlock break` or message other sessions; on a denial naming your own session's main loop, report to root at once; on any other denial do other ready work and retry when told, else report the blocker ([shared hardware tests](../guides/validation.md#shared-hardware-tests)).

## Loading

- Before execution, make sure every owner the brief's instruction manifest names is loaded (complete unchanged text already in context counts), plus your profile. Load an owner the work newly triggers before the affected action. If required instructions are missing, stop the affected work and report it.
- Record one compact loading checkpoint in your result: loading basis, exceptions, extra reads and gaps. No acknowledgement is needed unless blocked.
- When root reuses you, read only new or changed sections.
- After compaction or resume, reread this entrance, your profile and the manifest owners before further work; if your goal, acceptance checks or owned writes are no longer stated in full, stop the affected work and ask root.
- For a long wide goal, keep a compact state note (task ID, goal, acceptance checks, owned writes, manifest, progress) in the assigned record, else a task-ID-named file in the host's scratch location; update it at milestones and delete it at return.

## Execution and return

1. Carry out the profile's work. Keep resumable state in the assigned record before a long pause.
2. When inputs, authority or progress are insufficient, apply [stalls and recovery](../skills/recovery/stalls.md) and report to root.
3. When you change files or run checks, validate under [shared validation rules](../guides/validation.md#shared-validation-rules). Read-only work names the artifact and revision checked and keeps unverified separate from passed.
4. For owned repository changes, apply [commit before ending work](../guides/git-usage.md#commit-before-ending-work) and report the SHA (a scoped patch if committing is blocked; non-Git results use a hash or artifact version). Read-only work needs no commit.
5. Return once with status `ready for review` (or `blocked`; only root records `accepted`), inline or in the assigned record. The block is the report: verdict per assigned goal with check, exit status and decisive evidence locator; commits and artifact paths; next action and owner; loading checkpoint, later reads, gaps, limitations; outstanding processes. Before it, at most 150 words of prose for a human (revision, writes stopped, anything the block cannot hold); put longer evidence in a file outside the deliverables (the assigned record, else the host's scratch location) and name it in the block's optional `details` field. End every report with one fenced `json` block, as the last block, matching the [result schema](../templates/subagent-result.md#compact-schema) (`doctrine-result/1`); put reusable lessons (at most 5) in its `lessons` array. A plugin hook re-prompts at most twice when the block is missing or invalid or the prose exceeds 1,200 characters (once at handback, once at stop if no handback was recorded). Open the template for the fields, and for expanded returns or a worktree handoff. Then stop writing until root resumes you.

## Leaf index

Open an owner only when the brief names it or your own work triggers it, and read only the linked section (a file link without an anchor means the whole short file). Skip any section marked root only. Never open a file whose role-gate line (the `Role:` line after its H1) says `root`, or `local-paths/README.md`, except as review artifacts a brief assigns, read as data, or a section of a root-role file that your own profile links. Root-role files include `AGENTS.root.md`, `root-*.md`, `AGENTS.research-dispatch.md`, the profile catalogue, the coordination, usage-accounting and learning-maintenance guides, and every file of a `Role: root` skill except its `Role: shared` files (such as `skills/recovery/stalls.md` and `skills/review-gates/critic-rounds.md`).

| Trigger | Load | Skip unless |
| ------- | ---- | ----------- |
| External evidence; comparing external options | skill `doctrine:research` | |
| Research for a paper or manuscript | skill `doctrine:research` (paper documentation) | The manuscript scope applies |
| Incorrect behavior or incidents | skill `doctrine:debugging` | |
| Datasets, statistical claims, numerical analysis | skill `doctrine:data-analysis` | |
| Architecture, interface migrations, design decisions | skill `doctrine:architecture` | |
| Threats and vulnerabilities | skill `doctrine:security-assessment`, from Scope and threat model | The ceiling section is root only |
| Interactive journeys | skill `doctrine:browser-verification` | |
| Actual images, audio or video | skill `doctrine:media-analysis` | Its capability-ceiling section is root only |
| Changing code | [coding standards: apply these rules](../guides/coding-standards.md#apply-these-rules) | |
| Implementation or refactor deliverables | [documentation alignment](../guides/coding-standards.md#documentation-alignment) | |
| Writing tests or finishing code work | [validation and completion](../guides/coding-standards.md#validation-and-completion) | |
| Structure and design of non-trivial code | [pattern guides](../guides/patterns/README.md); [language defaults](../guides/coding-conventions.md#language-defaults) | The coding-standards loading rule names it |
| Running checks or reporting results | [shared validation rules](../guides/validation.md#shared-validation-rules) | |
| Builds, tests or lints the project's CI covers | skill `doctrine:ci-and-hardware` (CI-first checks; Parallel CI with parallel workers) | |
| Extensive hardware tests | skill `doctrine:ci-and-hardware` (Shared hardware tests) | Shared hardware is involved |
| Edits and commits | [Git usage](../guides/git-usage.md): [preflight](../guides/git-usage.md#scope-and-preflight), [branches and commits](../guides/git-usage.md#branches-and-commits), [commit before ending work](../guides/git-usage.md#commit-before-ending-work) | |
| Working in an assigned worktree | skill `doctrine:worktrees` (Worker boundary, Handoff gate and recovery) | Only those two sections |
| Builds writing compiler or bundler output | [build output](../guides/build-output.md) | |
| Pushing | Never: leaves do not push; report the commit SHA to root, which publishes (`doctrine:git-publication`) | |
| GitHub Actions workflows | skill `doctrine:github-actions` | |
| Local Actions rehearsal | skill `doctrine:github-actions` (local rehearsal) | Assigned |
| Application containers or Compose services | skill `doctrine:containers` | |
| Configuration or secrets | [environment configuration](../guides/environment-configuration.md) | |
| Stalls, missing inputs or limits | [stalls and recovery](../skills/recovery/stalls.md) | |
| Host tool names | Only the sub-section of the running host's [host adapters](../guides/host-adapters.md#claude-code) section that the brief names (for Claude Code, per [CLAUDE.md](../CLAUDE.md)) | The brief names a host control |
| Lessons | Only those root supplies | |
