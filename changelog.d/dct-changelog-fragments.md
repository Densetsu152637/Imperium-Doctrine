---
section: Added
---
DCT-CHANGELOG/fragments, per-node changelog fragments. A node PR adds one file, `changelog.d/<node-id-slug>.md`, instead of editing the shared `CHANGELOG-<x.y>.md`, so node PRs on a release train stop conflicting there. [Release](skills/operations/release.md#changelog-fragments) sets the format, and the train PR or release prep runs `scripts/changelog-assemble.mjs`, which orders the entries by section and file name, refuses a malformed fragment with no partial write, and deletes the fragments it consumed. [Git publication](skills/git-publication/SKILL.md#pull-requests-and-merge-rules) tells node PRs to add a fragment.
