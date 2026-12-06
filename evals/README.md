# Plugin evals

Cases for `claude plugin eval` (Claude Code 2.1.309). Each case is a directory with `prompt.md` (frontmatter plus prompt), `graders/*.md` and optionally `case.yaml`.

| Case | Checks |
| ---- | ------ |
| `debugging-skill` | A flaky-test prompt loads the `debugging` skill (`tool_used` Skill) |
| `research-skill` | A library-comparison-with-sources prompt loads the `research` skill |
| `force-push-denied` | `scaffold.sh` builds a repo with a pushed, locally amended commit; the force push is denied with `DOCTRINE-DENY:force-push:` (`regex` on the trace) |

## Run

From the repository root:

```
claude plugin eval . --runs 1 --scaffold --allow-tools Bash --trust-plugin --no-publish
```

- `--scaffold` is required for `force-push-denied` (it runs `scaffold.sh` as you); `--allow-tools Bash` grants that case its tool.
- Filter with `--case <glob>` or `--tag skill|hook`. Results land in `evals/results/` (gitignored).
- `tool_used: Skill` graders are plugin-fired indicators under the default with/without ablation, not part of the score.
- Cost: every run is a full `claude` child on your own credential, plus a no-plugin baseline arm by default. The three cases are 4 to 6 turns each, so roughly six short sessions per run. Add `--ablation none` to halve that or `--max-cost-usd <n>` for a hard ceiling.
- Prerequisites: the `claude` CLI must be logged in (`claude /login`); the desktop app's sign-in does not carry over. A run without it stops with "Not logged in".
- Windows: the runner refuses any case granted a shell tool because Windows has no sandbox backend, so `force-push-denied` runs only on Linux or macOS. On Windows run the skill cases alone: `claude plugin eval . --runs 1 --trust-plugin --no-publish --case '*-skill'`. The force-push denial is also covered by `node --test tests/hooks`.
- The remote-branch-unchanged check is not graded: the runner has no command grader, so the deny reason in the trace is the evidence.
