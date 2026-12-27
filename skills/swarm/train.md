# Swarm trains

Role: root. Lane: core. Load when: a swarm builds two or more forests, or the owner says "zerg it", "zerg this" or "zerg the roadmap".

A swarm that delivers forests builds one train per repository. One engine, `swarm-roadmap` with `trains`, runs it at every size; some parts switch on only for large runs. Swarms that build no forests (review, research, ideas) are unchanged.

## Sizes

A forest is reachable when it is ready, or every open parent of it is reachable. Gated and blocked forests and forests without acceptance checks do not count. The workflow counts them.

| | single | swarm | zerg |
|---|---|---|---|
| When | 1 forest, or tier 1 | 2 to 23 reachable | the zerg word and 24 or more reachable |
| Path | one builder, one critic, one pull request | one train, joined once at the end | one train, joined in waves |
| A child starts when | its parent is merged | its parents are built (from their branches) | its parents are in an accepted train |
| Critic | the normal gate | rolling, one per forest | rolling, one per forest |
| Repairs | the normal fix round | per forest, on its branch, before the join | per area, beside later waves |
| Train test runs | none | one, more only when red | one per wave |
| Final review | none | one seam critic when forests share files or interfaces, a diff is unread or a repair was medium or higher | seam review per risk area |
| Foundations first | no | no | yes |

- The zerg mode starts only on the owner's word, never by default, and no tier or intensifier selects it. It is not a stronger tier.
- **Threshold 24:** the host runs 16 agents at once and 6 are kept for the merger, critics and repairers. 24 is more than two rounds of builders; below it one join finds a common cause soon enough, above it later rounds would build on untested code.
- A zerg word below 24: say one line ("zerg: 9 forests, below 24, so an ordinary swarm") and run the swarm for the same task. At 24 or more, start without a further question.
- A swarm word at 24 or more: the first 23 in dependency order run and the rest are named. The larger mode never starts by itself.
- Before launch state one line: `zerg: 61 forests, about 6 waves, 10 builders + 6 others at once, CPU 30%, test runs take cpu/ram/disk leases`. Load and lock status follow the [machine load rules](SKILL.md#machine-load).

## Launch

1. A zerg first runs the plan review of the whole batch: `plan-check` (mode `gate`). Root edits the plan for its findings and passes `planReview: { revision, result: passed or waived, open }`.
2. Per repository create the train branch and its worktree. The name does not start with `train/`, which starts CI on push. Pass `trains: { <repo>: { branch, worktree, base, checks: [{ name, command, platform, where }], areas: [{ id, paths, risk }] } }`. `where` says how this computer proves the platform (native, container).
3. Pass `stateDir`, an absolute folder outside every repository, `stateTool` (the path of `scripts/swarm-train.mjs`) and `zerg: true` for the zerg word.
4. Every node needs `security: true or false`; mark shared bases `foundation: true`. A path that more forests claim than `shareLimit` is refused: plan one foundation forest for it.

The result names every open forest as `built`, `failed`, `skipped` (with the parent), `given up` or `not started` (with the reason), with counts. `status` is `finished`, `paused` or `unconverged`. Never call a train finished that the result does not.

## Waves and the end

- A join starts in a zerg when 12 forests wait, when a free builder needs a waiting parent, or when nothing builds. Foundations form the first wave with at most 3 writers, and it closes when each has an end state. In a swarm the one join waits for every critic and repair.
- A join merges, compiles and tests. Red causes are repaired by cause at most twice; what stays red is carried: forests it names hold their unstarted descendants, others go on, and the train is not finished while anything is carried. A train that does not compile after two repairs stops.
- Critics never block a builder. A critic reads one forest's diff against its acceptance items, at most 40 tool calls, no builds, and a finding counts only with a concrete failing scenario. A repairer first proves it with a failing test.
- After the last forest: the seam review, the security review, verification of disputed and final findings, then at most 3 rounds of one repair batch, one test run of the train and a delta critic. A round that does not lower the open items stops the run. Beyond the last critics the bound is one repair batch, one full local run and these reviews, plus the security delta after a repair, while something real is open.
- Security: every commit that touches a security forest after the auditor's last read, merge resolutions and repairs included, gets an auditor. The train is not finished and not pushed until the audited head covers it.

## Resume

Restart a train run with `node <stateTool> status --state <stateDir> --repo <checkout> --train <branch> --name <repo>` and a new run with its `resume` value. Do not use `resumeFromRunId` for a train run: its calls depend on completion order. Run one run per `stateDir`; `progressAgeSeconds` tells a stuck test run from a slow one.

## Publication

The workflow never pushes, publishes or merges to a protected branch. Root then follows `doctrine:git-publication`:

1. Prove every platform this computer can before pushing. The rest is listed in `unproven`.
2. Push the train branch and open **one** pull request per repository, listing the forests and node IDs. Where the repository uses release trains, the swarm train is the release branch or goes into the open one.
3. One remote run when green. A red run: collect all failing jobs, `doctrine:triage-ci`, one repair, a delta critic (and an auditor for security files), one push. A code repair makes a new head and so a new run; only flakes and dead runners rerun failed jobs on the same commit. Report the number of runs.

"Then ship it" covers push, merge and release only for the project the owner said it about, under the ordinary release gates. Without it the run ends with a finished, reviewed train.

## What a swarm train suspends

| Suspended inside the train | Until |
|---|---|
| One pull request per forest; draft PR by the implementer | the train's one pull request |
| The critic gate per forest before its merge | the rolling critic, then the seam and security reviews of the train |
| Attack-first review and hand merge before a security forest joins a train | the auditor covers the head before any push; the merger agent merges until then |
| The same implementer and critic for a forest's repairs | the train's pull request is open |
| Merge evidence and checks per forest | the join's test run on the train head |
| CI-first: no local suites | the join's runs are allowed, under a lease |
| At most 32 nodes per release train | the next ordinary train |

**Never suspended:** security review before anything leaves the machine, permissions, protected branches, publishing authority, the hardware lease, test strictness and private-data rules. Work outside the train keeps the ordinary rules at all times.

## Hosts without a workflow runner

Root runs the same policy by hand with the same table: build-only briefs in dependency order, one critic at each hand-back, repairs in batches, at most one merger, the marker script above, the wave rule, the seam and security reviews and the accounting of every forest.
