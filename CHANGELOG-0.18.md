# Changelog 0.18

Earlier releases appear in [CHANGELOG-0.17.md](CHANGELOG-0.17.md).

### 0.18.0 (unreleased)

#### Added

- DOCTRINE/plan-claims. Optional plan claims for a live plan (plan tool 0.2.0 or later): a brief field, a leaf index row, root's claim, collect and publish steps, the writable folders for Codex, and on Claude Code a guard that keeps subagents from `--as root`, `--branch-copy` and edits inside a live plan. With plan tool 0.2.0, several people and agents can now work from one plan at once.
- PLAN-VIEW. `plan.mjs view --out <file.html>` writes a plan as one self-contained interactive page: an overview per repository, combinable filters kept in the address, lists sorted by how many open items each item holds up, what a repository waits for in other repositories, item details and a drawing of a readable part of the graph. The page contains the plan's whole text, and `view` refuses to write it where Git would pick it up. `repo alias` joins the spellings of one repository, and `list` and `ready` take `--repo` and `--holds`.
- `plan publish` opens a pull request with a live plan's changes. When somebody else changed the plan on the target branch, it lists those changes, changes nothing and exits 5; answer with `--take main` or `--take live` and the `--digest` it printed.

#### Changed

- TOOLS/D1. The plan tool, the usage report and the changelog assembler now come from [Imperium-Tools](https://github.com/Densetsu152637/Imperium-Tools) v0.2.1 as a pinned copy at their old paths; fix them there. `scripts/tools-sync.mjs` checks and updates the copy, and the `tools-pin` job compares it with the tag. `usage-report.mjs` weighs cache use by each model's prices, and `changelog-assemble.mjs` works on the current folder unless `--root` is given. Fixes #143.

#### Fixed

- The publish check reads the repository it was given also when Git starts it. Fixes #146.
- `/doctrine:refresh` loads the folder of a local directory marketplace, not the older cached copy. Fixes #141.
- Scripts run when started through a linked folder, and Doctrine's Git writes ignore the repository variables that Git sets inside hooks.

#### Known limits

- The guard that keeps subagents from the root-only plan commands does not recognise the plan tool started through `bunx tsx`, `pnpm exec tsx`, `deno run` or `coproc` (#149).
