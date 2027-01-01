---
name: code-audit
description: "Run or extend the repository's bounded source-only Code Audit CLI and interpret its guide coverage and uncertainty."
---

# Code Audit

Use this skill when the user asks to run, interpret or extend `scripts/code-audit.mjs`.

## Run an audit

From the Doctrine repository root:

```powershell
node scripts/code-audit.mjs .
node scripts/code-audit.mjs . --json
node scripts/code-audit.mjs . --before ..\previous-checkout --json
node scripts/code-audit.mjs --capabilities
```

The first two commands scan the current checkout; `--before` compares two roots; `--capabilities` does not scan source. The scanner is read-only, source-only and bounded. Findings are advisory. Exit 0 means the bounded run completed, not that the repository passed a quality gate. Exit 2 means an input, option, or scan-limit error occurred; report that incomplete coverage clearly.

## Read the report

Start with `summary`, then inspect each finding's rule, repository-relative path, positive line, evidence reason and optional correction. Do not present a finding as proof of runtime behavior or a security defect unless the rule's static evidence establishes that claim. `coverage.guides` lists every language guide, its rule mapping, and the capability statuses and reasons advertised by each matching source pack; the status is partial rule coverage or unsupported. `packs` carries per-rule applicability and abstentions for the files actually scanned. `coverage.unsupportedFileCounts`, `coverage.unresolved`, and `coverage.scanErrors` show what the scanner could not inspect or resolve.

A partial guide status means only that one or more advisory source signals exist. It does not establish full guide compliance, and it does not mean the corresponding language files were scanned. Unsupported guide status is an explicit gap. A rule that abstains on malformed or ambiguous syntax must remain an abstention in the handoff.

## Extend a guide pack

Use the existing literal module list in `scripts/code-audit/core/registry.mjs`. New rules name a known `guide` slug, one or more language IDs, and the exact guide reference that supports the recommendation. State the evidence boundary in the rule reason. Keep rules deterministic, bounded, source-only and read-only. Do not infer semantics from token presence.

Add a sandboxed fixture under `tests/code-audit/` that shows a positive case, a genuine nearby case that should not trigger, and malformed or unknown evidence that must abstain when relevant. Import `../sandbox-home.mjs`, create temporary roots, and clean them in `finally`. Update the registry test if a guide slug is added. The fixture should fail against an intentionally wrong rule result before the repair is accepted.

Full CLI and rule API details live in [the Code Audit reference](../../scripts/code-audit/README.md).
