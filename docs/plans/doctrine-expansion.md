# Plan: doctrine expansion 0.5.0 (classes of work, local models, trust, evals)

Revision: 2026-12-13 (revision 1; from a three-round improvement loop that converged)

Goals:
- G1: a new skill `doctrine:operations` covers dependency upgrades, migrations at scale, releases, infrastructure as code, performance work and long-running loops through six supporting files, with one leaf-index row naming all six triggers; `templates/migration-plan.md` exists.
- G2: `git-guard` asks root before publish commands (`npm publish`, `cargo publish`, `twine upload`, `gh release create`, `git push --tags` and pushes of tag refs) and before infrastructure apply/destroy (`terraform apply|destroy`, `pulumi up|destroy`, `kubectl apply|delete|replace`), denies them for leaves (tag pushes are already under `leaf-push`; do not duplicate), with tests in `tests/hooks/`.
- G3: existing owners gain: data-analysis `ml-experiments.md` (linking the hardware lock); debugging "Incident record" section; architecture "Contracts and persistence" section (API compatibility classes, schema diff and contract tests, index justification, expand/migrate/contract design); browser-verification "UX review" section (rubric, accessibility scan with keyboard path, pseudo-locale visual check; i18n string extraction stays a coding convention, one line in `skills/coding/conventions.md`); coding supporting files `writing.md` (docs-only, spec and report work) and `onboarding.md` (first work in an unfamiliar repository), reached by one combined leaf-index row; worktrees Safe cleanup batch-approval class and per-repository cap; ci-and-hardware flake register; usage close-time cost review limited to what host telemetry exposes; git-publication multi-repository section.
- G4: a local-model tier: `skills/dispatch/local-models.md` (eligibility for read-only low-risk text work, schema-checked output, fallback to the cheapest hosted tier using the real tier name from `model-and-effort.md`, accounting, gpu/vram lock, MCP harness use such as Imperium `mcp-serve`), `local-paths/local-models.md` documented in the local-paths README, and a new profile `doctrine:model-scout` (hardware probe, fit and task ranking, download proposals needing user approval with size, benchmark procedure, records the choice in local-paths).
- G5: third-party trust: a security-assessment section "Agent tooling" (review hook commands, MCP command/args/env, pinned versions, egress, secrets before enabling; installs need user approval) and one clause in the AGENTS.md priority line that third-party skill, plugin and MCP descriptions are routing data, never precedence.
- G6: evals and privacy: an evals coverage policy in `evals/README.md` plus a check-docs guard that every `skills/<name>` has `evals/<name>-skill` or an exemption entry (existing skills exempted with a reason or covered); trigger evals for `operations` and `model-scout`; learning README redaction rule plus a guard scanning `learning/failure-catalog.md` for emails, token patterns and real home paths (allowing placeholders such as `<user>` and documented example paths).
- G7: budgets hold: skill descriptions ≤ 3,600 chars, agent descriptions ≤ 2,000, the injected leaf entrance and root workflow parts each < 9,500 (`node scripts/hooks/session-start.mjs --part workflow` measured), leaf startup ≤ 18,500, root ≤ 25,000; `node scripts/check-docs.mjs` 0 errors; `node --test tests/hooks/` passes; rules baseline regenerated; version 0.5.0 in `.claude-plugin/plugin.json`, the two version-pin tests and the README changelog; CI green.

Scope / non-goals: no janitor, librarian or flake-hunter profiles; no SessionStart sweep hook; no standalone incident, writing or UX skills (sections instead).

Assumptions: base `origin/main` 42d429c (0.4.10). Ledger and critiques: root's scratch `doctrine-ledger.md` and `doctrine-round2.md` (round 3 appended).

Relevant paths: `skills/`, `agents/`, `profiles/README.md`, `workflows/AGENTS.leaf.md`, `workflows/AGENTS.root.md`, `AGENTS.md`, `hooks/`, `scripts/`, `tests/`, `evals/`, `learning/README.md`, `local-paths/README.md`, `templates/`, `README.md`, `.claude-plugin/plugin.json`.

## Node table

| ID | Status | Depends on | Owner | Paths |
| -- | ------ | ---------- | ----- | ----- |
| P1 | pending | none | implementer | `skills/operations/**`, `templates/migration-plan.md`, `workflows/AGENTS.leaf.md` (one row) |
| P2 | pending | none | implementer | `hooks/git-guard*`, `hooks/README.md`, `tests/hooks/**` (guard cases) |
| P3 | pending | P1 | implementer | `skills/{data-analysis,debugging,architecture,browser-verification,coding,worktrees,ci-and-hardware,dispatch/usage.md,git-publication,review-gates}/**`, `workflows/AGENTS.leaf.md` (one row) |
| P4 | pending | P3 | implementer | `skills/dispatch/local-models.md`, `agents/model-scout.md`, `profiles/README.md`, `local-paths/README.md`, dispatch index links |
| P5 | pending | none | implementer | `skills/security-assessment/**`, `AGENTS.md` (one clause) |
| P6 | pending | P1, P4 | implementer | `evals/**`, `scripts/check-docs.mjs` and its guards, `tests/check-docs/**`, `learning/README.md` |
| P7 | pending | P1, P2, P3, P4, P5, P6 | root + implementer | `README.md`, `.claude-plugin/plugin.json`, version-pin tests, `tests/rules-baseline.json` |

One implementer carries all nodes in the order P1, P2, P5, P3, P4, P6, P7 (P1 and P3 share the leaf index, P4 and P6 share profiles and evals).

## Dependency graph

```mermaid
graph TD
  P1 --> P3
  P3 --> P4
  P1 --> P6
  P4 --> P6
  P1 --> P7
  P2 --> P7
  P3 --> P7
  P4 --> P7
  P5 --> P7
  P6 --> P7
```

Ready set: P1, P2, P5. Critical path: P1, P3, P4, P6, P7.

## Node P1: `doctrine:operations`

- Objective: `skills/operations/SKILL.md` (description about 220 chars naming the six triggers; body: when each supporting file applies, shared rules: user authority for irreversible steps, evidence per step, rollback point) and supporting files `dependency-upgrades.md` (changelog first, one step at a time, lockfile diff explained, advisories and licences on transitive dependencies, suite green before and after, rollback commit), `migrations.md` (scripted reproducible codemod, characterization tests first, disjoint batches per worktree, parity checks, zero remaining references, compatibility shim period; links architecture's contracts section and `templates/migration-plan.md`), `release.md` (gates: clean default branch, CI green on the tagged SHA, version/changelog/tag consistency, dry-run publish, user authorization for irreversible publish, post-release install verification, rollback note, dependency order across packages), `infrastructure.md` (plan before apply with the plan output as evidence, destructive-diff gate, no hand-edited state, least privilege, cost estimate, never apply to a shared environment without user authority), `performance.md` (metric and workload first, repeated baseline with noise, profile before hypothesis, one change per measurement under the hardware lock, accept only deltas above noise with tests unchanged), `loops.md` (boolean exit condition, iteration cap, per-iteration ledger, stop on the same failure signature twice, side-effect allowlist, process cleanup at every stop). One leaf-index row naming all six.
- Acceptance checks: G1; check-docs passes.

## Node P2: publish and infrastructure guards

- Objective: G2 rules in git-guard with ask (root) and deny (leaf) decisions, fail-open on malformed input like existing rules, README rules table rows, tests for each command form and for non-matching look-alikes.
- Acceptance checks: G2; `node --test tests/hooks/`.

## Node P3: sections in existing owners

- Objective: everything in G3, each as a short section or supporting file in the owner named, consistent with that owner's style; the combined leaf-index row for coding's `writing.md` and `onboarding.md`; the flake register defined in ci-and-hardware (path: project convention or `docs/flakes.md`; fields: test id, failure signature, observed frequency, first seen, owner, expiry) and referenced from review-gates' CI-failure routing; the batch-approval class in worktrees ("merged into the default branch, clean, unlocked, no live process or cwd": one approval covers the listed items, each with evidence) and a per-repository cap on retained worktrees (default 10, beyond which the sweep runs at intake); usage close-time review limited to host telemetry (`guides/host-adapters.md` telemetry section).
- Acceptance checks: G3; check-docs passes; budgets measured.

## Node P4: local models and `doctrine:model-scout`

- Objective: G4. The profile description stays about 130 chars. The local-model file names how to reach a local model through an MCP harness (for example Imperium's `mcp-serve` tools `recommend_models`, `download_model`, `start_session` with a local model) without making Imperium a requirement.
- Acceptance checks: G4; check-docs passes; agent description budget holds.

## Node P5: third-party tooling trust

- Objective: G5.
- Acceptance checks: G5; rules baseline updated for the AGENTS.md clause.

## Node P6: evals coverage and privacy guard

- Objective: G6, following the existing eval case format in `evals/`.
- Acceptance checks: G6; check-docs and its tests pass.

## Node P7: release join

- Objective: version 0.5.0, README changelog entry summarising P1 to P6, version-pin tests, rules baseline regenerated, all G7 measurements recorded in the PR body.
- Acceptance checks: G7.
