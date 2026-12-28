# Changelog 0.24

Earlier releases appear in [CHANGELOG-0.23.md](CHANGELOG-0.23.md).

### 0.24.2

For users, in short: a swarm train shows with one build per forest that its security tests fail without the code they guard, removes no worktree in use, and repeats no finished repair.

#### Changed

- **One build per forest shows that guarded tests fail without their change.** By hand, 115 of 202 tests of a real run stayed unproven. Now the builder records an undo (`swarm-train.mjs undo`): a checked patch that switches off what its tests prove. The join gets the exact commands, builds once and sees each fail, within `proofMinutes` (20); the next join does the rest. A failed undo goes to a repairer. Only a recorded undo counts as proof, so a train of 0.24.1 owes its guarded tests again.
- **A join without its lease queues for the lock when nothing else is left**, instead of ending the run after three quick refusals.

#### Fixed

- **A join no longer removes the worktree of a builder or repairer that has just started.** `swarm-train.mjs clean` now asks for a built forest, or an item fixed by a commit of the repair itself.
- **A finished repair is not done again.** The id of an item decides which check a repairer answered, no longer the full wording, which most shorten.

### 0.24.1

For users, in short: a swarm train or zerg no longer spends repairs on what only hosted CI, another machine or a person can show, and says for each open entry who has to act.

#### Changed

- **What a run cannot show no longer keeps it from ending.** An acceptance item that begins with `remote:` or `manual:`, or is only "CI green", is listed for every built forest, starts no repair and does not count as open work. Only the text of the plan makes it such an item. A finding of a critic about the code behind it is repaired like any other.
- **Each entry of `open` has a `standing`:** `unrepaired`, `repaired` (no later run has shown it), `root`, `remote` or `manual`.
- **One line of documentation for a file of another forest needs no repair of its own.** A builder asks with `ask --line`, and the join adds all such lines in one commit. The path decides: Markdown files of the documentation, changelogs and READMEs, never one that may instruct an agent. A critic reads the commit, and an auditor does when a security forest owns the file. Every other line, versions and list entries too, stays refused and is repaired as before.
- **A join takes in the integration branch when it has moved,** before its suites run, and names the commit in `baseMerged`. A following train stands on a fixed commit and does not.
- **A file that only root changes becomes a question.** `questions` in the result lists the file and the change, also when a repair meets it and after a resume. Builders, repairers and mergers are told not to work around it, for example with an own copy of a package.
- **Only the join of a swarm or zerg takes a hardware lock and compiles.** Builders, repairers, critics, auditors, verifiers and the small command agents take none and start no compile, build, test suite or benchmark. They name every open check and every new or changed test with the acceptance item it proves, or say why there is none, and the join runs them on the exact head; for builders this replaces a local proof and seeing the test fail first. `builds.mode: 'pool'` now lends its folder to the join. A single forest outside a train keeps its rules.
- **A new test counts only when the join saw it run.** The join reports each named test with its result. One without a pass, or whose suite did not run, is a finding and stays owed, also over a resume, and no following train starts on it. One rule in `scripts/swarm-train/named-tests.mjs` decides this for the workflow and for `status`, from records that nothing overwrites; a second reply to one join no longer hides a red test of the first. For security code the join also shows once that the test fails without the change it guards. This holds for a security forest or repair, a change at a security boundary, every test that takes the place of such a one, and in doubt. When a verifier holds that such a test rightly passes without its change, root decides and may record that with `swarm-train.mjs exempt`. The result, `report` and `launch` list every such record. A merger names suites by the short ids of its prompt, so no wording has to match; a report that names no suite that ran is asked for once more, without another run of the suites, and never starts a repair. Critics judge by reading whether each acceptance item has a test, and whether that test is named, registered and able to fail.
- **One merger makes the train compile.** It repairs the compile errors itself, without repair agents or branches, and one successor goes on where it hands back. It may weaken no test, and a contradiction between two forests becomes a finding. The seam critic reads its commits.
- **No agent of a run waits.** A join whose lease is refused hands back at once and is asked again when another agent ends; when nothing else is left, the run pauses after three refusals. The agents that listened for the other runs of a zerg are gone. A run that has nothing left to do until another run ends now pauses and names the forests, and root starts it again.
- Folders in the call may end in a slash. The launch page says what "without exact paths" means, which keys of a check are read, and that the child script lies in the state folder.

#### Fixed

- **The research orchestration loads under Ratio 0.12.** That version allows `eval.script_tool` only in a test block, so the strict research tools are scripted there.

### 0.24.0

For users, in short:

#### 1. A plan is built as a train

A forest is a group of plan nodes that one agent builds together. When you ask for a swarm on a plan, `swarm-roadmap` now builds its forests as a train: each one starts as soon as the forests it depends on are built, a critic reads each one while others are still being built, one merger joins them and runs the tests on your computer, and defects are repaired in batches. At the end the main session publishes one pull request per repository instead of one per forest. A small plan, or one with a single forest that can start, still becomes an ordinary single run.

#### 2. "Zerg it" for large plans

A swarm builds at most 6 or 12 forests at once, by its tier. A zerg has no such limit: it runs as wide as the plan, the computer and the usage allowance permit, and starts remote CI once, at the end. It needs at least 24 forests that can start and your own word for it, such as "zerg it". It is never chosen for you.

#### 3. How to start one

Give the session your plan and say "swarm this plan" or "zerg it". The session first has the plan reviewed, then shows a measured start line with the number of forests and the width, and then starts. The steps and one complete call are in [skills/swarm/launch.md](skills/swarm/launch.md), the rules in [skills/swarm/train.md](skills/swarm/train.md). An interrupted train goes on from what it finished.

#### 4. The plan is reviewed before anything is built

Critics read every node first. A **block** is a defect that would make the work fail, such as two forests that create the same type, or a promise that no check covers. It holds back its own forest and what depends on it, until the plan is corrected or a critic takes the block back. Everything else is a **remark**: it stops nothing and goes to the builder, who has to answer it. Only you can waive a review, in your own words and for one node.

#### Known limits

- No complete train has run on a real project yet. The proof so far is tests with scripted agents and temporary Git repositories.
- The time and the cost of a train are not measured. A zerg can use a large part of a usage allowance in a short time.
- Several runs side by side were tested on one computer only, without real builders.
- The hand-out through a plan tool needs its `next` and `requeue` commands and was tested with a stand-in.
- With 105 forests and 300 repairs, `status` took about 6 seconds. Removing 105 finished worktrees takes several `clean` calls, because one call removes for about 10 seconds.
- The old way of one draft pull request per forest is gone, with the arguments `stack`, `handoffOnly`, `assignments` and `replyFormat`. A record of such a run is refused with instructions.

#### Added

- Plan review flow (inert until the pinned plan tool has `review`): `plan-check` gate mode takes the `review close` output and runs one critic per part.
- A Claude Code Stop reminder names your plan nodes that wait for review, once per set; the result gate names, once, an implementer's unrecorded open points.
- Rules for plan review once per batch, at its end, and for `--waive` on the owner's order.

#### Changed

- **Every roadmap swarm is a pipelined train, and "zerg it" removes its width limit.** `swarm-roadmap` now builds every forest a plan can serve: a child starts as soon as its parents are built, a rolling critic reads each forest without blocking anybody, one merger joins and tests locally beside the builders, and findings are repaired in batches. Root publishes one pull request per repository instead of one per forest. A swarm is bounded by its tier and may run remote CI at each join; a zerg (from 24 forests, on the owner's word only) runs as wide as the plan allows, over several runs side by side, with one remote run at the end. Every forest ends in a named state, and an interrupted run resumes from markers (`scripts/swarm-train.mjs`). The old path, one draft pull request and critic gate per forest, is removed with its arguments `stack`, `handoffOnly`, `assignments` and `replyFormat`; a record of an old run is refused with instructions. The rules a train suspends are in `skills/swarm/train.md`.
- **The plan review and a train lose less.** A critic sees every open node that names the same file or folder, `record` lists what a critic called a block but did not prove, an unanswered hand-out no longer skips the final reviews, two runs never pass the worktree limit together, and an audit covers generated files and commits after the last repair marker.
- **A roadmap swarm builds nothing that was not reviewed for defects first.** `swarm-roadmap` starts a forest only when each of its nodes has a critic's verdict for its present content without an open defect; a claim such as `result: passed` starts nothing. A defect holds back its own forest and what depends on it, and the corrected forest joins the running train. `swarm-train.mjs plan-review` divides the plan among critics and keeps the verdicts, `admit` lets a corrected forest in, and a waiver needs the owner's words and a reason. Forest states and the marks for critic, tests and security use the words of the plan tool.
- **Only what blocks holds a forest back in the plan review.** A closed list of six lines says what blocks, and the finding must name its line and the concrete failure; the script counts everything else as a remark. A remark goes to the builder and the rolling critic, and without an answer it is a low finding of the train. A changed node that was fully read is judged again only for its changes and open blocks; a block ends only when a critic answers its id with a reason, and whatever is left out is listed. For a plan tool that keeps its own reviews, `plan-review remarks` keeps the remarks. `plan-review record` prints the blocks and the number of remarks. Passes recorded before stay valid; older findings block until `plan-review close --again older` sorts them.
- **A swarm train proves what it says it finished.** A joined state counts as tested only when every named suite ran on that head; a unit the merger does not name is looked up in Git; a red test keeps its two attempts when its message changes; an interrupted run gets back its own started forests, late repairs, unmet checks and audit findings; a refused lease pauses the run only when nothing else can work. `skills/swarm/launch.md` holds one complete call, and `swarm-train.mjs launch` carries a large plan into it. A plan may name hook files, where a builder adds single lines without a path conflict.
- **A file missing from a forest's path list no longer stops its builder.** The builder asks with `swarm-train.mjs ask <path>` and gets the answer at once: the file, when no other forest has it, or the name of its owner. A refused change becomes one finding that is repaired after the join, and the finished work is kept. One file at a time and five for each forest; the result and the record list every request, so that the plan can be corrected. The plan review treats a merely missing file as a correction, not as a defect.
- **A swarm train closes the gaps its second review found.** What a builder of a run beside the lead left open reaches the lead. A suite may stay unproven only when the project says this computer cannot run it, and its forests are then `skipped`, not green. An audit that does not cover its area is not repeated without end. A joined state with an open hole or an unaudited security repair is not offered for a push. A plan defect stays until the plan or a critic answers it. A repaired red test stays open until its suite ran again, also over a resume, and a lead joins what is built before it pauses for a silent run. `swarm-train.mjs` now carries the plan review, a resume and a following train in script copies, so nobody types them, and each remote failure is repaired once.
- **A swarm train refuses what it would have ignored, and carries plans of any size.** An unknown setting is refused with the known names, and `builds.rule` gives every builder, repairer and merger one more limit. Git, not the repairer, says whether a repair changed a file of a security forest. A copy too large for one script file is launched in checked part files, with the matching `implement-node` beside it. A child that cannot start pauses the run and costs no forest an attempt. A shared file is a collision only when the finding names what collides. `crates/x/` and `./crates/x` are one path, unreadable paths are named, a review batch without an answer is sent again, and `measure` says when the run is a single one that opens a pull request.
- **A swarm train closes the gaps its third review found.** A following train starts only from a finished one, not from one that is merely green. A builder cannot record a forest without answering its checks. Where the project names no checks, a reader confirms that a suite cannot run here, and no train with an unproven suite is called green. A remote failure that returns after its repair, or that a join without a test run heard of, stays open. An error in the final phase no longer loses the account. A plan of one repository may leave the repository name out, and a misspelt name is refused. Lock files belong to no forest.
- This repository's CI no longer runs on a pull request into a `release/**` branch; the release train's pull request into `main` runs every job on every system.

#### Fixed

- **A swarm train of more than 100 forests resumes in seconds, and a third train knows the first.** `swarm-train.mjs status`, `contained`, `clean` and `launch --after` asked Git one question for each pair of commits, which passed the time limit of a command from about 50 forests on. They now read the history of a repository once and answer from it; the answers are the same. A shallow or damaged clone is named as `gap`, and a checkout that does not know the joined state is refused. A following train keeps the chain of all trains it stands on, checks each of them again, and refuses a broken link by its name.
- **Several runs that claim work at the same moment no longer lose a forest on Windows.** A marker that another process has open is written again for a bounded time, and a run keeps a forest that the plan tool already names as its own. A following train refuses one whose forest was repaired after its last join.
