# Scripts

Plain Node (24 or later), no dependencies. Hook scripts are described in [hooks](../hooks/README.md).

## check-docs

`node scripts/check-docs.mjs` checks links, anchors, role lines, skill frontmatter, size budgets, eval coverage of skills and private data in the failure catalog; CI runs it on every push. Its tests: `node --test tests/check-docs`. They include a row-keyed snapshot of the always-loaded files' routes (`tests/startup-routes.json`: each index row's trigger and Load targets, each prose bullet's links), so dropping, retargeting or rewording a trigger fails; after a deliberate change, regenerate it with `UPDATE_ROUTES=1 node --test tests/check-docs/routes.mjs` and record reworded triggers in `tests/startup-routes-mapping.md`.

## merge-train

`node scripts/merge-train.mjs --repo <owner/name> --base <branch> --checkout <clean worktree> --prs 12,15,18 [--dry-run] [--timeout-min 90]` merges ready PRs through a throwaway train branch, for repositories without GitHub's merge queue (personal accounts). Policy for when to use it: [git publication](../skills/git-publication/SKILL.md#merge-train); CI requirements: [CI speed](../skills/github-actions/ci-speed.md). It needs `git` and an authenticated `gh`. The repository must not enable strict "require branches to be up to date before merging" protection, which would reject every train merge after the first; the script's own base check replaces it. Use `--require "CI gate"` (repeatable) on repositories with an aggregate gate job, so the train is green only when that check is present and successful (on Imperium-AI: `--require "CI gate"`).

1. Drops PRs that are not open, are drafts, target another base or fail provenance: by default only same-repository PRs by the repository owner or an `--allow-author` login are admitted, and `--allow-forks` opts out. The filter checks the PR author and head repository, not who pushed later commits to the branch; hosted-only trains mitigate this. With `--allow-forks` the summary sets `outsideCode`; run such trains on hosted runners only. Records the base SHA the train is cut from. Cuts `train/<timestamp>` from `origin/<base>` and merges each PR head with `--no-ff` in the given order; a PR that conflicts is dropped and reported.
2. Pushes the train branch, then polls the check runs and workflow runs of its head (backoff 20 s up to 120 s) until all are complete and green on two polls. Green needs at least one success and no failure. Only a `failure` is red; `cancelled`, `action_required`, `stale`, `timed_out`, a missing `--require`d check, no check runs within `--grace-sec` or `--timeout-min` stop the run as an infrastructure problem, with no bisection and no culprit.
3. On green, checks that the remote base still equals the SHA the train was cut from, then runs `gh pr merge --squash --match-head-commit <tested head>` for each PR in order, never updating their branches. After each merge the merge commit's first parent must equal the base the merge was expected on (a foreign commit that landed just before ours is caught here) and the base must equal that merge commit before the next; otherwise it stops with "base moved" and lists the remaining PRs in `notRun`. A transient "Base branch was modified" 405 is retried up to 3 times (5, 10, 15 s), rechecking the base before each retry. It stops at the first failed merge.
4. On red, splits the PR list in halves and runs each half on a new train (the second half after the first half merged), down to single PRs, and reports the culprits. A timeout or missing checks stops the run and merges nothing from that train.
5. Deletes the train branches this run made, locally and on the remote, including on SIGINT and SIGTERM.

It prints a JSON summary (`merged`, `dropped`, `culprits`, `notRun` for every PR neither merged, dropped nor a culprit, `stopped`, `error`, `outsideCode`, `trains`, `wouldMerge` for a dry run) on stdout and progress on stderr; exit 0 means nothing failed, 1 a culprit, a stopped run or any error after preflight (the summary is still printed), 2 a usage or preflight error. Hardening: it never pushes to the base, never force-pushes, never uses `--admin`, pushes and deletes only `train/*`, and refuses a dirty checkout. `--dry-run` builds the train locally to find conflicts and changes nothing remote. Its tests: `node --test tests/merge-train`.

Doctrine's own CI (`.github/workflows/docs.yml`) is ready for the train: it runs on pull requests, on pushes to `main` and on `train/**` (no path filter, hosted runners only), and a new push to a pull request cancels its superseded run. The whole workflow (docs checker and the `node --test` suites) takes seconds and has no dependencies to cache, so it has no affected-only split, no cache and no local-runner routing. Registering self-hosted runners for this repository would be a prerequisite for the guarded owner-PR routing described in `skills/github-actions/ci-speed.md`.

## usage-report

`node scripts/usage-report.mjs <session.jsonl> [--before <ISO>] [--subagents <dir>] [--json] [--agents]` reports token use for one Claude Code root session and the `subagents/agent-*.jsonl` transcripts beside it. It runs locally and only prints; no data leaves the machine.

- Usage is deduplicated by `message.id`; the last streamed record of a message carries its final usage.
- Weighted units: input + 0.1 × cache read + 1.25 × cache write + 5 × output (list-price ratios).
- `--before <ISO>` (with `Z` or an explicit offset; an offset-less time is refused because it would read as local time) applies a frozen cutoff: root main-chain records at or after it are ignored, and a subagent transcript counts, whole, only if its first record is before it. A subagent still running at the cutoff therefore counts its later records too, so a snapshot taken later can report slightly more than a measurement taken nearer the cutoff.
- Per agent: turns, first-turn and final context, cache read and write, output, units, model, profile and task ID (from `Profile:` and `Task ID:` in the brief), `Skill` calls, tool calls naming the leaf entrance or a profile, and the `SubagentHandback` message length.
- First-turn attachment sizes use `attachment.content` (for `deferred_tools_delta`, the newline-joined `addedNames`; for `instructions`, the sum of `files[].content`), not the record's JSON length.
- Rollups: per profile, model, task ID, and gate. Task IDs `<node>/gate-<plan|impl>-r<N>` roll up to `<node>/gate-<plan|impl>`, and `<node>/fix-r<N>` to `<node>/fix`.
- Root: compactions, context median and maximum, and tool-result characters per tool.
- Transcripts are the host's format and may change; unparsable or non-object lines, non-numeric usage fields, content records without a string timestamp when a cutoff applies (they are skipped), and assistant records without usage or id are counted under "Unknown shapes" instead of failing.

Its tests run over a synthetic two-agent fixture: `node --test tests/usage-report`.
