# Changelog 0.6.0 to 0.8.2

### 0.8.2 (unreleased)

- DCT-COVERAGE/slice-g, backlog evals. Trigger cases for the nine shared skills that had none (`architecture`, `browser-verification`, `ci-and-hardware`, `containers`, `data-analysis`, `github-actions`, `media-analysis`, `security-assessment`, `worktrees`) and three near-miss negatives (`containers`, `worktrees`, `security-assessment`); the exemption table drops to the four root-only skills. The eval README now requires every `*-skill` case to run in both host listing conditions (descriptions shown, and names only, where the SessionStart skills index carries the triggers), as the gate for the two-tier index. New `tests/check-docs/eval-cases.mjs` parses every case in CI. The cases were not run: the `claude` CLI on the build machine is not logged in (the T1 gate text is in the eval README) (the gate text for T1 is in the eval README), so the first run (and its cost) is still to be recorded.

### 0.8.1

- DCT-COVERAGE/slice-a, hygiene and budgets. `.gitattributes` forces LF for `*.md`, `*.mjs`, `*.json`, `*.toml`, `*.yml` and `*.sh`, so the docs checker's byte and character budgets no longer depend on `core.autocrlf` (a Windows checkout reported `hooks/README.md` and `react.md` over 16,000 bytes). Startup budgets raised by the planned after-state of the coverage slices: leaf 16,530 to 16,680 (it was full) and root 23,700 to 23,850; this slice itself changes no startup text (measured before and after: root 23,644, leaf 16,530). Role lines added to the five SKILL.md files without one and to `local-rehearsal.md` (the two failure catalogues stay without one: shared files link them and they link root-only files, so either role fails the role-link rule); the `browser-verification` eval exemption reason is corrected. [Operations performance](skills/operations/performance.md) gains a profiling procedure and links [coding performance](skills/coding/performance.md), which links it back. Contributor note: new core links are relative, never `${CLAUDE_PLUGIN_ROOT}`.

### 0.8.0 (unreleased)

- DCT-OVERRIDES/1, owner standing rules as general Doctrine. Merge: green required CI plus a converged critic gate on that head is the user's merge approval. Agent pool: keep it at its cap while ready work exists (waiting on CI holds no slot), and by default one code-writing leaf per repository (read-only leaves do not count; the user can override). Local models: GPU and VRAM leases acquired before and released after each local agent, in the user's designated environment, and root vets and answers each permission request itself within the brief's envelope. Acceptance and the leaf entrance: every claimed file must be in the reported commit (`git show --stat`). Release autonomy for 0.x.y bumps and tags (never 1.0, deploys, production or registry publishes, or launches without the user). Open PRs land before new feature work. Security relaxations are told to the user with a veto. Result-first errors and fail-closed guards in coding conventions.
- New guides: [native OS CI](skills/ci-and-hardware/native-os-ci.md) (one green leg per OS job family into the integration branch, every OS leg for security-boundary changes with a recorded fallback, the full matrix for release merges and tags) and [UI design](skills/coding/ui-design.md) (type scale, tokens and WCAG AA contrast, light, dark and forced colours, states, density, motion, keyboard and screen readers, consistency, screenshot review), linked from coding and browser verification.

### 0.7.1

- DCT-LOCKFIX: leaves never hold one hardware lease while waiting on another, treat a denial naming their own agent as holding the lease (release or run inside it, never wait), and on a queue from another holder wait with a bounded timeout, then report the run unverified and rely on CI. Text only: the hardware-lock mod is unchanged; its build and test classification and re-entrancy fix are tracked upstream.

### 0.7.0

- Report inbox: a leaf writes its full report to `<task-id>.r<N>.md` in the session's inbox and hands back one pointer line (`RESULT <task> | <status> | <passed>/<total> pass | <file>[ | open: ...]`), so root's context gets about 200 bytes per hand-back. The result gate checks the file (fail closed; a pointer that stays bad is recorded and marked INVALID, which root never accepts), a valid inline report is saved and swapped for its pointer, lesson capture reads the file, and `scripts/inbox.mjs` rolls up tasks, open items and changes since the last look.

### 0.6.0

- Innovator agent `doctrine:innovator`: invents approaches beyond the obvious options, tiers every idea Strong, Medium or Weak, and hands them to a critic.
