# Changelog 0.6.0 to 0.8.0

### 0.8.0 (unreleased)

- DCT-GUIDE2WF/5, `implement-node` close stage and minimum models. `close: true` adds a documenter (PR title and body, docs touched or no-impact reason) and a scout (lesson candidates) after the critic loop; it is skipped at tier 1 unless `agentBudget` is raised, writes nothing to `learning/`, and leaves traces without `close` unchanged. Every `agent()` call in `implement-node` now sets an explicit model: scout and verifier on haiku, implementer, fixer and documenter on `model`, critic on `criticModel`, both defaulting to haiku (an omitted model inherits root's); `swarm-roadmap` threads `model` and `criticModel` through.
- DCT-GUIDE2WF/2, `fix-round` workflow script. Classifies a failing check (flake, infra, real), routes a real failure or a merge conflict to one implementer in the PR worktree, gates the fix diff with a critic (CI fix round checklist) until converged, and returns the reviewed commit; never pushes, reruns, writes the flake register or merges. Each stage sets its model at the minimum tier clamped by `ceiling`. Listed in `plugin.json`, the workflow scripts guide, the swarm table and the review-gates CI fix rounds section (script first, prose fallback).
- DCT-OVERRIDES/1, owner standing rules as general Doctrine. Merge: green required CI plus a converged critic gate on that head is the user's merge approval. Agent pool: keep it at its cap while ready work exists (waiting on CI holds no slot), and by default one code-writing leaf per repository (read-only leaves do not count; the user can override). Local models: GPU and VRAM leases acquired before and released after each local agent, in the user's designated environment, and root vets and answers each permission request itself within the brief's envelope. Acceptance and the leaf entrance: every claimed file must be in the reported commit (`git show --stat`). Release autonomy for 0.x.y bumps and tags (never 1.0, deploys, production or registry publishes, or launches without the user). Open PRs land before new feature work. Security relaxations are told to the user with a veto. Result-first errors and fail-closed guards in coding conventions.
- New guides: [native OS CI](skills/ci-and-hardware/native-os-ci.md) (one green leg per OS job family into the integration branch, every OS leg for security-boundary changes with a recorded fallback, the full matrix for release merges and tags) and [UI design](skills/coding/ui-design.md) (type scale, tokens and WCAG AA contrast, light, dark and forced colours, states, density, motion, keyboard and screen readers, consistency, screenshot review), linked from coding and browser verification.

### 0.7.1

- DCT-LOCKFIX: leaves never hold one hardware lease while waiting on another, treat a denial naming their own agent as holding the lease (release or run inside it, never wait), and on a queue from another holder wait with a bounded timeout, then report the run unverified and rely on CI. Text only: the hardware-lock mod is unchanged; its build and test classification and re-entrancy fix are tracked upstream.

### 0.7.0

- Report inbox: a leaf writes its full report to `<task-id>.r<N>.md` in the session's inbox and hands back one pointer line (`RESULT <task> | <status> | <passed>/<total> pass | <file>[ | open: ...]`), so root's context gets about 200 bytes per hand-back. The result gate checks the file (fail closed; a pointer that stays bad is recorded and marked INVALID, which root never accepts), a valid inline report is saved and swapped for its pointer, lesson capture reads the file, and `scripts/inbox.mjs` rolls up tasks, open items and changes since the last look.

### 0.6.0

- Innovator agent `doctrine:innovator`: invents approaches beyond the obvious options, tiers every idea Strong, Medium or Weak, and hands them to a critic.
