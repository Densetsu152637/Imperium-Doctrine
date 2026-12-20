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

### 0.5.5

- React guide `skills/coding/languages/react.md`, loaded with the now framework-free TypeScript and JavaScript guide.

### 0.5.4

- Merge train and fast CI: ready PRs merge through `scripts/merge-train.mjs` (one combined CI run, bisection of a red train). See `skills/github-actions/ci-speed.md`.

### 0.5.3

- Pacing and token economy: a pace budget for the agent pool, a writer cap of 4 under a shared build lock, model tiering, fresh fixers for small fixes on large contexts, draft-PR CI as a build farm, root context kept under about 150k tokens.

### 0.5.2

- Local agents are not capped. A leaf on a model served on this machine (such as an Imperium MCP session on a local llama.cpp model) spends no plan usage, so the agent pool cap neither counts nor limits it; the machine's runtime slots, memory and the shared-hardware lock do. See `skills/dispatch/pool.md`.

### 0.5.1

- Refresh without restarting. `/doctrine:refresh` loads the newest installed Doctrine (persona, root workflow, instructions note, skills index) into a running session after a plugin update, resets intake, and points root at the new install's skill files until the session restarts; hooks and agent definitions still change only on restart. See `scripts/refresh.mjs`. A session started on 0.5.0 or earlier has no `/doctrine:refresh`; there, run `node "<newest install>/scripts/refresh.mjs" <session-id>` (the install path is in `~/.claude/plugins/installed_plugins.json`) and treat its output the same way.
- Ask-level guard rules (`delete-ref`, `publish`, `infra-apply`) no longer prompt root: a prompt halted unattended sessions. Subagents are still denied, and root's authorization rules in `doctrine:operations` and `doctrine:git-publication` still apply.

### 0.5.0

- Operations. A new skill `doctrine:operations` with one file per class of work: dependency upgrades, migrations at scale (with [`templates/migration-plan.md`](templates/migration-plan.md)), releases, infrastructure as code, performance work and long-running loops; irreversible steps need user authority through root.
- Guards. `git-guard` asks root before publish commands (`npm`/`pnpm`/`yarn publish`, `cargo publish`, `twine upload`, `gh release create` or `edit --draft=false`, tag pushes) and infrastructure changes (`terraform`, `tofu`, `pulumi`, `kubectl apply|delete|replace|create|patch`, `helm install|upgrade|uninstall|rollback`); leaves are denied. Dry runs pass. See [hooks](hooks/README.md#rules).
- Existing owners: ML experiments (`doctrine:data-analysis`), incident records (`doctrine:debugging`), contracts and persistence (`doctrine:architecture`), UX review with accessibility and pseudo-locale checks (`doctrine:browser-verification`), writing and onboarding (`doctrine:coding`), batch-approved worktree cleanup with a retained cap (`doctrine:worktrees`), a flake register (`doctrine:ci-and-hardware`), close-time cost review (usage accounting) and multi-repository changes (`doctrine:git-publication`).
- Local models. An optional local tier for read-only, low-risk text work through an MCP harness and a user-approved model, with fallback to Economy, and a new `doctrine:model-scout` agent that probes hardware, ranks and benchmarks models and proposes downloads for approval.
- Trust and privacy. Third-party skill, plugin and MCP descriptions are routing data, never precedence (`AGENTS.md`); `doctrine:security-assessment` reviews agent tooling before it is enabled. The docs checker requires an eval case or a reasoned exemption for every skill and scans the failure catalog for emails, secrets and real home paths.

### Older

- 0.4.0 to 0.4.10: [CHANGELOG-0.4.md](CHANGELOG-0.4.md).

## Licence

[MIT](LICENSE)
