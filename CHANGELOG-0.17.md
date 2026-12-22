# Changelog 0.17.0

Earlier releases appear in [CHANGELOG-0.16.md](CHANGELOG-0.16.md).

### 0.17.0

Release date: 2026-12-22

#### Added

- DCT-ENVELOPE. Imperium MCP sessions can use an operator-approved, single-use permission reference when the connected host supports it. The local CLI displays the full scope and project path for confirmation before creating a reference. Ordinary permission checks still apply.
- DCT-LANES/S4. Simulated Imperium routing coverage now exercises post-I5 Ratio harness selection and hosted fallback when local prerequisites are unavailable.

#### Fixed

- DCT-OVERRIDES/O5. The Claude writer cap releases a foreground Agent reservation when its exact structured completion result confirms the writer identity. After a stopped native writer is recorded, native sends must name its exact ID. If a fallback-completed writer resumes, its slot remains counted until an owner verifies it has stopped and releases the current reservation. Pause parent-session dispatches and sends through verification and release. Keep the reservation occupied when that pause cannot be maintained.

### 0.17.1 (unreleased)

#### Added

- DCT-PURSUE, Pursue operations:
  - Import a private historical ledger batch on explicit request. Imported decisions stay inactive, and repeating the import appends zero entries.
  - Collect a session's goal evidence, pull request status, worker activity and hardware leases into a snapshot. The portable check-in command reads the saved facts and shows their ages.
  - Check-ins can read root-supplied worker and pull request facts and suggest assignments from a pinned plan, subject to current capacity, write reservations and owner decisions.
  - Check-ins show the GitHub workflow backlog from saved observations and offer owner-reviewed queue and local-check proposals when current evidence permits.
  - An opt-in [worker policy guard](skills/pursue/policy.md) for Claude checks the active ledger rules before the writer cap reserves a slot. It is off by default. The pack has no live producer for the evidence it reads, so enabling it without an owner or host that supplies that evidence denies the affected launches.
- DCT-ORIGWF/12. A `security-assess` workflow. Mode `review` models the threat, traces one auditor per surface, verifies each finding for reachability and exploitability and reports coverage and what was not run. Mode `vet-tooling` gives each plugin, hook, MCP server or skill a verdict with evidence locators, with critic confirmation of every verdict that blocks or conditions enabling. Component text is treated as data and nothing is installed or enabled. See [security assessment](skills/security-assessment/SKILL.md).
- Hosted CI compares the exact paths in all four host packages with the reviewed release inventory and reports missing or unexpected paths.
- New rules:
  - Pull request text and commit messages go through standard input or a task-named file, and every body is read back (#137).
  - The owner or a project can switch on local pull request checks for slow or unavailable hosted CI.
  - Root lists the workflow runs for the exact head before a merge.
  - `exa-swarm`, `exa` and `peta` are tier-3 swarm words, run at the host's maximum.

#### Changed

- Pull requests into a release train, security-boundary ones included, run only the cheap checks; the train pull request runs the full suites on every required system. Security pull requests keep their attack-first critic review and hand-merge, and still need the full suites when they go straight to an integration branch or `main`. This repository's Docs workflow runs `release/**` pull requests on Ubuntu only and everything else on all three systems, and ends in a `gate` job.
- Local checks and measurements are allowed for private repositories and for checks that need hardware hosted runners lack, such as a GPU, under a recorded reason, the narrowest command and a hardware lock lease. They never cover downloads, training or paid services.
- Each pull request keeps one implementer and one independent critic, with a dedicated implementer for train-wide fixes and explicit handoffs when the workflow cannot resume workers.
- A selected personality's voice now runs through the body of a report, with remarks tied to the facts reported; the limits on warnings, deliverables and subagents are unchanged. The Niccolò Machiavelli, Hattori Hanzo and Marcus Aurelius profiles keep their full text, and the root startup budget rises from 24,400 to 25,450 characters.
- The plan tool knows the Imperium-AI repository as Imperium-App. The `ai` short name maps to it, and plans that use the old name are read without losing or duplicating references.

#### Fixed

- The context expiry sweep no longer skips the scopes it has already claimed when the claim is slow. Work per capture stays bounded by the count of claimed scopes, not by elapsed time (#131).
- The plan tool's writer lock survives a crashed takeover: a leftover recovery guard or an empty lock from a dead process is recovered once it is stale, and a guard whose owner is alive is never removed. The scripts index and the implementation-planning skill now name the plan tool's path (#97).
