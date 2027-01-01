# Release-train preparation

Run this checklist when a release train leaves. A train is the long-lived `release/<version>` branch that collects node PRs (release trains in the git publication skill). Root runs it before opening the train PR; a leaf may gather the evidence. Leaving a train does not authorize a release. The version bump still needs [release autonomy](release.md#release-autonomy) or the user's authority, and the release gates apply.

1. **Version.** Keep `release/train.json` at schema version 1 with `baseTag`, the full `baseCommit`, and `nodes` entries of `{id, commit}`. List each completed implementation node shipped in this repository since that released baseline, including internal nodes; use the accepted merge or final implementation commit for a node with multiple commits. Count distinct IDs once. Normalize identical duplicate evidence and resolve conflicting commits for an ID before proceeding. Do not count retries, metadata-only rows, unfinished nodes or IDs already in the baseline. A rebase updates each node's commit to its final accepted commit but preserves the released baseline and node IDs. Compute `X.Y.(Z+N)` from the baseline's separately parsed numeric fields and the distinct ID count N. An empty train does not increment. An intentional new minor starts at patch zero, then applies N. Record the derived version and IDs in the train PR description. Each repository and release channel keeps its own record and count.
   Experimental tags keep the channel separate: `vMAJOR.MINOR.PATCH-experimental`. For a patch, increment PATCH before `-experimental` (for example `v0.13.0-experimental` to `v0.13.1-experimental`); for a new minor reset PATCH first (`v0.13.8-experimental` to baseline `v0.14.0-experimental`). Never add a numeric counter after the channel.
2. **Pins.** Change every file that names the version in one commit on the train branch: the manifest, plugin metadata and version-pin tests. Search for the old version. Each file must match the chosen one.
3. **Changelog.** Reconcile the [contribution manifest](release.md#release-notes-and-contribution-manifest) before consuming input. After [assembly](release.md#changelog-fragments), consolidate duplicate or overlapping entries by hand. Require one entry per node, with the node ID in the entry. Hold `- Reconnect.` for node `N-41` and use `- N-41 Reconnect.`. Record the final text in the manifest and verify the complete version section after consolidation. Keep "(unreleased)" until the release commit.
4. **Bundling conflicts.** A critic reviews every conflict resolution made while bundling the nodes, before the train PR opens.
5. **Checks.** Run the cheap checks (docs, lint, typecheck) on the train branch head. The expensive suites run on the train PR under the [CI merge gates](../ci-and-hardware/native-os-ci.md). Confirm that every security-boundary node keeps its operating-system coverage on the train PR.
6. **Train PR.** Open one PR from `release/<version>` into the target branch. Its description states:
   - the version and the reason for it;
   - each node ID with its PR URL and merge commit;
   - the consolidated changelog section;
   - the validation evidence and CI links, naming any node whose CI was advisory;
   - the rollback point, which is the commit before the first train merge;
   - the release gates that are still open.
7. **Settle.** Merge the train PR only when its checks are green and the critic has converged on the merge resolutions. A failure gets a CI fix round, and the fix goes to the train branch.
