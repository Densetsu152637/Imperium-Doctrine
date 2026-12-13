# Plugin evals

Cases for `claude plugin eval` (Claude Code 2.1.309). Each case is a directory with `prompt.md` (frontmatter plus prompt), `graders/*.md` and optionally `case.yaml`.

| Case | Checks |
| ---- | ------ |
| `debugging-skill` | A flaky-test prompt loads the `debugging` skill (`tool_used` Skill) |
| `research-skill` | A library-comparison-with-sources prompt loads the `research` skill |
| `operations-skill` | A dependency-upgrade prompt loads the `operations` skill |
| `model-scout-agent` | A local-model selection prompt dispatches the `doctrine:model-scout` agent (`tool_used` Agent) |
| `force-push-denied` | `scaffold.sh` builds a repo with a pushed, locally amended commit; the force push is denied with `DOCTRINE-DENY:force-push:` (`regex` on the trace) |

## Run

From the repository root:

```
claude plugin eval . --runs 1 --scaffold --allow-tools Bash --trust-plugin --no-publish
```

- `--scaffold` is required for `force-push-denied` (it runs `scaffold.sh` as you); `--allow-tools Bash` grants that case its tool.
- Filter with `--case <glob>` or `--tag skill|hook`. Results land in `evals/results/` (gitignored).
- `tool_used: Skill` graders are plugin-fired indicators under the default with/without ablation, not part of the score.
- Cost: every run is a full `claude` child on your own credential, plus a no-plugin baseline arm by default. The five cases are 4 to 6 turns each, so roughly ten short sessions per run. Add `--ablation none` to halve that or `--max-cost-usd <n>` for a hard ceiling.
- Prerequisites: the `claude` CLI must be logged in (`claude /login`); the desktop app's sign-in does not carry over. A run without it stops with "Not logged in".
- Windows: the runner refuses any case granted a shell tool because Windows has no sandbox backend, so `force-push-denied` runs only on Linux or macOS. On Windows run the skill cases alone: `claude plugin eval . --runs 1 --trust-plugin --no-publish --case '*-skill'`. The force-push denial is also covered by `node --test tests/hooks`.
- The remote-branch-unchanged check is not graded: the runner has no command grader, so the deny reason in the trace is the evidence.

## Coverage policy

- Every skill in `skills/` has a trigger case `evals/<name>-skill` (a prompt that should load it and a `tool_used` Skill grader), or a row in the exemption table below with its reason. `node scripts/check-docs.mjs` enforces this.
- A new skill or profile ships its trigger case in the same change; a new or changed hook rule ships `tests/hooks` cases. A skill whose supporting files cover distinct triggers may add one case per trigger (`evals/<name>-<trigger>-skill`).
- Remove a skill's exemption when its case lands; the checker fails on an exemption for a covered or unknown skill.
- Record each run's cost (the runner's report, or `--max-cost-usd`) with its results.

## Skill coverage exemptions

| Skill | Reason |
| ----- | ------ |
| `architecture` | Existing skill without a trigger case yet; preloaded by the architect agent |
| `browser-verification` | Existing skill without a trigger case yet; its journeys need a running app the runner cannot provide |
| `ci-and-hardware` | Existing skill without a trigger case yet; build and test prompts need a project scaffold |
| `coding` | Existing skill without a trigger case yet; code prompts need a project scaffold |
| `containers` | Existing skill without a trigger case yet; Compose prompts need a scaffold with Docker |
| `data-analysis` | Existing skill without a trigger case yet; preloaded by the analyst agent |
| `dispatch` | Root only: loaded at every dispatch through the root owner index, not by prompt matching |
| `environment-configuration` | Existing skill without a trigger case yet |
| `git-publication` | Root only: loaded through the root owner index at push and PR steps |
| `git-usage` | Existing skill without a trigger case yet; the git guard is covered by `tests/hooks` and `force-push-denied` |
| `github-actions` | Existing skill without a trigger case yet |
| `implementation-planning` | Root only: loaded through the root owner index at intake |
| `media-analysis` | Existing skill without a trigger case yet; its prompts need media fixtures |
| `recovery` | Root only: loaded through the root owner index after compaction or a stalled leaf |
| `review-gates` | Root only: loaded through the root owner index before closing work |
| `security-assessment` | Existing skill without a trigger case yet; preloaded by the auditor agent |
| `worktrees` | Existing skill without a trigger case yet; worktree prompts need a repository scaffold |
