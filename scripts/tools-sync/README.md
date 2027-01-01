# Imperium-Tools mirror

Role: shared. Lane: claude.

The `scripts/` mirror is pinned to Imperium-Tools `0.5.1` at `f28cd97865683a2a0c4beed99ca8246bafaecb0a`, embedded under `plugins/imperium-tools/tools/`. Preserve the existing script paths for Doctrine callers; change Tools-owned files in the embedded source and update this mirror and lock together.

- `node scripts/tools-sync.mjs` checks the mirror against `scripts/imperium-tools.lock.json` offline.
- `node scripts/tools-sync.mjs --verify` checks every mapped file against embedded source, including file names, SHA-256 digests and tracked file modes. It does not contact another repository.
- `node scripts/tools-sync.mjs --version <x.y.z>` remains an explicit legacy migration path. It fetches the external release and rewrites the mirror and lock; do not use it for routine synchronization or until the parity gates approve that migration.

The current `0.5.1` mirror covers [plan](../plan/README.md), usage-report, [changelog-assemble](../changelog-assemble/README.md), context, retire, fresh-base, merge-train, publish-check, code-find, docs, merge-check, hw_trace, `lib/` and `find-program.mjs`, including each entry point and its directory where one exists. The checker requires every root in the selected scope. The legacy migration path retains the narrower plan, usage-report and changelog-assemble layout for versions below `0.3.0`.

The lock records each embedded source path, Git file mode and normalized SHA-256 digest. `--verify` fails for missing or extra embedded files, changed bytes, changed modes, or a lock that names a different source commit.
