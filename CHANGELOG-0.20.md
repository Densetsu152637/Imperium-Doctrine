# Changelog 0.20

Earlier releases appear in [CHANGELOG-0.19.md](CHANGELOG-0.19.md).

### 0.20.0

For users, in short:

#### 1. Your requests are recorded automatically

A hook now writes down each message you send, also one sent in the middle of a turn or next to an automated check-in. The main agent cannot end its turn while a request has no state (taken, waiting, done or dropped). Thanks, greetings and simple answered questions close by themselves.

Limits:

- It checks that a request has a state, not that the state is true.
- After two refusals in a turn, the turn ends and the open requests are shown to you.
- One message with several requests counts as one until the agent splits it.
- Nothing is forced when a turn is interrupted, fails with an API error or the app is closed, or in print mode (`claude -p`).
- The agent records states with shell commands. If your permission mode asks before each command, you are asked for these too.
- Short excerpts are stored on your machine only, with obvious credentials replaced.
- It runs on Claude Code and Codex (on Codex tested only with documented input). Other hosts have the commands but no hooks.

To turn it off, set the plugin option `requestQueue` to false, or `DOCTRINE_REQUEST_QUEUE=off`.

#### 2. Stronger models need a stated reason

On Claude Code, the main agent's dispatch of an agent is refused if a Doctrine or general agent is given no model, or if any agent is given a model above the cheapest tier without a `Model reason:` line in its brief. For the top tier (`opus`, `fable`) the line must name a trigger or `owner order`, meaning you asked for that model. This applies to every project where the plugin is on, and to agents from other plugins too: you may see a refused dispatch that the agent then corrects. It judges the form of the reason, not whether it is true. Workflow scripts only get a reminder. To turn it off, set the plugin option `modelCheck` to false, or `DOCTRINE_MODEL_CHECK=off`.

#### 3. Eight new areas of guidance

- Listing what is installed and available: skills, workflows, agents and hooks.
- Files: choosing formats, checking exports and organising files safely.
- Planning a comparison before measuring it.
- Animation, edited video, voiceover and sound.
- Handing work to a host that cannot read your project.
- Checks that a request starts the right skill, and not for a nearby request.
- Shift handovers and teaching a practical skill.
- How-to handoffs for multi-step project procedures someone else will carry out.

#### 4. Changes for existing users

- Both checks above are on by default.
- Your messages now carry one added line naming open requests, and the agent may spend a short command to record each one's state.
- A new option, `queueWaitHours` (default 2), sets when a waiting request is listed as overdue.
- Projects that run the Doctrine docs checker now get an error for leftover merge conflict markers.

#### Added

- DCT-20/CATALOG. Listing installed and available skills, workflows, agents and hooks now records where each comes from, whether the host shows it enabled and what evaluation result exists for that revision.
- DCT-20/FILES. Everyday tasks has a procedure for files: choosing editable and print formats, checking that a workbook and its export mean the same as the source, and organising files by copying, with collision checks, an undo map and a verified copy count.
- DCT-20/MEASURE. A comparison plan saved before measuring: comparison, sampling rationale, exclusions and decision rule, with a result check and revisits held to the same criteria.
- Extend asset design to animation, edited video, voiceover and sound: editable sources, checks of the exported file and of its actual presentation.
- The writing guide covers handoffs to a host without an adapter: which operations it supports, a bounded text-only block, and a check that rejects a block its recipient cannot carry out.
- DCT-MODELS/1. A check now enforces model choice on Claude Code. A main-session agent dispatch is refused when a Doctrine or general agent gets no model, or any agent gets a model above Economy without a `Model reason:` line in the brief; at Frontier (`opus`, `fable`) the line names a trigger or `owner order`. It judges the form of the reason only. Workflow scripts get a reminder. The plugin option `modelCheck` (on by default) turns it off.
- DCT-QUEUE/2. The request queue is now a system instead of a rule. A hook records each of the owner's messages, also those sent in the middle of a turn or beside a check-in, and names the open ones in one line. The main session cannot end its turn while a request has no state: it is refused twice, then the open requests are shown to the owner. `ledger.mjs queue` takes, parks, closes and splits items, and waiting items come back when their agent reports or after two hours. The plugin options `requestQueue` (on by default) and `queueWaitHours` control it. Print mode (`claude -p`) records without holding a turn. Codex runs the same hooks; other packaged hosts have the commands only.
- DCT-20/DISCOVERY. Every skill that has a trigger case now has a nearby request with a different route, with a check that each host package delivers both and a bounded procedure for the live run on each host. Imperium is outside the host registry, so only its manifest entry and skill bodies are checked offline.
- DCT-20/PRACTICE. Everyday tasks: a shift handover procedure that reconciles every open item, and practical-skill teaching with a worked example, a new exercise and an independently checked answer key.

#### Fixed

- DCT-TRAIN-0.20.0. The docs checker now fails on a merge conflict marker left in any tracked text file.

#### Docs

- DCT-20/PLAYBOOK. A request for how to carry out a multi-step project procedure, to be done by someone else or later, now returns a handoff with inputs, owners, dependencies, decisions and stop points, and performs none of it.
