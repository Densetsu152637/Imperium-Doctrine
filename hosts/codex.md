# OpenAI Codex host adapter

Role: shared. Lane: codex. Load when: running Doctrine in OpenAI Codex, or mapping a host-neutral term to a Codex control.

Adapters change no policy, authority or priority; host system instructions and user settings take precedence. A control absent from the live tool list is unavailable. Host-neutral terms and the other adapters are indexed in `hosts/README.md`. Everything here follows the documented Codex formats and is unverified against a live host: the build is offline, so treat each path and field name below as a documented expectation and check it on first use.

## Loading

- `AGENTS.md` is the instruction entry. Codex reads it from the repository root (or the user-level Codex home); the installer places it there (`node scripts/hosts/host-install.mjs --pack <dir> --target <dir>`). It routes to the workflow files by relative link; resolve links from the file that holds them and read a linked section only when its trigger applies.
- Skills are `skills/<name>/SKILL.md` folders. The package also carries one generated stub per skill under `.agents/skills/<name>/SKILL.md`, the root Codex scans, and each stub points at the real file. The plugin manifest `.codex-plugin/plugin.json` names the `skills` folder.
- Root's personality is opt-in: it is not loaded unless the user adds `personalities/<name>.md` to the instruction file.

## Dispatch and agents

- Each Doctrine agent profile is generated as a Codex custom agent, `.codex/agents/doctrine-<name>.toml`, with `name`, `description` and `developer_instructions` (the profile text). The `doctrine-` prefix keeps them apart from Codex's built-in agent names.
- Root dispatches a leaf by asking Codex to run the named custom agent with the brief schema, then reads the result file the leaf writes. A leaf starts without root's conversation (fresh context).
- Where subagents are not available in the session, root executes each leaf role itself in sequence, loading the leaf entrance (`workflows/AGENTS.leaf.md`) and profile before the work and returning to root duties after.
- Cancel a running leaf with Codex's own stop control. Message a peer or a returned agent only through the Codex control that does so; where there is none, hand the text back through root.
- Run leaves in parallel only within the host's documented limit on concurrent agent threads, and never into one working tree (see Worktrees).

## Model and effort

Tiers inherit the host's model and effort: a generated agent file sets no `model` and no `model_reasoning_effort`, so Codex runs whatever the user selected. To pin a tier, write a tier override file (default name `doctrine-tiers.json`) and build with `node scripts/hosts/host-build.mjs --build --host codex --tiers doctrine-tiers.json`:

```json
{ "economy": { "model": "<codex model name>", "effort": "low" }, "specialist": { "effort": "medium" } }
```

Tiers are `economy`, `specialist` and `frontier`; keys are `model` (any non-empty name the host accepts) and `effort` (`minimal`, `low`, `medium`, `high` or `xhigh`). A tier absent from the file stays inherited. The builder rejects an unknown tier, key or effort. Never infer capability or ranking from a model name.

## Guards

This adapter ships no hooks yet: the hook seam is follow-up work, so each guard is a written rule that the agent follows and a reviewer checks. The registry marks every guard `text` for this host.

- Git guard: no force-push, no stash, no history rewrite, no commit or push outside the assigned branch. Codex protects `.git` in its sandbox; do not rely on that for these rules.
- Leaf guard: a leaf never dispatches, never pushes to a branch it does not own and never merges.
- Result gate: a leaf returns one result file in the schema before it stops.
- Intake gate, skill guard, output trim, prompt reminder and lesson capture: follow the owner file for each, applying it by hand.

A command-line `doctrine-check` that tests these rules after the fact is planned; until it exists, a reviewer reads the diff.

## Worktrees

Create one checkout per writer with plain `git worktree add <path> -b <branch>` under the worktree location in `guides/git-worktrees.md`, and remove it only after its branch is merged and clean.

## Hardware lock and CI

Assume no automatic lease. Before heavy runs, use the shared hardware fallback in `skills/ci-and-hardware/SKILL.md`. If session messaging is unavailable, tell root which resources need coordination. Use a host wait control if available or check the CI result before reporting success.

## Telemetry and usage

Use only the usage data the session exposes. When it is absent, follow the unknown-usage rule in `skills/dispatch/pool.md`. Give leaves a writable report location in the brief or use the inline result fallback.

## State

Unverified, offline build only. Not checked against a live Codex: the custom-agent TOML field names, the `.agents/skills` and `.codex/agents` locations, the `.codex-plugin/plugin.json` manifest, the effort values and the concurrent-thread limit. Fixtures in `tests/xhost/codex/` are written from the documented formats, not captured from a host.
