# Release

Role: shared. Lane: core. Load when: versioning, tagging or publishing a package or artifact.

Apply the [operations shared rules](${CLAUDE_PLUGIN_ROOT}/skills/operations/SKILL.md#shared-rules). A leaf prepares the release and reports. Root runs a tag push or publish only after the user authorizes it (gate 5) or under [release autonomy](#release-autonomy); the [git guard](${CLAUDE_PLUGIN_ROOT}/hooks/README.md#rules) denies subagents the commands listed under its `publish` rule and does not prompt root, so root checks the authorization itself for every publish command.

<a id="release-autonomy"></a>Release autonomy: for an important feature, agents may bump a 0.x.y version (minor or patch) and root may push that release's tag without asking, reporting each such bump (version, tag, reason) to the user; this is the standing authorization for gate 5 in that case, and the other gates still apply where relevant. Version 1.0 or any later major version, a deploy, a publish to production or to a package registry, and a public launch always need the user's authorization.

Release gates, each checked and recorded before publishing:

1. The release commit is on a clean, up-to-date default branch (or the project's release branch).
2. CI is green on the exact SHA that will be tagged: the full matrix, every leg of every job, not only the standardised tests that gate integration merges ([CI merge gates](../ci-and-hardware/native-os-ci.md)).
3. Version, changelog entry and tag agree: the manifest version, the changelog heading and the planned tag name carry the same version, and version-pin tests (if any) match.
4. A dry-run publish (`npm publish --dry-run`, `cargo publish --dry-run`, `twine check`, a draft release or the ecosystem's equivalent) succeeds and lists the intended files only.
5. The user authorizes the irreversible publish, given the version, target registry and artifact list.
6. After publishing, install the released version from the registry in a clean environment and run a smoke check.
7. Record a rollback note: how to yank, deprecate or supersede the version, and what cannot be undone.

To collect the evidence for gates 1 to 4 before the publish, and gates 6 and 7 after it, run `workflow release-gates` (script: [release-gates](../../workflows/release-gates.js)); if no runner or not permitted, follow the gates above by hand. It returns one row per gate and package (`pass`, `fail` or `unverified`), is read-only, takes only dry-run commands and returns `published: false`. Gate 5 (the owner's authorization) and the tag push stay with root: the workflow never publishes, tags or pushes, and a row it returns is evidence, not authorization.

For several packages, publish in dependency order (dependencies before their dependents) and confirm each is installable before the next.

## Release-train prep

Run this checklist when a release train leaves. A train is the long-lived `release/<version>` branch that collects node PRs (release trains in the git publication skill). Root runs the checklist before it opens the train PR; a leaf may gather the evidence and report it. Leaving a train does not authorize a release. The version bump still needs [release autonomy](#release-autonomy) or the user's authority, and the release gates above still apply.

1. **Version.** The train leaves when its nodes justify a 0.x.y bump, or when it holds 32 node PRs, whichever comes first. Pick the version from the combined change. Record the version and the reason.
2. **Pins.** Change every file that names the version in one commit on the train branch: the manifest, plugin metadata and version-pin tests. Search for the old version to find leftovers. Each file must match the chosen version.
3. **Changelog.** Gather the node entries under the heading for the version, one entry per node, each with its node ID. Merge overlapping entries and remove duplicates. Keep the "(unreleased)" marker until the release commit.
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
