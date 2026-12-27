# Swarm trains

Role: root. Lane: core. Load when: a swarm builds forests of a plan or roadmap, or the owner says "zerg it", "zerg this" or "zerg the roadmap".

**Swarm or zerg.** The only difference: a swarm has a bounded tier, so it can afford more remote CI. A zerg is so fast that remote CI cannot keep up, so it runs fewer remote checks. Fewer means fewer remote runs, never fewer tests: the same suites run locally at every join, and nothing is finished or published without the full local run and the final remote run.

Every swarm that builds forests runs as a train, by the workflow [`swarm-roadmap`](../../workflows/swarm-roadmap.js). Where an older sentence about swarms differs, this file wins. Swarms that build no forests (review, research, ideas, media) keep their own shape.

## Sizes

A forest is servable when it is ready, or all its open parents are servable. The workflow counts them.

| | single | swarm | zerg |
|---|---|---|---|
| When | 1 servable forest, or tier 1 | 2 or more | a zerg word and 24 or more servable |
| Builders at once | 1 | tier 2: 6, tier 3: 12 | no limit of its own: all the plan can serve |
| Remote CI | one pull request, as always | may run at each join (`remoteChecks`) | once, at the end |
| Result | one pull request of one forest | one train per repository | one train per repository |

- **The word decides.** A zerg starts only on the owner's zerg word, never by a tier or by size. It needs no further question.
- **Threshold 24.** A tier 3 swarm with 12 builders at about 65 minutes each fills a join about every half hour, as long as one remote run takes. Two full rounds of it are 24 forests; from there on a remote run per join would queue and hold the work up. Below 24 a zerg word gets a swarm of the highest tier, and root says so in one line: "zerg: 9 forests, below 24, so a swarm of the highest tier".
- A swarm word at 24 or more builds 23 forests in dependency order. Root starts the ones in `next` as the following train, one after the other, until none is left.

## Plan review before the build

**Nothing is built before every forest and every node of the run was reviewed for defects.** This holds in every size: single, swarm and zerg.

- **What counts.** A node needs a verdict of a critic for its present content. The workflow compares the content itself. A node changed after its review, or a caller that only says "passed", counts as not reviewed. Notes are no part of the content.
- **A defect holds back only its own forest and what depends on it.** The rest starts. When no forest may start, the workflow starts no agent and says what is missing.

1. Which nodes: for a swarm the forests it will build, for a zerg all of them. `measure: true` lists what is missing in `review.held`.
2. `swarm-train.mjs plan-review close <plan> --state <dir> [--only <forests>]` divides them: one critic for up to 20 nodes, a forest never cut, and one critic for the edges between the parts. A small swarm gets one critic. Each checks that the requirement is complete, that every item can be answered yes or no, dependencies, paths against the code, contradictions, missing groundwork, security marks and forest size.
3. Run `doctrine:plan-check` with `mode: "gate"` and `close:` that output. All critics work side by side. Save the result to a file and run `plan-review record <file>`. It lists each defect by forest with the proposed correction.
4. `swarm-train.mjs nodes <plan> --state <dir>` prints `nodes` and `planReview` for the start.

**A defect found.** Start the run with the rest. Correct the plan, repeat steps 2 and 3 for the changed nodes, then `swarm-train.mjs admit <plan> --forests <ids>`. The forest joins the running train with its new content. A forest that was split, or that now needs one the run does not have, waits for the next train.

**A plan tool that keeps review records** (`reviews` in the plan, 0.6.0 or later) is the source instead: use its `review close` and `review record`, with the questions of step 2 in its `--request` file. `nodes` reads the records from the plan.

**Waived** needs the owner's own words and a reason, for one node as it is now: `plan-review waive <plan> <node> --words "<words>" --reason "<why>"`. Only root records it, never on its own judgement and never as a default. The final account shows each one. No agent may waive.

## Pipeline

- A forest starts as soon as its parents are **built**. It does not wait for their merge, tests, critics or repairs. A slow forest holds back only its own descendants.
- It branches from its parents' branches, or from the last train that compiles when that holds them. A forest that does not compile is not built.
- A rolling critic reads each built forest: its own diff, its acceptance items, at most 40 tool calls, no builds. A finding counts only with a concrete failing scenario. Nobody waits for the critic.
- One merger per repository joins built forests beside the builders, compiles and runs every suite. A red test becomes a finding by cause.
- Findings are repaired in batches beside later waves: an unjoined forest on its own branch, joined ones by area on a repair branch. The repairer first shows a test that fails, or disputes with evidence. The next join takes the repairs.
- A repair that changes an interface writes a notice. Builders of descendants read notices before each commit, and the join checks those descendants again.
- **The one case that waits:** an open critical or high finding, or a red test, in a foundation. No further descendant starts until it is repaired. A foundation is marked `foundation`, or has 5 or more direct dependants.
- The run ends when the plan can serve no more. Then come the last critics and repairs, the seam review, the security review and at most 3 repair rounds. It stops earlier when a round does not lower the open items.

After the last built forest a run needs at most the join under way, one join of the rest, the reviews (about 35 minutes), and one repair batch (about 25 minutes) with one more full local run. More only while something real is open.

## Security

- Every node says `security: true` or `false`. The workflow refuses a plan with a gap and lists the ids. A critic that sees a security boundary in another forest marks it too.
- Auditors read by area, at most 8 per repository, not one per forest. Every marked diff is read; an auditor that leaves files unread is followed by one for those files.
- Every commit that touches security files after the last audit gets an auditor again, merge resolutions, repairs and CI repairs included, in every size.
- Security forests may join the local train before their audit, because nothing leaves the machine. Nothing is pushed until the audit covers the head.

## Launch

1. Get the nodes: `node <Doctrine>/scripts/swarm-train.mjs nodes <plan folder>`. It reads `security` from the node field of plan schema 3, `foundation` from a line `foundation: true` in the node's notes, and lists nodes without a security value in `unflagged`. Notes give nothing else. Nodes that are blocked, deferred or behind an open gate wait for a decision, with their descendants. They are not failures: when the decision is made, start again with `resume`.
2. Run `swarm-roadmap` with `measure: true`. State its `start` line with the machine's load and lock status ([machine load](SKILL.md#machine-load)), for example: `zerg: 61 forests in 4 waves (20, 25, 10, 6), up to 25 builders at once; ...`.
3. Have the plan reviewed as [above](#plan-review-before-the-build).
4. Start it with `nodes`, `planReview`, `repos`, `stateTool` (absolute path of `scripts/swarm-train.mjs`), and `zerg: true` for a zerg word. Everything else has a default. For a plan too long to write into the call, `swarm-train.mjs launch <plan> --state <dir> --script <swarm-roadmap.js> --out <file>` writes a copy of the script that carries both; start that file with the other arguments. The state folder is `doctrine-swarm/<run>` in the Git common folder.
5. The train branch is `swarm/<run>`. Never name it `train/...`: that starts CI on push. Give `trains.<repo>.checks` when the suites of CI are not the right ones to run here.

**Real limits.** Free disk space, leases for builds and tests, the usage allowance and files that many forests write. When one binds, the run says which. More than 12 forests on one path are refused: plan a foundation forest that splits it.

**Several runs side by side.** One workflow run holds 16 agents at once and 1,000 in total. When `size.runs` is above 1, root starts that many runs with the same arguments and `runner: { number: 1..n, of: n }`. Run 1 leads: it alone joins, repairs and gives the final account. Each forest is claimed before it is built, so two runs never take the same one. If a run dies, `swarm-train.mjs release --state <dir> --runner <n>` frees its claims. On a host with one run the rest of the wave queues, and the start line says so.

**The plan tool hands out forests** when it has `next` and `requeue` (0.6.0 or later) and the plan has one repository: pass `planTool: { path, plan, into }`. The train adds only the start on a parent that is built but not merged. With an older tool leave it out: the claims of the state folder then divide the forests, and no other session may work on this plan meanwhile.

**Disk.** `builds: { mode: 'pool', targets: [<folders>], minFreeGB, maxWorktrees }` lends each shared build folder to one builder at a time. `mode: 'none'` lets only the joins compile. Below `minFreeGB`, or at `maxWorktrees`, no builder starts. Each join removes the worktrees this run made whose forest is in the train, and nothing else.

## Result, record and resume

- Every open forest ends in one state, with the reason and counts: `waiting`, `ready`, `building` (elsewhere), `built`, `merged` (into the train), `blocked` (a decision, or a defect of the plan), `deferred`, `failed`, `skipped` (because of its parent) or `abandoned` (two attempts). `done` is the plan's word for work in the base.
- Each has three marks. `critic`: none, running, open findings, clean. `tests`: none, red, green, skipped (with who and why; never counts as green). `security`: not needed, open, clean. A mark made on an older commit counts as none.
- The run is `finished`, `paused` or `unconverged`. Never call a train finished when the result does not.
- `swarm-train.mjs report` writes `report.md` and `report.json` in the state folder: start, end and findings per forest and critic, how many were real, red tests by cause per join, and the number of remote runs.
- `swarm-train.mjs status --state <dir> --repo <checkout> --train <branch> --name <repo>` checks every marker against Git and prints `resume`. Start a new run with it; finished forests start no agent. `progressAgeSeconds` tells a stuck test run from a slow one. Never use `resumeFromRunId` for a train: the order of its calls depends on time.
- **A record or argument of the swarm before trains** is refused, with its open pull requests listed. Finish those by the ordinary rules, mark them in the plan, then start the rest as a new train.

## Publication

The workflow never pushes, publishes or merges to a protected branch. Root does, under `doctrine:git-publication`:

1. First prove every platform this computer can, for example Linux in a container. The rest is in `unproven`.
2. Push the train and open **one** pull request per repository that lists the forests and node IDs. In a repository with release trains it is the release branch, or goes into the open one.
3. A red run: collect all failing jobs, `doctrine:triage-ci`, one repair, a delta critic, an auditor for security files, one push. A repair makes a new head and so one more run. Rerun failed jobs alone only for flakes and dead runners. Record each run with `mark remote <repo>-<n> --sha <sha>` and report the number.

**Remote CI at joins (swarm only).** Pass `remoteChecks: true`. While the run works, root repeats `next-join --after <n> --wait 540`, pushes that commit to the train's draft pull request, cancels the superseded run, and records it: `mark remote <repo>-<n> --sha <sha> --file <JSON { failures: [{ test, signature, cause }] }>`. The next join repairs those failures. Push no joined state that shows `securityPending`.

**"Then ship it"** covers push, merge and release only for the project the owner said it about, under the ordinary release gates. Without it the run ends with a finished, reviewed train.

## What a swarm train suspends

| Suspended inside the train | Replaced by, until |
|---|---|
| One pull request per forest; draft PR by the implementer | the train's one pull request |
| The critic gate per forest before its merge | the rolling critic, then the seam and security reviews of the train |
| Attack-first review and hand merge before a security forest joins a train | the audit that covers the head before any push; the merger merges until then |
| The same implementer and critic for a forest's repairs | batch repairs, until the train's pull request is open |
| Merge evidence and checks per forest | the join's test run on the train head |
| CI-first: no local suites | the join's runs, under a lease |
| At most 32 nodes per release train | the size of this train; the next ordinary train has the limit again |

**Never suspended:** the security review before anything leaves the machine, permissions, protected branches, publishing authority, the hardware lease, test strictness and private-data rules. Work outside the train keeps the ordinary rules at all times.

## A version that is not released

To try this from a branch while an older Doctrine is loaded, start the script by its path and pass `implementNode: { scriptPath: <branch>/workflows/implement-node.js }` and `stateTool: <branch>/scripts/swarm-train.mjs`. The registered `implement-node` of an older version does not know `buildOnly`, and an older `plan-check` does not know `close`; start that one by its path too. The older skills stay loaded in that session, so root reads this file from the branch.

## Hosts without a workflow runner

Root does the same by hand with the same tables: build-only briefs as soon as the parents are built, a critic at each hand-back, repairs in batches, one merger at a time, the marker script, the seam and security reviews, and the account of every forest.
