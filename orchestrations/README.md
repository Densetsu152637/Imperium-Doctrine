# Orchestrations

The [`workflows/`](../workflows) scripts are Claude Code adapters. Host-neutral contracts and golden traces let maintainers check other hosts against the same behaviour. Doctrine CI (`docs.yml`) runs `node scripts/workflow-trace.mjs` and `node --test tests/orchestrations`.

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
- `phases` lists `meta.phases` titles in order. The script must enter every listed phase and no others, using `phase('<title>')` or an agent's `phase: '<title>'` option.
- `roles` maps roles to Doctrine profiles (`doctrine:<name>`) and phases. `contractProblems` checks the `agents/<name>.md` file and declared phases. `traceProblems` requires every `agentType` to match a role and each call's phase to belong to that role. Calls need a phase whenever the script declares phases. Child workflows are excluded. The header has no roles to compare.
- `args` and `returns` use the object schema subset below. Tests compare argument names and type families (string, number, boolean, array, object) with the script header. `integer` counts as number and `[string]` requires string items. `required` lists exactly the arguments whose header lacks "optional" or "default". The header's return shape must match all top-level keys, including early returns. Prose does not count.
- `tierRules` describes each tier in one line. Tests compare only header tier-1 agent counts with `maxAgents`, leaving these descriptions unchecked.
- `maxAgents` caps calls per tier. [The contract tests](../tests/orchestrations/contracts.mjs) pin each tier-1 cap by name in `TIER1_CAPS`. Every header count must match. The parser recognises "tier 1 ... N agents" (including caps and upper bounds), "tier 1 default N" (implement-node) and "tier 1: N ... plus one judge" (innovate's N lenses and judge).
- `childBudget` maps each child to its allowance field, e.g. `"implement-node": "agentBudget"`. In pr-backlog-sweep, `tier` selects triage-ci's one-agent tier 1. At capped tiers the check runs each resolved child with its own script and fixture, using the parent's tier and allowance, plus `kind` and `maxRounds` for `fix-round` because conflicts skip classification. Actual child calls count toward the parent's cap alongside direct calls. Tests flag overspending, allowances beyond the remaining budget or child's tier-1 cap, missing entries or fixtures, nonpositive or invalid allowances, stopped runs and grandchildren.
- `effects` describes direct actions. `writes` is `none`, `report` or `worktree`. Only implement-node declares `pushes` and `opensPrs` for its feature branch and draft PR. A PR handoff leaves unresolved work for root to route to the same recorded workers. This also applies when capture-rule or review-fix calls it as a child. Every workflow sets `merges` to `false`.

### The schema subset

Schemas use object (with `properties` and `required`), array (with `items`), string, boolean, number, integer and enum. A `type` may be a union with `null`, for example `["string", "null"]`, where a branch can return null. The script validator refuses other schema keywords and accepts extra object properties. Ratio typed records reject extra properties.

## Fixture

`fixture.json` holds:

- `args`: the arguments under test. The harness adds `tier` for each tier the contract lists.
- `agents` maps script labels such as `critic:<id>:r1` to results. Each result must satisfy the script's schema. An explicit `null` simulates agent failure, passes through unchanged and skips schema validation.
- `workflows` maps child workflow names to results. An explicit `null` simulates an unregistered name, throwing to exercise fallback.

Every tier needs complete fixtures. A missing label returns `null` and fails the check.

- Optional `failures` holds named early returns. Each case sets `tier`, overrides `agents` (`null` for failure), optionally overrides `args` and `workflows`, and pins ordered `labels` and `return` fields in `expect`. Tests enforce `returns` on these cases without golden traces. Every orchestration has a case. Separate cases cover failed reviewers, scouts, classifiers, researchers, lenses, judges and synthesizers.

If a script throws, the check reports the error, reached labels and gaps, then continues with the next orchestration.

## Trust boundary

`node scripts/workflow-trace.mjs` runs on every pull request in `docs.yml`. The script source it executes is the pull request's own copy of `workflows/<name>.js`, so a pull request can change what runs here. The job holds a read-only token and `persist-credentials: false`, as for every other test it runs, and a pull request can already change test code in the same job, so this step adds no privilege. The check never treats the source as trusted merged code. Two rules bound it:

- The meta literal is parsed by the docs checker's rule-16 parser, never evaluated, before the script runs. A non-literal meta (a call, an assignment or a variable) is refused and the script does not run.
- The contract's `source` must be `workflows/<name>.js`. A contract cannot point the harness at another file.

Recorded exception: the harness runs each script's body with the `AsyncFunction` constructor, the async form of `new Function`. The JavaScript guide says never to pass untrusted strings to `new Function`. This use is an exception, with this reason: the input is the repository's own script (or the pull request's copy of it, as above), not runtime or user input, and a trace needs the script executed in-process. `vm` is not used because it is not a security boundary either, so it would not make the run safer. The exception covers this harness only.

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

Use `workflowReplies[name][input.id]` for per-node reports. A missing id fails the call. Use `workflows` for a fixed reply or `null` if the name is unavailable.

## What the check proves

`node scripts/workflow-trace.mjs` runs each script in Node with shims for `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow`, `args` and `budget` (the script body runs as an async function, so its top-level `await` and `return` work). For every tier it checks:

- the golden trace equals the run, event for event;
- the fixture holds every label and child workflow the run asked for;
- the contract and the fixture are valid before any script runs (an invalid contract is reported as it is, and no script is executed for it);
- the return value conforms to `returns` (when the script finished without an error);
- each agent call names an `agentType` that is a role of the contract, and each phase is a contract phase;
- a tier with a `maxAgents` cap has no more agent calls than that cap, counted as the agent calls the script makes directly plus the agent calls each child run makes when the harness runs it (`childBudget` names the allowance field the parent passes), and no child may exceed its allowance.

The harness's own code returns errors as values: a script error, a missing fixture or a broken schema is a problem on the run, not an exception that stops the CLI.

It does not prove that the workflow works against a live model or a real repository. The canned results stand in for agents, and the trace shows the workflow's shape, not its answers. Live behaviour is covered by the workflows' own runs and by their critics.

## Parity with other hosts

The Ratio adapters must reproduce their JavaScript golden traces and prompt hashes in every tier. See [Trace parity](#trace-parity) for CI coverage.

## Portable runner

Use Node from a trusted checkout or a generated Codex or Antigravity package. The runner executes the installed workflow JavaScript in process. Treat the package, project, profiles, arguments and working directory as trusted inputs. A preview still executes the workflow itself. Never run a pull request's copy with credentials.

```sh
node scripts/workflows/run.mjs --backend fake --all
node scripts/workflows/run.mjs innovate --host codex --print-plan
node scripts/workflows/run.mjs innovate --host generic
```

The first command selects the packaged host automatically (generic in a checkout), checks the golden traces, replays the contracted workflows at every intensity tier with their canned agent and child-workflow results, and reads metadata for any workflow without a contract. The second prints the argv arrays reached with canned answers, using `<private>` for the generated directory. A missing fixture answer yields null, so later calls that depend on it may be absent. Plans never start child processes. Treat output as private because some backends include prompts in argv. The third command runs from the checkout and shows phases and roles for manual execution.

Live CLI integration is unverified. Supply `--args` with JSON following the workflow's header and remove `--print-plan` only when ready to spend the configured host's credentials and budget. Codex uses `codex exec` in workspace-write mode. Antigravity uses `agy` and also offers `--backend gemini-cli` for Gemini. A directly executable CLI must be on PATH. Windows shell wrappers are unsupported. The default limit is 100 agent calls across the workflow tree. Override with `--budget` and a positive integer. Gemini can retry one invalid response per call. A backend failure sets `error` and a nonzero exit. There is no resume or progress UI. Required tools still need to be available to the child, including Imperium MCP and hardware leases for `shepherd-local`.

Model parameters in the portable runner use `economy`, `specialist` or `frontier`. Omitted models use the agent profile tier. The host supplies the default model unless mapped. Set `DOCTRINE_TIERS` to a host-builder tier override JSON file, otherwise the runner looks for `~/.config/doctrine/tiers.json`. For example, `{"economy":{"model":"flash","effort":"low"}}` selects a model and supplies Codex effort. Google backends ignore effort. Workflow intensity (`args.tier`, 1 through 3) is independent of model tiers.

For isolated calls set `DOCTRINE_WORKTREE_ROOT` to the absolute storage root outside the checkout. Start in the intended project with the agreed remote tracking ref already fetched (default `origin/main`). Each writing workflow uses its own branch below `Git-Worktrees/<repository>/feat/`. In `migrate`, each numbered writer gets an independent tree. Its matching validator runs there. The residual and integration reviewers receive all partition snapshots, including paths, tracked diffs and untracked names. Uncommitted edits prevent a verified migration until root commits and verifies them. A clean no-op requires no commit. Other concurrent isolated writers require separate child workflows. The runner removes only a clean tree still at its original commit. It leaves branches intact and reports state, tracked diff and untracked names under `worktrees`. Codex leaves edits for root to inspect and commit. If you provide an existing checkout in workflow arguments, you manage its isolation and cleanup yourself.

Maintainers regenerate the Claude fallback after mapping changes with `node scripts/workflows/tiers.mjs --write` and verify it with `node scripts/workflows/tiers.mjs --check`. Compare the per-call model baseline and backend tests with `node --test tests/xhost/workflow-tiers tests/xhost/workflows`.

## Ratio packages

The eight Ratio adapters in `[ratio.packages]` accept JSON arguments and return JSON reports. They use typed Doctrine agents through `std:workflow`. Writer packages report local worktree changes and require critic convergence before any `agents.merge` call.

The `ratio` CI job builds pinned Ratio v0.9.0. `node .github/ratio-packages.mjs <ratio program>` checks each package and requires a passing test. To check one package from the checkout, run the following commands.

```sh
ratio check orchestrations/migrate ratio/wf_support
ratio test orchestrations/migrate --with ratio/wf_support
```

These packages are experimental pending the Imperium pack loader. The Innovate replay decodes the fixture's `test` field as `experiment`, since Ratio reserves `test`. The judge brief retains the original key. Missing and failed replies remain failures.

The adapters use the caller's permissions. With `baseSha` present and `commitOnly` off, the single-node Ratio adapter tells the draft writer to confirm its coordinates before writing. The chain adapter validates a full SHA. Root retains readiness and merge. Roadmap keeps open PR and handoff reservations for root after an invalid child ID. Live reservation and package lookup remain unverified.

### Trace parity

`node .github/ratio-parity.mjs --verify <ratio program>` reads testing-host tapes. The fake host records each dispatch and its branch.

| Compared | By |
| --- | --- |
| order, nested concurrent grouping and count of calls; phase, label, agent, isolation, model role, prompt hash | the tape |
| child operation name, argument hash, and concurrent starts | the tape |
| returned result or shared handoff fields, and the Ratio roadmap dispatch target | `ratio test` |

The verifier runs all eight packages at every contract fixture tier. Triage also uses `checks.fixture.json` to reach agents. The roadmap fixture checks JavaScript's `implement-node` selector and Ratio's `user:implement-node` target. JavaScript tests cover both fallback outcomes.

Change review compares exact-head validation routing with no new dispatches. Implement-node compares the shared commit-only, no-builds path. Separate tests check each host's default writer authority and root handoff envelope.

The verifier rejects changes to call count, prompt, model role, nested concurrency, and child input or dispatch target.

The Innovate smoke test records five native-adapter start attempts that the testing host refuses. Effort and general workflow failure fixtures are beyond this comparison. The default JavaScript reply format continues to allow extra fields and keeps its existing goldens.

### Strict reply format

Pass `replyFormat: "ratio-strict-v1"` alongside the workflow's usual arguments. The eight packages above support the format on their mirrored routes. For example, run a fixture offline with:

```sh
node scripts/workflows/run.mjs migrate --backend fake --args '{"transform":"Rename a caller","tier":1,"replyFormat":"ratio-strict-v1"}'
```

The portable runner sends the exact JSON schema with the Antigravity backend. Codex and Gemini CLI cannot forward this schema as written and reject the opt-in before dispatch. The opt-in covers single-node implement-node calls, standard review and exact-head validation-only routing, and the mirrored migrate, innovate, research, triage-ci, swarm-review and swarm-roadmap workflows. Use the default format for implement-node chains, improvement review and small-diff review. Both hosts reject v1 chains before any worker dispatch.

A strict roadmap passes the version and requests a single-node receipt from implement-node. The receipt keeps the reviewed revision, PR or worktree location, acceptance and root handoff. Stacking requires a matching receipt for the assigned branch with a reviewed commit, no unresolved findings, and a pass for every requested check. A malformed receipt or an open PR, handoff or pushed branch keeps the launched write scope reserved.

The native compiler exports the schema of each typed report, including the roadmap child receipt. The strict JavaScript adapter uses these schemas on its actual calls and checks closed records. Innovate accepts `experiment` on the wire and carries it into its existing `test` field for the judge. Implement-node can omit `pr` when no draft exists. The existing formats continue to accept and return extension fields where they did before.

Pinned CI compares strict schema and prompt hashes, call order and concurrency against the strict goldens at every fixture tier, including check triage and validation-only review. A schema-only mutation that still permits the fixture must fail the comparison. The physical Ratio delegation target remains a separate check from the logical child receipt.

Shared prompts for innovate, migrate, and commit-only implement-node live in `prompts.json`. Use `--write` to regenerate prompts and fixtures. A Node test checks that they are current.
