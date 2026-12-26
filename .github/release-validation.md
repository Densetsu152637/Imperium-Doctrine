# Doctrine release evidence

The [Docs workflow](workflows/docs.yml) runs release checks on a same-repository `release/<version>` PR into the default branch. The PR runs against GitHub's candidate merge commit. After merge, run **Docs** manually on the branch containing the intended release commit and enter its version as `x.y.z`. Verify the checked-out SHA in the run summary before using it as evidence for the tag. Manual dispatch is available once the workflow is on the default branch.

On both runs, record the run URL, candidate SHA, version and all five job conclusions. Release mode rejects planned doc-map entries and compares the candidate version with the Claude manifest and changelog. The host matrix runs the existing hook tests, including version pins, and builds, tests and verifies the packages on Linux, Windows and macOS. The Linux package step compares the built Claude and Codex versions with the candidate, rejects unmatched package includes, lists every locked file and previews the Codex marketplace and Antigravity and generic file installs in an empty runner directory.

The Linux matrix leg runs **Compare exact host package paths** on every workflow run, including feature PRs and release checks. It builds the reviewed v0.16.0 commit pinned in the workflow in its own checkout, then compares the four package names and their locked paths with the candidate. A renamed file fails the check and reports both paths even when the file count stays the same. The existing package verification checks content hashes against each candidate lock.

For an intentional path change, use a separate commit in the PR to record each exact added or removed path by host in the [reviewed adjustments](release-inventory.mjs). Have an independent reviewer verify that commit against the intended package contents before merging. When a later release has passed release review and is selected as the reference, update the pinned commit and the four lock counts in the checker and its fixtures. Remove adjustments represented by the new reference.

Use the [release gates](../skills/operations/release.md#release) to record the remaining evidence.

| Gate | Evidence to record |
| --- | --- |
| 1. Release commit | Verify the release checkout is clean and matches the remote branch selected for release. |
| 2. Exact-SHA CI | Collect the five successful job conclusions from a release-mode run for the intended tag SHA. Re-run on the new SHA if the release commit changes. |
| 3. Version, notes and tag | Use the metadata and version-pin results. Confirm the planned tag and final changelog before publishing. The PR accepts the `(unreleased)` heading during preparation. |
| 4. Publication dry run | Record the successful exact-path comparison along with the verified lock inventories and preview logs. Compare the chosen release output against the owner's expected file list. Publication rehearsal stays unverified until the release target, intended files and any target-specific dry-run evidence are recorded. |
| 5. Authorization | Record the owner's authorization or the applicable release autonomy before publishing. |
| 6. Released install | Install the published version in a clean environment using the applicable [host instructions](../README.md#setup) and record the smoke check. The hosted package checks exercise generated files and fixtures. Live Claude and Codex checks need their native tools and separate evidence. Antigravity remains offline. |
| 7. Rollback | Record the pre-train commit, how to withdraw or supersede the chosen release, and which distributed copies cannot be recalled. |

## Release run identity

Use the [release evidence review](../skills/operations/release.md#release-evidence-review) for candidate artifacts, destination checks and approvals. For an existing release tag, record the tag object ID where applicable and the peeled commit SHA with the release-mode run. On a tag-only recheck, compare the original tag object and commit again. A different object at the same tag name requires investigation even when its peeled commit matches.

If an applicable workflow produces sharded evidence that must be reviewed together, record each required category, conclusion, run ID and attempt. Require all those categories to have succeeded in the same run ID and attempt, on the selected commit. For example, Linux, macOS and Windows from attempt 2 of run 701 are coherent when all three succeed. A Linux success from attempt 1 with two successes from attempt 2 leaves the combined evidence unverified. Hold release and obtain a complete successful attempt rather than filling gaps from mixed attempts.

The installed release guide includes the [worked contribution trace](../skills/operations/release.md#worked-contribution-trace) and [worked review](../skills/operations/release.md#worked-release-review).

## Staged install and destination evidence

For the exact staged archive, record the SHA-256 and the intended path list. List and extract the same checked bytes from immutable staging or a retained copy. Compare the intended relative paths and require only regular files. Hold unexpected paths, links or special entries before unpacking. For the file-install targets, run the existing [host installer](../scripts/hosts/host-install.mjs) with that unpacked pack and a separate empty target under verified network isolation. Check the boundary before extraction, install and smoke. For a Linux network namespace, verify it differs from the invoking namespace and exposes no external interfaces. If the boundary is unavailable, record the rehearsal as unverified and hold the evidence. Verify the installed manifest and read a smoke artifact by its exact installed path from outside the checkout. A good checkout copy cannot rescue a missing staged file. Record the archive digest, verified inventory, install and smoke results. A digest mismatch, missing locked file or checkout fallback holds the evidence.

Run `workflow release-gates` with `mode: 'evidence'` for one destination, using an already-observed packet. Send `packet.candidate`, one row in `packet.approvals`, and one in `packet.readbacks`. Each row has `destination`, `version`, full lower-case Git `revision`, lower-case SHA-256 `artifactDigest`, `url` and the exact final `copy`. Use a credential-free HTTPS locator with a fully qualified ASCII DNS name, no fragment and valid percent escapes. Malformed locators hold before exact comparison. Set the candidate's `minObservedAt` and the read-back's `observedAt` as UTC timestamps such as `2026-01-01T12:00:00.000Z`. Set the approval row's `decision` to the recorded decision. Keep records and copy within their approved audience. The result gives `status: 'hold'` with machine-readable reasons for missing, ambiguous, stale or mismatched evidence and deferred decisions, or `status: 'match'`. Both return `authorized: false`. The workflow uses supplied values and performs no lookup, install, send or publish.
