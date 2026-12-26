# Release

Role: shared. Lane: core. Load when: versioning, tagging or publishing a package or artifact.

Apply the [operations shared rules](SKILL.md#shared-rules). A leaf prepares the release and reports. Root runs a tag push or publish only after the user authorizes it (gate 5) or under [release autonomy](#release-autonomy); the host git guard, where available, denies subagents the commands listed under its `publish` rule and does not prompt root, so root checks the authorization itself for every publish command.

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

## Release evidence review

The implementer prepares an evidence packet for the intended release. An independent reviewer follows its locators back to the source and records a result for each gate and destination. Record a mismatch as failed and inaccessible or missing evidence as unverified. Hold the affected publication when a required result is failed or unverified, and give root the missing check and its owner.

1. **Candidate and contributions.** Identify the repository, release branch, version and candidate commit. Reconcile the proposed notes through the [contribution manifest](#release-notes-and-contribution-manifest).
2. **Artifact and run.** For an existing tag, record its name, the tag object's ID where applicable and the commit it resolves to. Compare the commit with the candidate and exact-SHA hosted run. Verify the signature and approved signer when the repository requires signed tags. Record each staged artifact's name, digest and build run. For an available attestation, verify it with the project's trusted verifier, then match its subject digest and source revision to the staged bytes and candidate. Compare any published read-back with the same artifact and verified provenance. A missing required attestation is unverified. When reviewing an already published version with missing provenance, preserve the immutable release identity and route any proposed successor through the existing release and authorization gates.
3. **Destinations.** Use one row per package registry, marketplace or other release destination. Record the repository, package or listing identifier, version, registry or host, channel, exact source ref and commit, artifact digest, package preview or read-back, host smoke evidence, approval or deferral, and the condition that holds the row. For a native marketplace source pin, resolve the declared ref and compare its commit and package metadata with the selected release. A staging approval does not cover production. If an authorized tag would also trigger registry publication, record authority for both effects before proceeding.
4. **Channel change.** For a planned channel promotion, compare the staged package with a clean canary result on the intended host. Record the previous target and its known-good evidence, the fallback reference, the signal that requires rollback, and who can restore the channel. Hold promotion when the canary or fallback is unverified. After an authorized move, compare the channel read-back with the selected version and digest. A mismatch goes to the owner with the recorded fallback.
5. **Decision.** Reconcile the packet with [release-train prep](#release-train-prep) and the seven gates above. Link the [Doctrine release run](../../.github/release-validation.md#release-run-identity) when reviewing this repository. See the [worked release review](../../.github/release-validation.md#worked-release-review). Root records the exact effect each approval covers and routes any related message through [message authorization](../everyday-tasks/messages.md). A discussion or delivery receipt provides evidence about an event. Approval still covers the exact final text, destination and each outbound action.

## Release notes and contribution manifest

1. Use publication read-back to identify the last published version, tag and peeled commit per destination. Compare the history reachable from that baseline with the history reachable from the candidate. For a verified first release, use an empty baseline and review the candidate's full history. Unavailable publication history leaves the baseline unverified.
2. Keep one manifest row per proposed contribution. Record the PR or change ID, actual landed commit and reachability evidence, any prior publication, the fragment path, section and entry, and the review result. Use the forge merge commit for a squashed change. Accept an included change only when its landed commit is reachable from the candidate and publication evidence shows the change has yet to ship for this destination. Check prior release notes or contribution records for a change that was already shipped under a different commit. Hold unmerged, outside-candidate, already released or unverified claims, and keep their reason in the manifest.
3. Reconcile the accepted rows with the input filenames from the [assembler dry run](#changelog-fragments). Include only accepted fragments. If the set differs, correct the staged inputs or hold and send the discrepancy to the release implementer. In a disposable copy, run the existing assembler and compare the complete proposed version section with the accepted manifest entries by section and text. Include entries already assembled for this version from the earlier reviewed manifest. Hold any missing, extra, duplicate or misgrouped entry. Record the version section and manifest together. If an existing publisher requires a separate notes artifact, derive it from this section and compare the version and entries before handing it over.

See the [worked contribution trace](../../.github/release-validation.md#worked-contribution-trace).

## Mobile release evidence

Apply the project's coverage requirements. Before mobile release, require test results from physical iOS and Android devices. For each platform record the candidate revision, artifact digest, device model, OS version, scenarios, results and evidence locator. Link the platform-specific artifact checks from the [native CI guide](../ci-and-hardware/native-os-ci.md). A passing iPhone test and an Android emulator result leave the Android physical-device gate unverified. A result tied to a different build also leaves the candidate unverified. Report the missing or failing platform to root and hold release until both physical-device results pass.

## Public repository export

1. Confirm the approved scope of the staged public tree and any retained history. Inventory the intended tracked files and placeholder files, and compare the export manifest and package preview with that scope. Review the project license, install and setup instructions, and contribution guidance. Test the documented quick start from a clean checkout of the staged tree using only the public configuration placeholders.
2. Have an independent reviewer inspect the staged tree and retained history for secrets and private identifiers, gaps in placeholders, and formats that need manual review. Keep findings and sensitive locators private under [secret handling](../environment-configuration/SKILL.md#secret-handling). A token absent from the staged tree but present in retained history blocks the export. Revise the candidate within the approved scope and review its exact tree and history again. Root handles any separately authorized publication.

## Deployed readiness evidence

Use authorized existing observations for the selected environment and artifact digest. Record the observation window and cadence, the known-good baseline, the allowed threshold for each critical signal, and the evidence locator. Review HTTP readiness, expected assets and application behavior, including stream readiness when the product serves streams. For example, compare an existing canary's main route, asset retrieval and time to the first stream event with the agreed baseline. File each integrity, operability or user recovery finding against its release blocker, owner and rollback criterion. A stale or unavailable observation leaves that criterion unverified, and an exceeded threshold blocks promotion even when the health endpoint succeeds.


## Changelog fragments

<a id="changelog-fragments"></a>On a release train, node PRs never edit the shared `CHANGELOG-<x.y>.md`, because every node PR appending to it conflicts with every other one after each merge. Instead:

1. Each node PR adds exactly one file, `changelog.d/<node-id-slug>.md`, and nothing else to the changelog. The file starts with front matter holding one line, `section: <name>`, where the name is one of `Added`, `Changed`, `Fixed`, `Removed`, `Security` or `Docs`, followed by the entry as one markdown bullet. Use lower-case letters, digits and hyphens in the file name, and the node ID as the slug (`DCT-CHANGELOG/fragments` becomes `dct-changelog-fragments.md`).
2. The train PR, or release prep when there is no train, runs `node scripts/changelog-assemble.mjs --version <x.y.z>`. It merges the fragments into the version's section of `CHANGELOG-<x.y>.md` (appending `### <x.y.z> (unreleased)` when the heading is missing), groups entries by section in the order above and then by file name, and deletes the fragments it consumed. Commit the result with those deletions.
3. A bad fragment (no front matter, an unknown section, an empty entry, a heading line, or a file name that is not a slug) stops the assembler with exit code 1, lists every bad fragment and writes nothing. Fix the fragment in its PR and rerun. `--dry-run` lists the proposed input filenames without writing the version section.
4. Running the assembler with no fragments changes nothing, so it is safe to run again. Existing changelog entries are never rewritten. The cases that need a hand fix are a run that stopped after the changelog was written: a failed fragment deletion (exit 2, the message names the fragments still present), or an interruption (kill, crash, power loss) between the changelog rename and the last deletion, which prints nothing. To check, run `git diff CHANGELOG-<x.y>.md`: if the version section already holds the entries of fragments still in `changelog.d`, delete those fragments by hand before any rerun, because a rerun would assemble them twice.
5. A second run for the same version (fragments merged after the first assembly) appends another `#### <Section>` block under the same version heading instead of merging into the existing subsection. The result is valid markdown; merge the duplicate subsections by hand if the release notes need one heading per section.

A node PR based on `main` (not a train) also adds exactly one `changelog.d/<node-id-slug>.md` fragment and never edits `CHANGELOG-<x.y>.md`; the release prep assembles the fragments into that file.

The assembler is `node scripts/changelog-assemble.mjs --version <x.y.z> [--root <repo>] [--dry-run]`. It fills the entries in the fixed section order Added, Changed, Fixed, Removed, Security, Docs, then by file name, and exits 0 on success or no fragments, 1 on a bad fragment, 2 on a usage or I/O error. Run it from the project root or pass `--root`. The script is a pinned copy from [Imperium-Tools](https://github.com/Densetsu152637/Imperium-Tools); fix it there.
## Release-train prep

Run this checklist when a release train leaves. A train is the long-lived `release/<version>` branch that collects node PRs (release trains in the git publication skill). Root runs the checklist before it opens the train PR; a leaf may gather the evidence and report it. Leaving a train does not authorize a release. The version bump still needs [release autonomy](#release-autonomy) or the user's authority, and the release gates above still apply.

1. **Version.** The train leaves when its nodes justify a 0.x.y bump, or when it holds 32 node PRs, whichever comes first. Pick the version from the combined change. Record the version and the reason.
2. **Pins.** Change every file that names the version in one commit on the train branch: the manifest, plugin metadata and version-pin tests. Search for the old version to find leftovers. Each file must match the chosen version.
3. **Changelog.** Run `node scripts/changelog-assemble.mjs --version <x.y.z>` over `changelog.d` to merge the node fragments into the version's section (see [Changelog fragments](#changelog-fragments)). Then merge by hand any duplicate or overlapping fragment entries, one entry per node, each with its node ID. Keep the "(unreleased)" marker until the release commit. Before publication, reconcile the version section with the [contribution manifest](#release-notes-and-contribution-manifest).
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
