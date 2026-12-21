# Host adapters index

Role: shared. Lane: core. Load when: choosing or adding a host adapter, or mapping a host-neutral term to a host control.

Doctrine text is host-neutral: it names roles, tiers and controls, not tools. Each host has one adapter document that maps those terms to what the host offers, and one registry entry (`hosts/<id>/host.json`, schema `hosts/host.schema.json`) that says what the host loads, which guards it runs as hooks and how its package is built. An adapter changes no policy, authority or priority.

## Adapter documents

Adapter documents are named here as code spans, not links, because each is packaged only for its own host (and `hosts/generic.md`, the fallback, for every host).

| Host | Adapter | Lane | State |
| ---- | ------- | ---- | ----- |
| Claude Code | `hosts/claude-code.md` | claude | verified live; the plugin install is unchanged |
| Any host that reads AGENTS.md | `hosts/generic.md` | core | offline only |
| OpenAI Codex | `hosts/codex.md` | codex | unverified |
| Google Antigravity | `hosts/antigravity.md` | gemini | unverified |

A host with no adapter of its own uses the generic fallback. A control that is absent from the live tool list is unavailable, whatever the adapter says.

## Host-neutral terms

| Term | Meaning | Host mapping lives in |
| ---- | ------- | --------------------- |
| Dispatch | start a leaf with a brief and read its result | the host's adapter, section on dispatch and agents |
| Fresh context | a leaf starts without root's conversation | the host's adapter, section on dispatch and agents |
| Tier | economy, specialist or frontier capability class; agents default to economy or specialist | the host's adapter, section on model and effort |
| Effort | how much reasoning a model spends | the host's adapter, section on model and effort |
| Guard | a rule enforced by the host as a hook where it has hooks, else a documented text rule | the registry `guards` map and the host's adapter |
| Worktree | a separate checkout for one writer | the host's adapter, section on worktrees |
| Cancellation | stopping a running leaf | the host's adapter, section on dispatch and agents |
| Send-message control | message a listed peer or a returned agent ID; the agent-listing control resolves listed peers | the host's adapter, section on dispatch and agents |
| Hardware lock tool | the cross-session lease on cpu, ram, gpu, vram and disks | the host's adapter, section on the hardware lock |

Where a host has no native control for a term, its adapter says so and Doctrine's text rule applies.

## Adding a host

1. Add `hosts/<id>/host.json` (validated against `hosts/host.schema.json`) and an adapter document.
2. Tag the adapter document with the host's lane on its Role line, and keep host tool names inside it and out of core text.
3. Name the adapter document here as a code span.
