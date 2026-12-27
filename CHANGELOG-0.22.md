# Changelog 0.22

Earlier releases appear in [CHANGELOG-0.21.md](CHANGELOG-0.21.md).

### 0.22.0

For users, in short:

#### 1. One form for handing over unfinished work

When an agent stops before its work is done (it reaches its tool-call limit, is blocked, is interrupted or fails), it hands over in one fixed form: [templates/handover.md](templates/handover.md), schema `doctrine-handover/1`. The form has a common core (what is done, what is open, the next step, the state of the branch) and a part for each of the 15 agent types. An implementer records its acceptance checks and interfaces, a tester its tests, a critic its candidate findings. The form travels in the result block as `handover`; the result itself stays `doctrine-result/1`.

#### 2. Asked once for what is missing

If a hand-over leaves out what a successor would need, the result gate asks the agent once to complete it. A resent report is accepted as it is; it is never blocked for the same gap a second time.

#### 3. Workflows pass hand-overs on whole

`implement-node` gives the whole hand-over to the fresh agent that continues the work. It does not restart an agent that reports itself blocked: the block goes back to root with its resume condition.

#### 4. A forest is done only when every node is named in a commit

`implement-node` and `swarm-roadmap` accept a forest as done only when a commit on its branch names each of its nodes. A node that no commit names gets a successor agent, unless the earlier agent reported a block. If a node is still unnamed, the hand-over lists it under `missing`.

#### 5. Earlier results stay valid

A ready result that has no hand-over is accepted as before. A blocked result without one is asked once for a hand-over, as in point 2. A hand-over written before this release, with its older `left` field, is still read.

#### Added

- `templates/handover.md`, `templates/handover.schema.json` (`doctrine-handover/1`) and `scripts/hooks/lib/handover.mjs`: the hand-over form, its schema and the check that names what is missing. The result schema allows a `handover` object.
- The result gate names hand-over gaps once, and `scripts/inbox.mjs` lists them as open items.
- Each of the 15 agent definitions in `agents/` names its hand-over part.

#### Changed

- `implement-node` continues a hand-over with a fresh implementer that receives the whole hand-over. A blocked implementer is not restarted.
- `implement-node` and `swarm-roadmap` require a commit that names each node of a forest. A successor is sent for unnamed nodes (`swarm-roadmap` allows up to 3, none at tier 1), and `handoff.missing` lists those still unnamed.
- Agent briefs and the report-inbox guide describe the hand-over.
