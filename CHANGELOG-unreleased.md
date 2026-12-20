# Changelog: unreleased

- DCT-ORIGWF/9, `inbox --findings`. `scripts/inbox.mjs --findings <task-id> [--pointer <line>]` lists the findings of a task's newest result file: the block's findings array, else its false or null verdicts as `V<n>`; a file with no block lists its `F<n>`, `D<n>` or `R<n>` headings. `--pointer` checks the leaf's pointer line against that file and exits 1 on a mismatch. The script accepts nothing. The [dispatch skill](skills/dispatch/SKILL.md) names it, with a prose fallback. `--help` is added. Tests: `tests/hooks/inbox-findings.test.mjs`.
