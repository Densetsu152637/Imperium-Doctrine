# Imperium-Tools mirror

Role: shared. Lane: claude.

The `scripts/` mirror is pinned to Imperium-Tools `0.5.1` at tag commit `62785f667a1e4ab78ea6ab6137896c13c8f43f8d`, embedded under `plugins/imperium-tools/tools/`. Preserve the existing script paths for Doctrine callers; change Tools-owned files in the embedded source and update this mirror and both locks together.

- `node scripts/tools-sync.mjs` checks the union of the base and extra locks offline.
- `node scripts/tools-sync.mjs --verify` checks all 163 mapped files against embedded source, including file names, source and mapped SHA-256 digests, and tracked file modes. It does not contact another repository.
- The command has no release refresh mode. To change the mirror, update the embedded plugin source and both locks in a reviewed Doctrine change; then use `--verify` to check the mapped files, source digests, provenance, and modes offline.

The current `0.5.1` pin covers [plan](../plan/README.md), usage-report, [changelog-assemble](../changelog-assemble/README.md), context, retire, fresh-base, merge-train, publish-check, code-find, docs, merge-check, hw_trace, `lib/` and `find-program.mjs` across both locks.

`scripts/imperium-tools.lock.json` records 116 mapped paths. `scripts/imperium-tools-extra.lock.json` records the 47 added paths under code-find, docs, merge-check and hw_trace. The mirrored hw_trace README changes only its three repository-relative links to immutable GitHub links at the lock's source commit; the extra lock records both the source digest and mapped digest plus the transform ID. The plugin README remains byte-identical to the source.

The locks share repository, version and source commit provenance. `--verify` rejects mismatched provenance, duplicate or missing paths, unlisted embedded files, changed source bytes, changed mapped bytes, wrong modes, and unsupported README transforms. The retired `--version` option is rejected as an unknown argument.
