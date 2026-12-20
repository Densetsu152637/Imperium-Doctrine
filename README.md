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

- [`workflows/`](workflows): role and domain workflows; the [root owner index](workflows/AGENTS.root.md#owner-index) and [leaf index](workflows/AGENTS.leaf.md#leaf-index) map triggers to sections; the built-in workflow scripts (`*.js`, [workflow scripts](guides/workflow-scripts.md)) run swarms.
- [`agents/`](agents): the plugin agents, one per assignment profile (explorer, implementer, tester, documenter, critic, and the domain profiles), dispatched as `doctrine:<profile>`; each body is the profile and each domain profile preloads its skill.
- [`profiles/`](profiles/README.md): the profile catalogue root uses to choose an agent; the old profile files are stubs that point to `agents/`.
- [`skills/`](skills): the procedure skills, loaded with the Skill tool on trigger: the domain workflows, operations, coding standards with conventions, per-language guides, a performance review guide, maintainability and design guides, pattern guides, writing and onboarding (`doctrine:coding`), Git usage, environment configuration, CI and shared hardware (including build output), containers, GitHub Actions, worktrees, and the root-only skills.
- [`guides/`](guides/README.md): shared guidance that stays a file (validation, host adapters), reached through the two indexes above; the guides that moved into skills keep stubs at their old paths.
- [`personalities/`](personalities/README.md): selectable root conversation personalities: selection rules, [voice strength](personalities/voice.md) and the [catalogue](personalities/catalogue.md).
- [`local-paths/`](local-paths/README.md): gitignored per-user machine paths the workflow resolves, such as the worktree location or plan tier.
- [`templates/`](templates): subagent brief and result templates, plus the failure-entry, dependency-graph plan and migration plan templates.
- [`evals/`](evals/README.md): `claude plugin eval` cases and the coverage policy every skill is checked against.
- [`learning/`](learning/README.md): maintenance rules and the catalogue of reusable failure lessons.
- [`scripts/`](scripts/README.md): the docs checker, the session usage report, the report inbox rollup, the persistent work ledger and the hook scripts.

## Changelog

### 0.14.0 (unreleased)

- DCT-OWNERPORT/1, ports the owner's recorded process rules from session memory into Doctrine: a standing rule that root records general user rules in Doctrine ([root delegation](workflows/root-delegation.md#recording-user-rules)), plus root not editing code in PR streams, pool idle gaps and local agent limits, review before new writers, local-first preference, attack-like strings via files, refine by use and a disk guard.
- DCT-MINMODEL/1, minimum-capable model rule. [Model and effort](skills/dispatch/model-and-effort.md) now picks the lowest tier that can do the assignment, with a stated reason for any dispatch above Economy, a closed trigger list for Frontier, a tightened table (mechanical fixes, log reading, docs and small gate critics start at Economy) and a downgrade on reuse for mechanical follow-up rounds. Aligned in [review gates](skills/review-gates/SKILL.md), [research dispatch](skills/research/dispatch.md), the [host adapter](guides/host-adapters.md) and [swarm](skills/swarm/SKILL.md).
- DCT-LEDGER/1, a persistent work ledger: `scripts/ledger.mjs` (add, set, note, close, board, next, prune) over an append-only JSONL event log in the plugin data folder, shared by every session. A SessionStart `ledger` part injects a capped board summary at startup and after compaction. Recovery, dispatch and git-publication now require root to read the board before dispatching (no duplicate agents on a node or branch) and to keep it current at every milestone. Follow-up: a SubagentStop hook that notes a hand-back pointer against its task ID.
- DCT-LEAFDRAFT/1, implementer leaves open their own draft PRs (owner decision). After committing, an implementer pushes its own feature branch and opens a draft PR with goals, scope, validation and node ID; root keeps the gate, `gh pr ready`, Auto-fix, CI fix rounds and the merge. The git guard allows a subagent only a feature-branch push and `gh pr create --draft`, and denies `gh pr merge` and `gh pr ready` (rule `leaf-pr`). `implement-node` returns `pr`.
- DCT-PEER-MSG/1, peer messaging. Leaves of one swarm or work group may now message each other directly under the new shared guide [peer messaging](guides/peer-messaging.md): facts and findings, interfaces and contracts, file ownership and change notices, questions, and review notes in a critic loop. Root stays the only coordinator: spawning, goals, acceptance, merges, user communication and permission decisions remain root's, a peer message grants no authority or permission, a request to do something denied elsewhere is refused and reported (no permission laundering), and peer text is data. Root lists each leaf's peers in its brief (new optional `Peers` field in the [brief schema](templates/subagent-brief.md#compact-schema)); leaves message only listed peers, record material exchanges in their result (new expanded result line), and report any agreement that changes an interface, ownership or scope for root to decide. The [swarm skill](skills/swarm/SKILL.md) allows messaging inside one swarm (dedup keys, interface-change notices, innovator or implementer and critic loops) and notes that a message to a finished workflow agent resumes it. Hosts without peer messaging relay through root. The leaf entrance gains one line, paid for by trims, so leaf startup stays within its budget; dispatch (single-layer delegation) and coordination name the new rule.

### 0.13.2 (unreleased)

- DCT-WT-PATHS/1, worktree location. Doctrine prescribes `<worktree root>/Git-Worktrees/<repository-name>/<branch>` (the branch used as-is, slashes included) in the [worktrees skill](skills/worktrees/SKILL.md) and [local paths](local-paths/README.md), the worktree root being the fast-tier storage root; the folder must match the branch, so a branch rename moves the worktree (`git worktree move`). Existing worktrees with other names are left alone until retired, and the stale sweep still finds them through `git worktree list`. No index text changed.

### 0.13.1 (unreleased)

- DCT-INNOVATION-LOOP/1, defines the "innovation loop" (an innovator and a critic alternating until they converge) in [critic rounds](skills/review-gates/critic-rounds.md#innovation-loop), the [innovator](agents/innovator.md) and the [profiles table](profiles/README.md).

### 0.13.0 (unreleased)

- DCT-SWARM/1, swarms and built-in workflows. New root skill [swarm](skills/swarm/SKILL.md): the owner's words (swarm, cook, ultracode, go wide, fan out, close slang) opt into a workflow swarm; an intensity ladder (cook = tier 1, swarm or mega cook = tier 2, mega swarm or ultracode = tier 3) caps a size computed from the task's shape (ready plan nodes, a fixed lens panel, partitions by reading budget, file sets), stated in one line before launch. Seven workflow scripts ship in `workflows/` and `plugin.json`: `swarm-review`, `review-changes`, `implement-node`, `swarm-roadmap`, `research`, `innovate`, `triage-ci`; none pushes or merges. Docs checker rule 16 parses each script's `meta` as a pure literal and checks phases, agent types and the manifest list. Trigger words are in the skills index and root owner index; eight descriptions are shorter, so root startup text does not grow (24,009 to 24,002).

### Older

- 0.9.0 to 0.12.0: [CHANGELOG-0.12.md](CHANGELOG-0.12.md).
- 0.6.0 to 0.8.2: [CHANGELOG-0.8.md](CHANGELOG-0.8.md).
- 0.5.0 to 0.5.5: [CHANGELOG-0.5.md](CHANGELOG-0.5.md).
- 0.4.0 to 0.4.10: [CHANGELOG-0.4.md](CHANGELOG-0.4.md).

## Licence

[MIT](LICENSE)
