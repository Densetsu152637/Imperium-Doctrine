# Orchestrations

Host-neutral contracts and golden traces for the built-in workflows in [`workflows/`](../workflows). Each library script is the Claude Code adapter; an orchestration describes the same workflow in data, so a second host can be checked against the same expected behaviour. The check runs in Doctrine CI (`docs.yml`): `node scripts/workflow-trace.mjs` and `node --test tests/orchestrations`.

## Layout

```text
orchestrations/
  <name>/
    contract.json        the contract: args and returns (schema subset), phases, roles, tier rules, effects
    fixture.json         canned results by label (agents) and by child workflow name, plus the args under test
    trace.golden.json    the expected trace for every tier the contract lists
```

`<name>` is the script's name: one directory for each entry in `plugin.json` `workflows`. The test `tests/orchestrations/contracts.mjs` fails when the two lists differ.

## Contract

`contract.json` fields:

- `name`, `source` (`workflows/<name>.js`), `description` (one line).
- `tiers`: the intensity tiers checked (a subset of 1, 2, 3).
- `phases`: the script's `meta.phases` titles, in order. Checked against the script.
- `roles`: each role to a Doctrine profile (`doctrine:<name>`, with an `agents/<name>.md` file) and the phases it runs in. A child workflow is not a role.
- `args` and `returns`: object schemas in the orchestration subset (below). `args` mirrors the script's header comment, and the test checks the argument names and the returned keys against it.
- `tierRules`: one line per tier, stating the pattern the tier runs.
- `maxAgents`: a cap on the agent calls a tier may make. Every library script states "tier 1 is at most 3 agents", so each contract caps tier 1 at 3, except `swarm-roadmap`, whose children make the calls.
- `effects`: `writes` (`none`, `report` or `worktree`), and `pushes`, `merges`, `opensPrs`, which must all be `false`.

### The schema subset

Schemas use object (with `properties` and `required`), array (with `items`), string, boolean, number, integer and enum. A `type` may be a union with `null`, for example `["string", "null"]`, where a branch can return null. Other JSON Schema keywords are refused, so every schema reads the same in JSON Schema and in a Ratio package. Extra object properties are allowed.

## Fixture

`fixture.json` holds:

- `args`: the arguments under test. The harness adds `tier` for each tier the contract lists.
- `agents`: the canned result for each agent label, as the script builds it (for example `critic:<id>:r1`). A result is checked against the schema the script passes, so a fixture that breaks a schema fails the test.
- `workflows`: the canned result for each child workflow name. A `null` entry is a name the host does not register: the call throws, as a live host would, which exercises the script's fallback.

A label the fixture does not hold returns `null` and is reported as missing, and the check fails. Fixtures are complete for every tier, so a missing label means the fixture or the script changed.

## Golden traces

`trace.golden.json` maps each tier to the events the script made, in order. Each event has these fields, in this order:

| Field | Meaning |
| --- | --- |
| `phase` | the agent's `phase` option, or the current `phase()` title |
| `label` | the agent's `label`, or `workflow:<name>` for a child workflow |
| `profile` | the agent's `agentType` (null for a child workflow) |
| `tier` | the tier of the run |
| `isolation` | the agent's `isolation` option (null when unset) |
| `schema` | a 12-character hash of the agent's schema (null when unset) |
| `promptHash` | a 16-character hash of the rendered prompt (of the input, for a child workflow) |

The prompt hash is what makes the check bite: a changed prompt, label, profile, phase or schema changes the golden and fails the test. The golden is checked, never edited by hand. Regenerate it after a deliberate change, and review the diff before committing:

```text
node scripts/workflow-trace.mjs --write <name>
```

Within a `parallel` or `pipeline` barrier the branches run concurrently. Each branch's own calls keep their order (a verifier before its arbiter), and the branches are listed sorted by content, so the golden does not depend on timing.

## What the check proves

`node scripts/workflow-trace.mjs` runs each script in Node with shims for `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow`, `args` and `budget` (the script body runs as an async function, so its top-level `await` and `return` work). For every tier it checks:

- the golden trace equals the run, event for event;
- the fixture holds every label and child workflow the run asked for;
- the return value conforms to `returns`;
- each agent event's profile is a role of the contract, and each phase is a contract phase;
- a tier with a `maxAgents` cap makes no more agent calls than that cap.

It does not prove that the workflow works against a live model or a real repository. The canned results stand in for agents, and the trace shows the workflow's shape, not its answers. Live behaviour is covered by the workflows' own runs and by their critics.

## Parity with other hosts

Each contract is the target for a second host. The Ratio adapters (`orchestrations/<name>/main.ratio`, WF-DCT/RATIO) must produce the same golden trace for every tier, with prompt hashes equal. Until they exist, this Node harness is the only parity check, and the contract is a description of the Claude Code scripts.
