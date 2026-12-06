# Plan: Claude-native modernization

Revision: 2026-12-06, base a1c588c (last updated)

Goals (each verified at the join, N9):
- G1 Enforcement hooks: the repo ships a Claude Code plugin (`.claude-plugin/plugin.json`, `hooks/hooks.json`, Node scripts, no dependencies) whose `PreToolUse` hooks deny force-push, history rewrite of pushed branches, `--no-verify`, and, inside subagents only, `git push` and `Agent` spawns. Verify: `node --test` over hook fixtures (deny cases exit 2 or return a deny decision; allow cases pass).
- G2 Delegation: `workflows/root-delegation.md` no longer delegates everything; it states when root works directly (small or cohesive single-writer work) and when to delegate (independent parallel nodes, breadth research, clean-context review, protecting root context), with the critic gates kept. Verify: reading; no rule elsewhere still says "delegate all".
- G3 Dynamic agent pool: `workflows/root-dispatch.md#agent-pool` has no plan-name table; the cap scales with live usage headroom, holds back enough headroom for running leaves to finish, and an explicit user cap still wins. Verify: reading; `grep -n "Max Nx\|Ultra" workflows/root-dispatch.md` empty.
- G4 Skills: the procedures chosen in N1 are plugin skills (`skills/<name>/SKILL.md`, valid frontmatter, under 500 lines) and the root and leaf indexes point to them instead of the old files. Verify: N7 checker passes its SKILL.md rules; index links resolve.
- G5 Claude only: Codex support is removed. Verify: `grep -rli codex --exclude-dir=personalities .` returns nothing outside this plan.
- G6 Repo CI: `.github/workflows/docs.yml` runs `node scripts/check-docs.mjs` (relative links and anchors, `Role:` line format, per-file byte budget, SKILL.md frontmatter), which exits 0 locally; `evals/` holds at least 3 `claude plugin eval` cases, run locally, not in CI. Verify: the command exits 0; a seeded broken link makes it exit non-zero.
- G7 Structured results: leaves end with a fenced JSON result block defined in `templates/subagent-result.md`; a `SubagentStop` hook blocks a leaf stop whose last message lacks a valid block. Verify: hook fixtures for valid, missing and malformed blocks.
- G8 Lessons: the result block's `lessons` entries are appended by the hook to a user-local candidates file; `learning/README.md` describes triage into the catalog and use of Claude Code auto memory for per-user lessons. Verify: fixture test writes the candidate file; reading.
- G9 Personality root-only: no file a leaf loads (`AGENTS.md`, `CLAUDE.md`, `workflows/AGENTS.leaf.md`, `~/.claude/CLAUDE.md`) carries personality text or the `Personality:` line; the selection is read from a user-local file and injected into the main session only by a `SessionStart` hook. Verify: grep; hook fixture; N1's evidence that SessionStart does not fire for subagents.
- G10 Everything committed on `main`, reviewed, and pushed to `origin/main`.

Scope / non-goals:
- In scope: this repository, plus moving the `Personality:` line out of `~/.claude/CLAUDE.md` (user-requested outcome, reported at close).
- Not in scope: fixed per-profile agent definitions. The user rejected them: root keeps choosing role, model and effort per dispatch. Profiles stay prose.
- Not in scope: changing the Hit The Ground Running, Hardware Lock or The Crew mods; installing the plugin into the user's settings (root asks the user at close).

Assumptions: Claude Code 2.1.309 on Windows, Node 24 and Python 3.13 available, Git Bash present; plugins are installed from GitHub marketplaces, like the user's other mods.

Relevant paths: `AGENTS.md`, `CLAUDE.md`, `README.md`, `workflows/`, `guides/`, `templates/`, `learning/`, `personalities/`, `local-paths/` (gitignored, per-user).

Related docs: R1/R2 audit (session report, 2026-12-06): Claude Code docs on sub-agents, hooks, skills, memory, best practices, plugin evals. Where this plan and an existing owner disagree, this plan wins until the owner is updated by its node.

## Node table

| ID | Status | Depends on | Owner | Paths |
| -- | ------ | ---------- | ----- | ----- |
| N1 | pending | none | leaf (architect, read-only) | none; returns a decision record |
| N2 | pending | none | leaf | `workflows/root-delegation.md`, `workflows/root-dispatch.md`, `guides/host-adapters.md` (Telemetry and usage only), `local-paths/` docs references |
| N3 | pending | N1 | leaf | `.claude-plugin/`, `hooks/`, `scripts/hooks/`, `tests/hooks/` |
| N4 | pending | N1 | leaf | `templates/subagent-result*.md`, `workflows/AGENTS.leaf.md` (execution and return only), `learning/README.md`, `templates/failure-entry.md` |
| N5 | pending | N2 | leaf | Codex text in `guides/host-adapters.md`, `README.md`, `workflows/AGENTS.root.md`, `AGENTS.md`, `CLAUDE.md`; personality text in `AGENTS.md`, `CLAUDE.md`, `personalities/README.md` |
| N6 | pending | N1 | leaf | `scripts/check-docs.mjs`, `.github/workflows/docs.yml`, `evals/` |
| N7 | pending | N1, N3, N4, N5 | leaf | `skills/`, the procedure files N1 selects, `workflows/AGENTS.root.md`, `workflows/AGENTS.leaf.md` (indexes) |
| N8 | pending | N3, N4, N5, N6, N7 | root | join: integration, full checker and hook tests, `~/.claude/CLAUDE.md` personality line |
| N9 | pending | N8 | root | implementation gate critic, push |

Status: `pending | in progress | done | blocked` (blocked with reason).

## Dependency graph

```mermaid
graph TD
  N1 --> N3
  N1 --> N4
  N1 --> N6
  N1 --> N7
  N2 --> N5
  N3 --> N7
  N4 --> N7
  N5 --> N7
  N3 --> N8
  N4 --> N8
  N5 --> N8
  N6 --> N8
  N7 --> N8
  N8 --> N9
```

Ready set: N1, N2.
Critical path: N1 → N3 → N7 → N8 → N9 (and N2 → N5 → N7).

## Node N1: Host verification and design record
- Objective: verify against current Claude Code docs (code.claude.com) and the local install (2.1.309), then decide and return:
  - (a) Hook input fields that tell a subagent call from the main session (`agent_id`, `agent_type` or similar) for `PreToolUse` and `SubagentStop`. Also how a hook denies (exit code 2 vs JSON `permissionDecision`) and whether `SubagentStop` can block with feedback.
  - (b) Whether `SessionStart` fires for subagents, and how a plugin hook injects context.
  - (c) Plugin layout for hooks plus skills, and how a single repo acts as its own marketplace (`.claude-plugin/marketplace.json`); `${CLAUDE_PLUGIN_ROOT}` usage; Windows command form.
  - (d) Whether plugin skills are available to subagents via the Skill tool, and whether skills must keep host-neutral frontmatter.
  - (e) Which procedures become skills (candidates: worktrees, publication, review gates, planning, recovery, the domain workflows such as research, debugging, security, browser, vision, audio, video, architecture, data analysis, plus shared hardware tests) and which stay always-loaded entrance or index text. Give the target skill names and descriptions.
  - (f) The JSON result-block schema (fields at least `task_id`, `status`, `verdicts[{goal, pass, evidence}]`, `commits`, `paths`, `next_action`, `lessons[]`) and the user-local paths for lesson candidates and the personality selection (under `local-paths/` or the plugin data dir).
  - (g) `claude plugin eval` case format.
- Edge notes: none.
- Acceptance checks: each of (a)–(g) has a decision with a source URL or a local command result; unverifiable items are marked with a fallback.
- Outcome:
- Handoff notes:

## Node N2: Delegation policy and dynamic agent pool
- Objective: rewrite the delegation default (G2) and the agent-pool cap (G3). Pool rules:
  - The cap comes from live usage telemetry: the binding window's remaining headroom and time to reset.
  - It runs at full speed while headroom is plentiful and tapers as headroom shrinks.
  - New spawns hold back a reserve sized so every running leaf can finish its assignment.
  - With no telemetry, use a small default.
  - An explicit user cap wins.
  - The usage-gate mod still enforces the floor.
  - Remove the plan-name table and plan-specific host facts.
- Edge notes: none.
- Acceptance checks: G2 and G3 verifications; links resolve.
- Outcome:
- Handoff notes: keep the `##` anchors `#agent-pool`, `#budgets-and-scheduling`, `#delegation-default`.

## Node N3: Plugin and enforcement hooks
- Objective: create the plugin and marketplace manifests and the hooks for G1, G7 (SubagentStop result check), G8 (lesson capture) and G9 (SessionStart personality injection, main session only), each with `node --test` fixtures.
- Edge notes: consumes N1 (a)–(c), (f).
- Acceptance checks: G1, G7, G8 and G9 hook fixtures pass; the plugin validates (`claude plugin validate` if available, else the documented schema).
- Outcome:
- Handoff notes:

## Node N4: Structured result template and lesson flow
- Objective: define the JSON result block in the result templates and the leaf return duties, and rewrite `learning/README.md` for candidate capture, triage and auto memory.
- Edge notes: consumes N1 (f); must match the schema N3's hook validates.
- Acceptance checks: G7 and G8 text checks; the example block in the template parses as JSON and passes N3's validator.
- Outcome:
- Handoff notes:

## Node N5: Claude-only and personality cleanup
- Objective: remove Codex support (G5) and remove personality text from leaf-loaded files (G9), pointing root to the hook-injected selection and `personalities/README.md`.
- Edge notes: after N2, because both touch `guides/host-adapters.md`.
- Acceptance checks: G5 grep; G9 grep over repo files.
- Outcome:
- Handoff notes:

## Node N6: Repo CI and evals
- Objective: build the docs checker, the CI workflow and the eval cases (G6). The checker must accept SKILL.md files and the plugin layout from N1.
- Edge notes: consumes N1 (c), (e), (g).
- Acceptance checks: G6; it runs green on the current tree, or lists pre-existing failures for root.
- Outcome:
- Handoff notes:

## Node N7: Skills conversion
- Objective: move the procedures N1 selected into `skills/<name>/SKILL.md`, delete or stub the old files, and rewrite the owner and leaf indexes to point at skills (G4).
- Edge notes: consumes N1 (d), (e); the plugin manifest from N3; result-duty text from N4; post-Codex text from N5.
- Acceptance checks: G4; the N6 checker exits 0.
- Outcome:
- Handoff notes:

## Node N8: Join
- Objective: root integrates all branches, runs the checker and hook tests, and moves the `Personality:` line from `~/.claude/CLAUDE.md` to the user-local selection file.
- Edge notes: consumes all node outputs.
- Acceptance checks: G1–G9 verifications on the integrated tree.
- Outcome:
- Handoff notes:

## Node N9: Review and publish
- Objective: run the implementation-gate critic, triage its findings, push `main`, and ask the user to install the plugin.
- Edge notes: consumes the integrated revision from N8.
- Acceptance checks: G10; critic converged.
- Outcome:
- Handoff notes:
