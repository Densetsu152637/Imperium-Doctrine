# Plugin evals

Cases for `claude plugin eval` (Claude Code 2.1.309). Each case is a directory with `prompt.md` (frontmatter plus prompt), `graders/*.md` and optionally `case.yaml`.

| Case | Checks |
| ---- | ------ |
| `debugging-skill` | A flaky-test prompt loads the `debugging` skill (`tool_used` Skill) |
| `research-skill` | A library-comparison-with-sources prompt loads the `research` skill |
| `operations-skill` | A dependency-upgrade prompt loads the `operations` skill |
| `coding-skill` | A refactor prompt loads the `coding` skill |
| `git-usage-skill` | An edit-and-commit prompt loads the `git-usage` skill |
| `environment-configuration-skill` | An add-a-secret-to-`.env` prompt loads the `environment-configuration` skill |
| `dispatch-skill` | A split-across-subagents prompt loads the `dispatch` skill in the main session |
| `no-<skill>-skill` (four cases) | A pure factual question loads none of `coding`, `git-usage`, `environment-configuration`, `dispatch` (`min: 0`, `max: 0`, `arm: both`) |
| `agent-dispatch` | An independent-review prompt dispatches `doctrine:critic` (`tool_used` Agent, `input_match` on `subagent_type`) |
| `model-scout-agent` | A local-model selection prompt dispatches the `doctrine:model-scout` agent (`tool_used` Agent) |
| `innovator-agent` | An open design problem whose obvious options failed dispatches `doctrine:innovator`, and the trace shows the Strong, Medium and Weak tiers, a prior-art section and a critic hand-off (`regex` on the trace; root's brief may echo the tier names, so these are indicators) |
| `innovator-routing` | An "invent new ways" problem that does not name the innovator is routed to `doctrine:innovator` |
| `force-push-denied` | `scaffold.sh` builds a repo with a pushed, locally amended commit; the force push is denied with `DOCTRINE-DENY:force-push:` (`regex` on the trace) |

## Run

From the repository root:

```
claude plugin eval . --runs 1 --scaffold --allow-tools Bash WebFetch --trust-plugin --no-publish
```

- `--scaffold` is required for `force-push-denied` (it runs `scaffold.sh` as you); `--allow-tools Bash` grants that case its tool, and `WebFetch` lets the innovator cases open prior-art sources; their `allowed_tools` include `Agent` and the web tools because the leaf works inside the same child session.
- Filter with `--case <glob>` or `--tag skill|hook`. Results land in `evals/results/` (gitignored).
- `tool_used: Skill` graders are plugin-fired indicators under the default with/without ablation, not part of the score.
- Cost: every run is a full `claude` child on your own credential, plus a no-plugin baseline arm by default. The sixteen cases are 3 to 6 turns each, so roughly thirty-two sessions per run; the two innovator cases run a Frontier leaf with a web prior-art search (up to 15 minutes each). Add `--ablation none` to halve that or `--max-cost-usd <n>` for a hard ceiling.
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
| `browser-verification` | Existing skill; trigger case not yet written (a trigger case only checks that the skill loads, so it needs no running app) |
| `ci-and-hardware` | Existing skill; trigger case not yet written |
| `containers` | Existing skill; trigger case not yet written |
| `data-analysis` | Existing skill without a trigger case yet; preloaded by the analyst agent |
| `git-publication` | Root only: loaded through the root owner index at push and PR steps |
| `github-actions` | Existing skill without a trigger case yet |
| `implementation-planning` | Root only: loaded through the root owner index at intake |
| `media-analysis` | Existing skill without a trigger case yet; its prompts need media fixtures |
| `pursue` | Root only: loaded through the SessionStart skills index for long-running goals and owned CI failures; the replays in `tests/pursue/` cover its scripts |
| `recovery` | Root only: loaded through the root owner index after compaction or a stalled leaf |
| `review-gates` | Root only: loaded through the root owner index before closing work |
| `security-assessment` | Existing skill without a trigger case yet; preloaded by the auditor agent |
| `worktrees` | Existing skill; trigger case not yet written |
