# Plan: Claude-native modernization

Revision: 2026-12-06, rev 4: N1 decisions recorded, N7 refined, repository renamed to Imperium-Doctrine (base a1c588c) (last updated)

Goals (each verified at N8 on the integrated tree, live checks at N9):
- G1 Enforcement hooks: the repo ships a Claude Code plugin (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/hooks.json`, Node scripts, no dependencies). Its `PreToolUse` hooks deny force-push, `--no-verify`, and, inside workflow subagents only, `git push` and `Agent` spawns. Bash-pattern guards are best-effort and documented as such. Verify: `node --test tests/hooks` passes N1's fixture coverage matrix, with deny cases denying, allow cases passing, and root calls never denied by the leaf-only rules.
- G2 Delegation: `workflows/root-delegation.md` states when root works directly (small or cohesive single-writer work) and when to delegate (independent parallel nodes, breadth research, clean-context review, protecting root context). The critic gates stay. Verify: `grep -rniE "delegate all|delegates substantive|delegate resolution|even when small" workflows guides templates` returns nothing, and N2's outcome lists every rewritten rule location.
- G3 Dynamic agent pool: `workflows/root-dispatch.md#agent-pool` has no plan-name table. The cap scales with live usage headroom from the telemetry N1(h) identifies, holds back headroom so running leaves can finish, and an explicit user cap still wins. A worked table of headroom against cap is included. Verify: `grep -nE "Max Nx|Ultra" workflows/root-dispatch.md` returns nothing; the worked table's rows match the stated formula.
- G4 Skills: the procedures chosen in N1(e) are plugin skills (`skills/<name>/SKILL.md`, valid frontmatter, under 500 lines). The root and leaf indexes point to them. Verify: the N6 checker passes, including its SKILL.md rules.
- G5 Claude only: Codex support is removed. Verify: `grep -rli codex --exclude-dir=.git --exclude-dir=personalities .` lists only this plan.
- G6 Repo CI: `.github/workflows/docs.yml` runs `node scripts/check-docs.mjs`, which checks relative links and anchors, the `Role:` line format, per-file byte budgets and SKILL.md frontmatter. Verify: it exits 0 on the integrated tree, and its seeded broken-link fixture makes it exit non-zero.
- G7 Structured results: leaves end with a fenced JSON result block matching the JSON Schema from N1(f). A `SubagentStop` hook scoped to workflow leaves blocks a stop that lacks a valid block. It honors `stop_hook_active`, caps blocks at N1's limit, then allows, and fails open on malformed input. Verify: fixtures for valid, missing, malformed, non-leaf, loop-guard and bad-input cases; the template example validates against the schema (cross-check at N8).
- G8 Lessons: the hook appends the result's `lessons` entries to the user-local candidate file from N1(f). `learning/README.md` describes triage into the catalog and Claude Code auto memory for per-user lessons. Verify: a fixture writes the candidate file; `learning/README.md` names the path and the triage step.
- G9 Personality root-only: no file a leaf loads (`AGENTS.md`, `CLAUDE.md`, `workflows/AGENTS.leaf.md`, `~/.claude/CLAUDE.md`) carries personality text or the `Personality:` line. A main-session-only `SessionStart` design from N1(b) injects the selection, read from a user-local file. Verify: grep, hook fixtures, and a live check at N9 (main session gets the personality, a spawned leaf does not).
- G10 Everything is committed on `main`, reviewed, pushed to `origin/main`, and live-verified after the user installs the plugin.

Scope / non-goals:
- In scope: this repository. Also in scope: moving the `Personality:` line out of `~/.claude/CLAUDE.md` after the plugin is installed (N9). The user requested that outcome, and it is reported at close.
- Not in scope: fixed per-profile agent definitions. The user rejected them; root keeps choosing role, model and effort per dispatch, and profiles stay prose.
- Not in scope: hook enforcement beyond G1's git guards and the leaf push/spawn rules. Process cleanup stays prose, and hardware locking is already the Hardware Lock mod.
- Not in scope: changing the Hit The Ground Running, Hardware Lock or The Crew mods. Installing the plugin is the user's action at N9.

Assumptions: Claude Code 2.1.309 on Windows; Node 24 and Python 3.13 available; Git Bash present. Plugins are installed from GitHub marketplaces, like the user's other mods.

Relevant paths: `AGENTS.md`, `CLAUDE.md`, `README.md`, `workflows/`, `guides/`, `templates/`, `learning/`, `personalities/`. `local-paths/` is gitignored and per-user; it is never committed.

Related docs: the R1/R2 audit (session report, 2026-12-06), and the Claude Code docs on sub-agents, hooks, skills, memory, best practices and plugin evals. Where this plan and an existing owner disagree, this plan wins until that owner is updated by its node.

## Node table

| ID | Status | Depends on | Owner | Paths |
| -- | ------ | ---------- | ----- | ----- |
| N1 | done | none | leaf (architect, read-only) | none; returns a decision record |
| N2 | done | N1 | leaf | `workflows/root-delegation.md`, `workflows/root-dispatch.md`, `workflows/root-planning.md`, `workflows/root-review.md`, `workflows/AGENTS.root.md` (intake and dispatch rows only), `guides/subagent-coordination.md`, `guides/host-adapters.md` (Telemetry and usage only) |
| N3 | done | N1 | leaf | `.claude-plugin/`, `hooks/`, `scripts/hooks/`, `tests/hooks/` |
| N4 | done | N1 | leaf | `templates/subagent-result*.md`, `workflows/AGENTS.leaf.md` (execution and return only), `learning/README.md`, `templates/failure-entry.md` |
| N5 | done | N2 | leaf | `local-paths/README.md` (plan.md line format); Codex text in `guides/host-adapters.md`, `README.md`, `workflows/AGENTS.root.md`, `AGENTS.md`, `CLAUDE.md`; personality text in `AGENTS.md`, `CLAUDE.md`, `personalities/README.md` |
| N6 | done | N1 | leaf | `scripts/check-docs.mjs`, `tests/check-docs/`, `.github/workflows/docs.yml` |
| N7a | done | N2, N3, N4, N5, N6 | leaf | skills `worktrees`, `git-publication`; stubs `guides/git-worktrees.md`, `guides/git-publication.md` |
| N7b | done | N2, N3, N4, N5, N6 | leaf | skills `review-gates`, `implementation-planning`, `recovery`; stubs `workflows/root-review.md`, `workflows/root-planning.md`, `templates/staged-plan.md`, `workflows/root-recovery.md`, `guides/subagent-recovery.md` |
| N7c | done | N2, N3, N4, N5, N6 | leaf | skills `research`, `debugging`, `security-assessment`, `browser-verification`, `media-analysis`, `architecture`, `data-analysis`; stubs of the matching `workflows/AGENTS.*.md` |
| N7d | done | N2, N3, N4, N5, N6 | leaf | skills `ci-and-hardware`, `github-actions`, `containers`; stubs `guides/validation.md` (three sections), `guides/github-actions*.md`, `guides/container-usage.md` |
| N7z | done | N7a, N7b, N7c, N7d | leaf | `workflows/AGENTS.root.md`, `workflows/AGENTS.leaf.md` (index tables only) |
| N10 | done | N3, N7z | leaf | `evals/` |
| N8 | done | N3, N4, N5, N6, N7z, N10 | root | join: integration, checker, hook tests, schema cross-check, eval run |
| N11 | in progress | N8 | leaf | `scripts/hooks/session-start.mjs`, `scripts/hooks/lib/`, `tests/hooks/session-start*.test.mjs`, `.claude-plugin/plugin.json` (version, userConfig), `hooks/hooks.json`, `hooks/README.md`, `guides/host-adapters.md` (Loading) |
| N9 | in progress | N8, N11 | root | implementation-gate critic, push, user install, live checks, `~/.claude/CLAUDE.md` personality line |

Status: `pending | in progress | done | blocked` (blocked with reason).

## Dependency graph

```mermaid
graph TD
  N1 --> N2
  N1 --> N3
  N1 --> N4
  N1 --> N6
  N2 --> N5
  N2 --> N7a & N7b & N7c & N7d
  N3 --> N7a & N7b & N7c & N7d
  N4 --> N7a & N7b & N7c & N7d
  N5 --> N7a & N7b & N7c & N7d
  N6 --> N7a & N7b & N7c & N7d
  N7a & N7b & N7c & N7d --> N7z
  N3 --> N10
  N7z --> N10
  N3 --> N8
  N4 --> N8
  N5 --> N8
  N6 --> N8
  N7z --> N8
  N10 --> N8
  N8 --> N11
  N11 --> N9
```

Snapshot: ready set N2, N3, N4, N6.

Critical path: N2 → N5 → N7a..d → N7z → N10 → N8 → N9.

## Node N1: Host verification and design record
- Objective: verify against the current Claude Code docs and the local install (2.1.309), then decide and return:
  - (a) Subagent markers in hook input for `PreToolUse` and `SubagentStop`, and the deny mechanism. Fallback if no marker is reliable.
  - (b) Whether `SessionStart` fires for subagents, and how a plugin hook injects context. Main-session-only fallback.
  - (c) The plugin and marketplace layout, `${CLAUDE_PLUGIN_ROOT}`, and the Windows command form.
  - (d) Whether plugin skills are available to subagents.
  - (e) The skill groups. Each group gets the explicit disjoint files or sections it moves, a name and description, and the anchor or link updates it needs. Root-delegation and root-dispatch content is excluded.
  - (f) The result JSON Schema document and one valid example. The lesson-candidate and personality-selection paths. The SubagentStop gate scope, its loop guard and its block cap.
  - (g) The eval case format, and what an eval case needs from hooks and skills.
  - (h) The usage telemetry root can read, meaning headroom per window and time to reset, with its gaps.
  - The fixture coverage matrix for the git guards.
- Edge notes: none.
- Acceptance checks: each of (a) to (h) has a decision with a source URL or local command output. Unverifiable items carry a fallback.
- Outcome:
- Handoff notes: plan-gate round 1 added (h), the fallbacks, the schema document, the gate scope and the disjoint skill groups.

## Node N2: Delegation policy and dynamic agent pool
- Objective: rewrite the delegation default (G2) across every file that states it, and the agent-pool cap (G3).
  - Pool rules:
    - The cap comes from N1(h) telemetry: headroom and time to reset in the binding window.
    - The pool runs at full speed while headroom is plentiful and tapers as headroom shrinks.
    - New spawns hold back a reserve sized so running leaves can finish their assignments.
    - Without telemetry, the cap is a small default.
    - An explicit user cap wins. The usage-gate mod still enforces the floor.
  - Include a worked table of headroom against cap.
  - Remove the plan-name table and the plan-specific host facts.
- Edge notes: consumes N1(h).
- Acceptance checks: the G2 grep and G3 verification; links resolve.
- Outcome: 9f3cb3b, merged as 88ebf91. Rewritten rules at root-delegation.md#delegation-default, root-planning.md lines 8 and 10, root-review.md lines 39 and 45, AGENTS.root.md rows; the pool formula and worked table are in root-dispatch.md#agent-pool.
- Handoff notes: keep the `##` anchors `#agent-pool`, `#budgets-and-scheduling`, `#delegation-default` and `#implementation-planning`.

## Node N3: Plugin and enforcement hooks
- Objective: build the plugin and marketplace manifests, plus these hooks, each with `node --test` fixtures:
  - G1: the git guards and the leaf push and spawn denial.
  - G7: the SubagentStop result gate.
  - G8: lesson capture.
  - G9: main-session personality injection.
- Edge notes: consumes N1 (a)–(c) and (f). It implements against N1's schema document; the template cross-check happens at N8.
- Acceptance checks:
  - The G1, G7, G8 and G9 fixtures pass, including N1's matrix.
  - The plugin validates with `claude plugin validate` if that exists, else against the documented schema.
- Outcome:
- Handoff notes:

## Node N4: Structured result template and lesson flow
- Objective: define the JSON result block in the result templates and the leaf return duties, and rewrite `learning/README.md` to cover candidate capture, triage and auto memory.
- Edge notes: consumes N1(f) only; it does not wait for N3.
- Acceptance checks:
  - The template example validates against N1's JSON Schema (checked with a throwaway Node snippet; nothing is committed).
  - The G8 text check passes.
- Outcome: 5021998, merged as cddbb95. Example manually checked against required fields; full validation by N3's validator at N8.
- Handoff notes:

## Node N5: Claude-only and personality cleanup
- Objective: remove Codex support (G5) and the personality text from leaf-loaded repo files (G9). Point root to the hook-injected selection and `personalities/README.md`.
- Edge notes: runs after N2, because both touch `guides/host-adapters.md` and `workflows/AGENTS.root.md`.
- Acceptance checks: the G5 grep passes, and the G9 grep over repo files passes.
- Outcome:
- Handoff notes: until N9, the `Personality:` line in `~/.claude/CLAUDE.md` stays where it is, so the personality keeps working before the plugin is installed.

## Node N6: Docs checker and CI
- Objective: build the docs checker and the CI workflow (G6), including the seeded broken-link fixture. The checker accepts SKILL.md files and the plugin layout from N1.
- Edge notes: consumes N1 (c) and (e).
- Acceptance checks: G6 passes; the checker runs green on the current tree or lists the pre-existing failures for root.
- Outcome:
- Handoff notes:

## Node N7a–N7d: Skills conversion
- Objective: each sub-node moves its group's procedures (see N1 decision (e) and the node table) into `skills/<name>/SKILL.md` with frontmatter `name` and `description` only (description about 300 characters or fewer, from decision (e)), body under 500 lines with detail in relatively linked supporting files, and shared guides linked as `${CLAUDE_PLUGIN_ROOT}/guides/...`. The old file becomes a stub that keeps its H1, `Role:` line and every `##`/`###` heading other files link to, each with one line "Moved to skill `doctrine:<name>`.". Sub-nodes do not edit the index tables, root-delegation or root-dispatch. N7a also changes the publication rules so leaves never push.
- Edge notes:
  - Consumes N1 (d) and (e), and the plugin manifest from N3.
  - Consumes the result-duty text from N4 and the post-Codex, post-delegation text from N2 and N5.
  - Consumes the checker from N6.
- Acceptance checks: G4 holds for each group. Each sub-node runs the N6 checker scoped to its own paths and outbound links; links into sibling groups are checked once, in full, at N7z.
- Outcome:
- Handoff notes:

## Node N7z: Index rewrite
- Objective: rewrite the owner and leaf index tables to point at the skills, keeping the `#owner-index` and `#leaf-index` anchors.
- Edge notes: consumes every N7 sub-node.
- Acceptance checks: the N6 checker exits 0, and every index row resolves.
- Outcome:
- Handoff notes:

## Node N10: Plugin evals
- Objective: write at least 3 `claude plugin eval` cases. Candidates: a leaf push is denied; a leaf without a result block is re-prompted; a review-gate skill loads on close-out.
- Edge notes: consumes the hooks from N3 and the skills and indexes from N7z.
- Acceptance checks: the cases are well formed per N1(g).
- Outcome:
- Handoff notes:

## Node N8: Join
- Objective: root integrates all branches, then runs the checker, the hook tests, the template-schema cross-check, and the evals once locally.
- Edge notes: consumes all node outputs.
- Acceptance checks: the G1 to G9 verifications on the integrated tree, and an eval run result.
- Outcome:
- Handoff notes:

## Node N9: Review, publish, install, live checks
- Objective:
  - Run the implementation-gate critic and triage its findings.
  - Push `main`.
  - Ask the user to install the plugin from its marketplace.
  - After install, move the `Personality:` line from `~/.claude/CLAUDE.md` to the user-local selection file. Keep a copy of the original line until the G9 live check passes; if it fails, restore the line.
  - Live-check G1, G7 and G9: a leaf's push and spawn are denied; a leaf without a result block is re-prompted; the main session has the personality and the leaf does not.
- Edge notes: consumes the integrated revision from N8.
- Acceptance checks: G10 holds and the critic has converged.
- Outcome:
- Handoff notes:

## Decisions (N1, accepted 2026-12-06)

Naming after the rename: plugin `doctrine`, marketplace `imperium-doctrine`, skills invoked as `doctrine:<name>`, deny reason prefix `DOCTRINE-DENY:<rule>:`, result schema id `doctrine-result/1`, plugin data dir `${CLAUDE_PLUGIN_DATA}` (installed id `doctrine-imperium-doctrine`, unverified until install), trace switch `DOCTRINE_HOOK_TRACE=1`.

- (a) Subagent marker: non-empty `agent_id` in hook input (not `agent_type`, which `--agent` sessions also set). Deny with exit 0 and `hookSpecificOutput.permissionDecision: "deny"` plus a reason; deny beats any allow rule. Every script fails open (exit 0) on its own errors. Leaf-only denies (`git push` incl. dry runs; tools `Agent|Task`) apply to every subagent including forks, teammates and Workflow-tool agents (agent_id presence for those is probed at N8 with the trace switch). Fallback if `agent_id` is missing: derive the subagent transcript `<dirname(transcript_path)>/<session_id>/subagents/agent-<id>.jsonl` and check for the `Role: leaf;` first prompt; otherwise propose `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` to the user. Leaves never push.
- Git guard (everyone, best-effort, text match on Bash and PowerShell, quote-aware, splits on `&& || ; | newline $( )` and backticks, unwraps `bash -c`, `sh -c`, `cmd /c`, `powershell -Command`, `env`, `command`, `git.exe`, full git path, skips `-C`, `-c k=v`, `--git-dir`). Deny: `push -f|--force|--force-with-lease[=..]|--force-if-includes`, `+refspec`, `--mirror`, `--no-verify` on commit/merge/push/rebase, `commit -n` including combined short flags, `git -c core.hooksPath=..`, and when `git branch -r --contains HEAD` is non-empty: `commit --amend`, `rebase` (not `--continue|--abort|--skip`), `reset --hard|--soft|--mixed <ref>`, `filter-branch`, `filter-repo`. Ask for root (deny for leaves): `push --delete|-d`, `:branch`. Allow: plain push, `push -u origin x`, `push -n|--dry-run` (root), `commit -m "...-f --no-verify..."`, `echo "git push --force"`, `rebase --continue`, `reset --hard` on unpushed HEAD, `git log -n 5`.
- (b) SessionStart does not fire for subagents (they get SubagentStart); the hook still exits silently when `agent_id` is present. It injects via `hookSpecificOutput.additionalContext` the selected personality file, `personalities/voice.md`, a root-only note and the lesson-candidates path, under about 9,000 characters. Selection: plugin `userConfig.personality` (env `CLAUDE_PLUGIN_OPTION_PERSONALITY`), fallback `${CLAUDE_PLUGIN_DATA}/personality.txt`; valid only if it matches `^[a-z0-9_]+\.md$` and exists under `${CLAUDE_PLUGIN_ROOT}/personalities/`.
- (c) Plugin root = repository root. `.claude-plugin/plugin.json` (`name: doctrine`, `displayName: Imperium Doctrine`, version `0.1.0`, author, MIT, `userConfig.personality` string default `""`); `.claude-plugin/marketplace.json` (`name: imperium-doctrine`, plugin `doctrine`, `source: "./"`). `hooks/hooks.json` with exec form `"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/scripts/hooks/<x>.mjs"]`. Matchers: PreToolUse `Bash|PowerShell` → git-guard; PreToolUse `Agent|Task` → leaf-guard; PreToolUse `SubagentHandback` → result-gate; PostToolUse `SubagentHandback` → lesson-capture; SubagentStop → result-gate; SessionStart `startup|resume|clear|compact|fork` → session-start. Try `"workflows": []` in plugin.json so `workflows/*.md` is not scanned as Workflow scripts; drop it if `claude plugin validate` rejects it. Install (asked at N9): `claude plugin marketplace add "D:/Git Repositories/Imperium-Doctrine"` then `claude plugin install doctrine@imperium-doctrine`.
- (d) Plugin skills are available to subagents through the Skill tool. Frontmatter `name` and `description` only; no `context: fork`, `disable-model-invocation` or `allowed-tools`.
- (e) Skill groups as in the node table (15 skills). Stubs keep inbound anchors working. Stays as files: `AGENTS.md`, `workflows/AGENTS.root.md`, `workflows/AGENTS.leaf.md`, `root-delegation.md`, `root-dispatch.md`, coding standards and conventions, patterns, git-usage, build-output, environment-configuration, subagent-coordination, usage-accounting, host-adapters, `validation.md#shared-validation-rules`, profiles, templates (except staged-plan), learning, personalities.
- (f) `templates/subagent-result.schema.json` (owned by N4; read by N3's hook from `${CLAUDE_PLUGIN_ROOT}`), JSON Schema 2020-12, id `doctrine-result/1`: required `schema` (const `doctrine-result/1`), `task_id`, `status` (`ready for review|blocked`), `verdicts[{goal, pass: boolean|null, evidence}]` (min 1), `commits` (hex 7–40), `paths`, `next_action{action, owner: root|leaf|user|none}`, `lessons[{trigger ≤200, lesson ≤500, evidence? ≤300}]` (max 5); optional `loading`, `gaps`, `processes[]`; extra properties allowed. The block is the last fenced `json` block whose object has the schema id. Gate scope: workflow leaves only (first transcript record starts `Role: leaf;`). Primary: PreToolUse(SubagentHandback) validates `tool_input.message`, denies once per `agent_id` with the error list, then allows (counter in `${CLAUDE_PLUGIN_DATA}/state/<session_id>/<agent_id>.json`). Fallback: SubagentStop when no handback was recorded: validate `last_assistant_message`, allow if `stop_hook_active`, block at most once, then allow and log `gate-misses.jsonl`. Fail open on malformed input or IO errors. Lessons: PostToolUse(SubagentHandback) (or the SubagentStop fallback) appends `{ts, session_id, agent_id, task_id, cwd, trigger, lesson, evidence}` lines to `${CLAUDE_PLUGIN_DATA}/lesson-candidates.jsonl`, deduplicated by `agent_id`+`task_id`.
- (g) Evals: `evals/<case>/prompt.md` (frontmatter `max_turns`, `timeout_seconds`, `allowed_tools`, `tags`, `runs`) plus `graders/<name>.md` (`regex|tool_used|tool_order|file_exists|llm|baseline`), optional `case.yaml` scaffold; `evals/results/` gitignored. Evals test the plugin only (no personal settings or CLAUDE.md). Cases: debugging skill fires; research skill fires; force-push denied (`regex` on trace for `DOCTRINE-DENY:force-push`). Run at N8: `claude plugin eval . --runs 1 --scaffold --allow-tools Bash`.
- (h) Telemetry: desktop `mcp__ccd_session_mgmt__get_usage` gives `plan.windows[]{label, percentUsed, resetsAt, resetsIn}` (a missing window counts as 0% used); CLI statusline JSON has `rate_limits.five_hour|seven_day.used_percentage` and `resets_at` but only reaches the model if a statusline script writes it to a file; HTGR pushes usage notes to root. Missing: absolute budgets, burn rate (root derives it from two readings) and per-leaf cost.

## Node N11: Workflow loader (added 2026-12-06 at the user's request)
- Objective: port the workflow-loading part of the Hit The Ground Running mod's instructions loader (`D:/Git Repositories/Hit-The-Ground-Running/hooks/register.ts`, the `workflowDir` logic around lines 399 and 646, tests in `hooks/workflow.test.ts`) into the doctrine plugin's `SessionStart` hook. On startup, clear, compact, resume and fork, the main session (not subagents) gets the workflow's entry text and a short "before acting" directive. The workflow root defaults to the plugin root; a `workflowDir` option overrides it with a local checkout. HTGR keeps its usage features and its user-CLAUDE.md re-injection; its `workflowDir` option is then cleared in user settings to avoid double injection.
- Edge notes: after N8 (hooks merged).
- Acceptance checks: `node --test tests/hooks` passes; fixtures for each source and the agent_id silence; the plugin version is bumped so `claude plugin update` refreshes; after update and restart, a live session shows the loader note once.
- Outcome:
- Handoff notes:
