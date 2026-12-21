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

For several packages, publish in dependency order (dependencies before their dependents) and confirm each is installable before the next.

## Changelog fragments

<a id="changelog-fragments"></a>On a release train, node PRs never edit the shared `CHANGELOG-<x.y>.md`, because every node PR appending to it conflicts with every other one after each merge. Instead:

1. Each node PR adds exactly one file, `changelog.d/<node-id-slug>.md`, and nothing else to the changelog. The file starts with front matter holding one line, `section: <name>`, where the name is one of `Added`, `Changed`, `Fixed`, `Removed`, `Security` or `Docs`, followed by the entry as one markdown bullet. Use lower-case letters, digits and hyphens in the file name, and the node ID as the slug (`DCT-CHANGELOG/fragments` becomes `dct-changelog-fragments.md`).
2. The train PR, or release prep when there is no train, runs `node scripts/changelog-assemble.mjs --version <x.y.z>`. It merges the fragments into the version's section of `CHANGELOG-<x.y>.md` (appending `### <x.y.z> (unreleased)` when the heading is missing), groups entries by section in the order above and then by file name, and deletes the fragments it consumed. Commit the result with those deletions.
3. A bad fragment (no front matter, an unknown section, an empty entry, a heading line, or a file name that is not a slug) stops the assembler with exit code 1, lists every bad fragment and writes nothing. Fix the fragment in its PR and rerun. `--dry-run` prints what would be assembled.
4. Running the assembler with no fragments changes nothing, so it is safe to run again. Existing changelog entries are never rewritten. The cases that need a hand fix are a run that stopped after the changelog was written: a failed fragment deletion (exit 2, the message names the fragments still present), or an interruption (kill, crash, power loss) between the changelog rename and the last deletion, which prints nothing. To check, run `git diff CHANGELOG-<x.y>.md`: if the version section already holds the entries of fragments still in `changelog.d`, delete those fragments by hand before any rerun, because a rerun would assemble them twice.
5. A second run for the same version (fragments merged after the first assembly) appends another `#### <Section>` block under the same version heading instead of merging into the existing subsection. The result is valid markdown; merge the duplicate subsections by hand if the release notes need one heading per section.

The assembler is `node scripts/changelog-assemble.mjs --version <x.y.z> [--root <repo>] [--dry-run]`. It fills the entries in the fixed section order Added, Changed, Fixed, Removed, Security, Docs, then by file name, and exits 0 on success or no fragments, 1 on a bad fragment, 2 on a usage or I/O error. Its tests are `node --test tests/changelog`.
