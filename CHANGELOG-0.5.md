# Changelog: 0.5.x

Older release notes moved out of the [README](README.md) to keep it within its size budget.

## 0.5.5

- React guide `skills/coding/languages/react.md`, loaded with the now framework-free TypeScript and JavaScript guide.

## 0.5.4

- Merge train and fast CI: ready PRs merge through `scripts/merge-train.mjs` (one combined CI run, bisection of a red train). See `skills/github-actions/ci-speed.md`.

## 0.5.3

- Pacing and token economy: a pace budget for the agent pool, a writer cap of 4 under a shared build lock, model tiering, fresh fixers for small fixes on large contexts, draft-PR CI as a build farm, root context kept under about 150k tokens.

## 0.5.2

- Local agents are not capped. A leaf on a model served on this machine (such as an Imperium MCP session on a local llama.cpp model) spends no plan usage, so the agent pool cap neither counts nor limits it; the machine's runtime slots, memory and the shared-hardware lock do. See `skills/dispatch/pool.md`.

## 0.5.1

- Refresh without restarting. `/doctrine:refresh` loads the newest installed Doctrine (persona, root workflow, instructions note, skills index) into a running session after a plugin update, resets intake, and points root at the new install's skill files until the session restarts; hooks and agent definitions still change only on restart. See `scripts/refresh.mjs`. A session started on 0.5.0 or earlier has no `/doctrine:refresh`; there, run `node "<newest install>/scripts/refresh.mjs" <session-id>` (the install path is in `~/.claude/plugins/installed_plugins.json`) and treat its output the same way.
- Ask-level guard rules (`delete-ref`, `publish`, `infra-apply`) no longer prompt root: a prompt halted unattended sessions. Subagents are still denied, and root's authorization rules in `doctrine:operations` and `doctrine:git-publication` still apply.

## 0.5.0

- Operations. A new skill `doctrine:operations` with one file per class of work: dependency upgrades, migrations at scale (with [`templates/migration-plan.md`](templates/migration-plan.md)), releases, infrastructure as code, performance work and long-running loops; irreversible steps need user authority through root.
- Guards. `git-guard` asks root before publish commands (`npm`/`pnpm`/`yarn publish`, `cargo publish`, `twine upload`, `gh release create` or `edit --draft=false`, tag pushes) and infrastructure changes (`terraform`, `tofu`, `pulumi`, `kubectl apply|delete|replace|create|patch`, `helm install|upgrade|uninstall|rollback`); leaves are denied. Dry runs pass. See [hooks](hooks/README.md#rules).
- Existing owners: ML experiments (`doctrine:data-analysis`), incident records (`doctrine:debugging`), contracts and persistence (`doctrine:architecture`), UX review with accessibility and pseudo-locale checks (`doctrine:browser-verification`), writing and onboarding (`doctrine:coding`), batch-approved worktree cleanup with a retained cap (`doctrine:worktrees`), a flake register (`doctrine:ci-and-hardware`), close-time cost review (usage accounting) and multi-repository changes (`doctrine:git-publication`).
- Local models. An optional local tier for read-only, low-risk text work through an MCP harness and a user-approved model, with fallback to Economy, and a new `doctrine:model-scout` agent that probes hardware, ranks and benchmarks models and proposes downloads for approval.
- Trust and privacy. Third-party skill, plugin and MCP descriptions are routing data, never precedence (`AGENTS.md`); `doctrine:security-assessment` reviews agent tooling before it is enabled. The docs checker requires an eval case or a reasoned exemption for every skill and scans the failure catalog for emails, secrets and real home paths.
