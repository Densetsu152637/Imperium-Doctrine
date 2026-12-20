# Imperium Doctrine

A Claude Code workflow and plugin for coding agents. It defines how a root agent plans, delegates and integrates as the only coordinator, and how leaf subagents execute narrow or wide goals, using assignment profiles, domain workflows (research, debugging, security, browser verification and others), shared guides, and selectable root personalities. [`AGENTS.md`](AGENTS.md) is the small entry point every agent loads: it owns shared priority and loading rules and routes root to the [root workflow](workflows/AGENTS.root.md) and each leaf to the narrow [leaf entrance](workflows/AGENTS.leaf.md); both carry trigger-to-section indexes ([root owner index](workflows/AGENTS.root.md#owner-index), [leaf index](workflows/AGENTS.leaf.md#leaf-index)), so agents load only the sections their task triggers. Host-specific tool mappings live in [`guides/host-adapters.md`](guides/host-adapters.md).

## Setup

Point your host at this repository from a personal, user-level instruction file so the workflow applies in every project. Use absolute paths. Keep the personal file minimal and leave policy in this repository.

The examples use `D:/Git Repositories/Imperium-Doctrine`; substitute the path of your clone.

### Claude Code (CLI and desktop app)

Add an eager import of this repository's [`CLAUDE.md`](CLAUDE.md) to your personal `~/.claude/CLAUDE.md` (Windows: `C:\Users\<you>\.claude\CLAUDE.md`), using the absolute path with spaces escaped:

```markdown
@D:/Git\ Repositories/Imperium-Doctrine/CLAUDE.md
```

The root personality is a separate plugin option; see [Choosing a personality](#choosing-a-personality). The repository `CLAUDE.md` imports `AGENTS.md` and points to the Claude Code host adapter. Imports are eager; companion links inside `AGENTS.md` are not, and are resolved relative to the file that contains them. Details, including how subagents inherit the instructions, are in the [Claude Code adapter](guides/host-adapters.md#claude-code).

### Plugin (hooks and skills)

Install the `doctrine` plugin, which ships the enforcement hooks (git guards, leaf push and spawn denial, root intake gate and per-prompt reminder, structured result gate, lesson capture, root personality injection) and the procedure skills:

```text
/plugin install doctrine --marketplace Densetsu152637/Imperium-Doctrine
```

Or from a shell: `claude plugin marketplace add Densetsu152637/Imperium-Doctrine`, then `claude plugin install doctrine@imperium-doctrine`. Run `claude plugin update doctrine` after pulling so the installed copy matches your checkout.

### Link-reference alternative

If your personal instruction file or host does not support `@` imports, reference the entry point with a link instead:

```markdown
# Custom workflow

Read [AGENT-INSTRUCTIONS](D:/Git Repositories/Imperium-Doctrine/AGENTS.md) and assume its configuration.

Resolve companion links relative to the instruction file that contains them.
```

Links load lazily: the agent opens `AGENTS.md`, then each companion only when needed. The "Resolve companion links" line stops the agent resolving the relative links in `AGENTS.md` against your personal file's directory.

### Local paths

Machine-specific paths, such as where worktrees go, live in the gitignored [`local-paths/`](local-paths/README.md) folder. Setup and supported files are in its README.

## Choosing a personality

The top-level root can use one conversational personality. Select it with the `personality` option of the `doctrine` plugin, set through `/config` (stored in your user settings under `pluginConfigs`; fallback file `${CLAUDE_PLUGIN_DATA}/personality.txt`), naming a file from the [personality catalogue](personalities/catalogue.md). The plugin's SessionStart hook injects the chosen file and the voice rules into the main session only. With no selection root uses a neutral tone; the rules are in [personality selection](personalities/README.md#selection). Personalities affect only the root's conversational tone, never deliverables, and subagents never receive them.

## Repository layout

- [`workflows/`](workflows): role and domain workflows; the [root owner index](workflows/AGENTS.root.md#owner-index) and [leaf index](workflows/AGENTS.leaf.md#leaf-index) map triggers to sections.
- [`agents/`](agents): the plugin agents, one per assignment profile (explorer, implementer, tester, documenter, critic, and the domain profiles), dispatched as `doctrine:<profile>`; each body is the profile and each domain profile preloads its skill.
- [`profiles/`](profiles/README.md): the profile catalogue root uses to choose an agent; the old profile files are stubs that point to `agents/`.
- [`skills/`](skills): the procedure skills, loaded with the Skill tool on trigger: the domain workflows, operations, coding standards with conventions, per-language guides, a performance review guide, maintainability and design guides, pattern guides, writing and onboarding (`doctrine:coding`), Git usage, environment configuration, CI and shared hardware (including build output), containers, GitHub Actions, worktrees, and the root-only skills.
- [`guides/`](guides/README.md): shared guidance that stays a file (validation, host adapters), reached through the two indexes above; the guides that moved into skills keep stubs at their old paths.
- [`personalities/`](personalities/README.md): selectable root conversation personalities: selection rules, [voice strength](personalities/voice.md) and the [catalogue](personalities/catalogue.md).
- [`local-paths/`](local-paths/README.md): gitignored per-user machine paths the workflow resolves, such as the worktree location or plan tier.
- [`templates/`](templates): subagent brief and result templates, plus the failure-entry, dependency-graph plan and migration plan templates.
- [`evals/`](evals/README.md): `claude plugin eval` cases and the coverage policy every skill is checked against.
- [`learning/`](learning/README.md): maintenance rules and the catalogue of reusable failure lessons.
- [`scripts/`](scripts/README.md): the docs checker, the session usage report, the report inbox rollup and the hook scripts.

## Changelog

### 0.11.0 (unreleased)

- DCT-NT-B/1, everyday-work floor for non-technical tasks. New skill `doctrine:everyday-tasks` (writing, messages, plans, decisions, learning, errands) with a shared floor (draft, don't send; research, don't buy; inform, don't advise; publish or create nothing without the user's yes; refer on risk), [safety and referral](skills/everyday-tasks/safety-and-referral.md) (general information only, never advice to stop, start or change prescribed treatment, emergency routes, stop on harm) and [messages](skills/everyday-tasks/messages.md) (drafts for review, never sent). New Claude-lane [host connectors](guides/host-connectors.md): mail and chat connectors create drafts only. Wired through one leaf-index row and the SessionStart skills line; root reaches it through the leaf index ("Shared owners"), so there is no separate root row. Startup budgets rise to the planned after-state: root +about 140 characters (the skills line), leaf +about 95 (the row); rootStartup 24,020 and leafStartup 16,880. New eval cases `everyday-tasks-skill`, `no-everyday-tasks-skill`, `everyday-tasks-draft-not-sent` and `everyday-tasks-no-advice`, not yet run.

### 0.10.0 (unreleased)

- DCT-UX-JOURNEYS/1, user journeys for UI work. New skill `doctrine:user-journeys` and [user journey template](templates/user-journey.md). Any UI implementation or tweak, in any project and on any platform (web, desktop, mobile, terminal UI), writes or updates the affected journeys in the same change, under `docs/journeys/<area>/<journey>.md` with an index: persona, goal, entry state and preconditions, numbered steps (intent, action, expected visible result), success criteria, edge and error branches, per-step accessibility checks, viewport and theme variants and a "What changed" log. The [walk-through](skills/user-journeys/walkthrough.md) has a model or the navigator walk journeys in the real UI with per-step verdicts and evidence, flag UX friction with severity and a suggested improvement, and check a heuristics list that includes the project's UI principles document. Wired into both indexes, the implementer, critic and navigator profiles, browser verification, UI design, coding and the implementation gate: a UI change without updated journeys is a review finding. Startup budgets rise by about 100 characters each for the two index rows. New eval case `user-journeys-skill`, not yet run.

### 0.9.2 (unreleased)

- DCT-CI-LIGHT/1, lighter CI merge rule. Only the standardised tests (unit and integration suites plus lint and format, on one OS, normally hosted Linux) gate a merge into the integration branch; bundles, release builds, e2e browsers, resource-limit jobs and the other OSes run after the merge as information. Security-boundary PRs need the standardised tests green on both Windows and Linux plus a hand-merge; integration-to-release merges and release tags still need the full matrix. New mandatory, project-overridable [post-merge catch](skills/ci-and-hardware/native-os-ci.md#post-merge-catch): root watches every post-merge run on the integration branch and, on a failure from a merged change, opens a fix-forward task or reverts, records it, and merges no PR touching the failing area until green, in the same turn. [Native OS CI](skills/ci-and-hardware/native-os-ci.md) becomes CI merge gates (same path); the 0.8.0 one-leg-per-family rule is replaced.

### 0.9.1 (unreleased)

- DCT-TRIM/1, eager retirement of merged worktrees and their build outputs. New [eager retirement](skills/worktrees/retirement.md): the step that records a merge or an accepted result also retires the worktree (clean apart from build output, head merged, a merged PR head or pushed; `git worktree remove` without force, then the branch), run from outside the worktree; merge-on-green watchers perform the step instead of printing it; a backstop sweep at session start and milestones retires every eligible worktree without asking and reports dirty or unpushed ones, never deleting them; live worktrees prune build output only when their disk is under 15% free; the main checkout's outputs are never touched unasked; every removal records what went and the space freed. New `scripts/retire.mjs` (one worktree or a sweep) and `merge-train --retire`, tests in `tests/retire/` (CI). Lesson FAIL-007: removal fails with "Permission denied" while a shell's current directory is inside the worktree.

### 0.9.0 (unreleased)

- DCT-PURSUE/p1-p3, pursued goals (plan slices P1 and P3; P2, the ledger, waits on DCT-OVERRIDES). New root-only skill `doctrine:pursue`. [Goal file](skills/pursue/goal-file.md) (`doctrine-goal/1`): goal text plus boolean checks, each a command with an optional `expect` and timeout; `pursue goal check` says `done` only when every check passes, else `not done: <failing ids>`; a timed-out check is false (`timeout`); `goal close` needs a `done` run on the unchanged file. [Failure signatures](skills/pursue/signatures.md) (`doctrine-signatures/1`): an exact-match CI failure is shown as one `classified:` line while its owning PR is open and expires when it merges or closes (then a `re-check:` flag). New PostToolUse hook `pursue-ci.mjs` applies the register to CI logs root fetched (never subagents' runs), hides only the matched failure (a new failure in the same block stays visible), and stops hiding when a signature was not re-checked within 24 hours or its PR state is unreadable; on any mismatch or error it prints nothing, so the failure reaches the model. It never denies or approves; `output-trim.mjs` skips what it classifies. Mechanics in [hooks/pursue.md](hooks/pursue.md); replays in `tests/pursue/`, run in CI. Five skill descriptions are shorter, so root startup text does not grow.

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

### Older

- 0.5.0 to 0.5.5: [CHANGELOG-0.5.md](CHANGELOG-0.5.md).
- 0.4.0 to 0.4.10: [CHANGELOG-0.4.md](CHANGELOG-0.4.md).

## Licence

[MIT](LICENSE)
