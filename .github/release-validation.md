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

## Worked contribution trace

For release `1.4.0`, suppose the last published tag `v1.3.0` resolves to `B`. In the supplied graph, `R → B → M → C` is the landed history at candidate `C`. The unmerged head `U` also descends from `B`. Arrows point from older to newer commits.

| Contribution | Evidence | Fragment | Section | Entry | Decision |
| --- | --- | --- | --- | --- | --- |
| PR #41 | Landed at M, reachable from C and absent from B | connection-retry.md | Fixed | Add a connection retry. | Accept |
| PR #42 | Head U, still open and absent from C | theme-switch.md | Added | Add a theme switch. | Hold: unmerged |
| PR #37 | Landed at R, reachable from B and recorded in v1.3.0 | welcome-tour.md | Added | Add a welcome tour. | Hold: already released |

The implementer stages only `connection-retry.md`. The reviewer compares the assembler's one input and the following version section with the accepted row.

```markdown
### 1.4.0 (unreleased)

#### Fixed

- Add a connection retry.
```

If `welcome-tour.md` is also on disk, the input list includes a held row and the resulting section has an extra entry under `Added`. Hold the notes, return the mismatch to the release implementer, and keep both held rows in the manifest.

## Worked release review

This synthetic packet follows [release evidence review](../skills/operations/release.md#release-evidence-review). Use the contribution manifest and output for version `1.4.0` above. Here `B` and `C` stand for the baseline and candidate commits, `T` for the existing tag object, `P` for the staged package digest, `I` and `A` for the iOS and Android artifact digests, and `W` for the staged web digest. Each stands for the full value in the packet. The base checks pass on `C`. For each counterexample replace only the stated record. The independent reviewer records the result and gives root the named evidence owner.

| Review | Coherent evidence and result | Near miss and result | Evidence owner |
| --- | --- | --- | --- |
| Artifact and provenance | The staged package hashes to P. The configured verifier accepts the attestation, whose subject digest is P and source revision is C. Pass. | Subject digest is from the previous package, even though the attested source is C. Fail and hold the package. | Package build owner |
| Tag and hosted run | Existing tag object T peels to C. Linux, macOS and Windows each succeeded on C in run 701, attempt 2. Pass. | Linux comes from attempt 1 of run 701. The combined result is unverified. Hold for one complete attempt. | Hosted CI owner |
| Marketplace and channel | The approved production listing is pinned to C, reports version 1.4.0, and the clean-host canary matches P. The previous target B has successful smoke evidence and is the fallback if channel read-back differs from P. Pass. | The pin resolves to B with metadata 1.3.0. Fail and hold the production listing. | Marketplace owner |
| Deployed readiness | On staging at W, each minute of the last ten minutes shows HTTP 200, the expected asset and a stream first event within 500 ms, against a 300 ms baseline. Pass. | The staging stream observation is unavailable. Its criterion is unverified and promotion is held even with green HTTP and asset checks. | Deployment owner |
| Mobile devices | The project coverage check passes. The `device/ios-21` result on an iPhone 15 running iOS 18 and `device/android-34` on a Pixel 8 running Android 15 both pass the same sign-in and reconnect scenarios on C, using I and A respectively. Pass. | The Android evidence is absent, or names B and a different digest. The Android gate is unverified and mobile release is held. | Native validation owner |

The coherent packet can advance to root's publication decision under the existing gates. Record the actual authorization separately.
