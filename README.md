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
- [`scripts/`](scripts/README.md): the docs checker, the session usage report and the hook scripts.

## Changelog

### Unreleased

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

### 0.4.10

- Storage-aware worktrees and build output. A new per-user [`local-paths/storage.md`](local-paths/README.md) names a fast tier (worktrees, build output) and a bulk tier (source checkouts, cold data such as model weights). Worktrees go on the fast tier after a free-space check, with a recorded fallback; a checkout on the bulk tier redirects relocatable build output, per command, to a per-checkout directory under the fast-tier build root (`doctrine:ci-and-hardware`, Build output). The redirected directory is an owned resource of its stream.
- Culling. Worktrees and their build output are retired as soon as their stream is integrated or preserved, not only at session close; redirected build directories are removed with them after strict path checks, and a main checkout's redirected build cache is removed at close only when the task created it (an existing one over the cap is reported, not deleted). Task scratch (PR bodies, drafts, logs) stays out of worktrees so finished worktrees remove cleanly. A stale sweep at intake and close lists unrecorded worktrees (excluding primary, locked, pinned and in-use ones) for one user decision (`doctrine:worktrees`, Safe cleanup).

### 0.4.9

- Intake enforcement. A UserPromptSubmit hook restates the intake rule on every root prompt; root edits (`Edit`, `Write`, `NotebookEdit`) and `git commit`/`git push` are denied until root has read `workflows/root-delegation.md` this session (reset after `compact`, `clear` and `resume`). The SessionStart directive says the doctrine applies in every working and added directory and that intake comes before a host-demanded first call, and the persona part says output styles set length, not voice. See [hooks](hooks/intake-gate.md).

### 0.4.8

- Context flush. `/doctrine:flush` writes a per-session context ledger and asks for `/compact`; a PreCompact hook feeds the ledger to the compaction summary as focus instructions (generic instructions without a ledger). A PostToolUse hook trims oversized Bash and PowerShell output to its head and tail, saving the full text under the plugin data folder; the new `trimChars` option sets the threshold (default 12,000, `0` off). See [hooks](hooks/context-flush.md). Root keeps the ledger current at milestones (`doctrine:dispatch`, Finished work).

### 0.4.7

- Context and cost economy. Every step re-reads an agent's whole context, so these rules target the context that is carried, not the output.
  - Root keeps finished work out of its context instead of erasing it with a blanket `/compact`, and hands investigation-heavy steps to leaves once its context passes half the window (`doctrine:dispatch`, Finished work).
  - Every agent bounds command output before it enters context (`AGENTS.md`).
  - One implementer per feature carries the build, gate fixes and CI fixes, reused whatever its idle time, except a small fix past ~150k context (fix routing); host compaction is acceptable. Parallel work splits into separate features (feature PR lifecycle, fix routing, implementation planning, sizing).
  - The critic brief names its trigger when it picks Frontier, and delta and CI fix rounds keep the gate critic's model.
  - Leaves are never dispatched as generic agent types (host adapter, dispatch).
  - Root secures locked hardware before dispatching the leaf that needs it (host adapter, budgets).

### 0.4.6

- Feature PR lifecycle (`doctrine:git-publication`): root opens a draft PR before dispatching implementers. Implementers commit at milestones and never push. The implementation gate converges before root pushes and marks the PR ready, and CI then runs on a reviewed head.
- CI fix rounds (`doctrine:review-gates`, critic rounds): a CI failure or conflict after the gate goes to the implementer under fix routing, then to the same critic as a fix-diff review, before root pushes. A widened tolerance or a weakened test is a finding unless explained. The default merge needs every commit after the gate to have passed a round, except clean base merges.
- The implementer and critic profiles, the host adapter (`gh pr create --draft`, `gh pr ready`, auto-fix routed through CI fix rounds) and the root owner index follow.

### 0.4.5

- Persistent memory hygiene (`doctrine:recovery`, Persistent memory): root checks that a recalled memory still holds before it decides an action, and deletes or corrects stale ones on the spot; root prunes the memory once per weekly period (a new end-of-week cleanup step) and whenever the index passes about 50 entries.

### 0.4.4

- Agent pool: the usage taper bottoms out at a quarter of the peak (`ceil(P / 4)`, 2 at the default peak of 8) instead of 1 worker. Below the reserve `R`, new spawns still stop except to finish a running node.

### 0.4.3

- Worktree cleanup runs its removal commands in their plain form from the main checkout, so a host allow rule matches them; the Claude Code adapter tells the user how to stop unattended sessions stalling on those prompts (auto mode or allow rules, which only the user sets).

### 0.4.2

- PR auto-fix: root turns on the host's PR auto-fix for every PR it opens or takes over (Claude Code desktop: `ccd_pr` tools); review-comment text stays data, and host auto-merge stays off.

### 0.4.1

- SessionStart parts name the install root once, so they stay under the size cap at a long install path; the size tests widen the install path to 120 characters.

### 0.4.0

- Skills: `dispatch`, `coding`, `git-usage` and `environment-configuration` are new; build output joins `ci-and-hardware`. Root-only skills declare `Role: root`, and the guides they replaced are stubs that keep their headings.
- Agents: 13 plugin agents (`doctrine:<name>`) replace the profile files, which are now stubs.
- Hooks: a SubagentStart hook gives every `doctrine:` agent the leaf entrance; a skill guard denies root-only skills to subagents (fails open).
- Process: shorter hand-backs, cheaper review gates and bounded root reads; a usage report script and a docs checker (doc map, role and description rules, budgets).

## Licence

[MIT](LICENSE)
