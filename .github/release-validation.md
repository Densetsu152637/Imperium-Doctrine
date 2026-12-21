# Doctrine release evidence

The [Docs workflow](workflows/docs.yml) runs release checks on a same-repository `release/<version>` PR into the default branch. The PR runs against GitHub's candidate merge commit. After merge, run **Docs** manually on the branch containing the intended release commit and enter its version as `x.y.z`. Verify the checked-out SHA in the run summary before using it as evidence for the tag. Manual dispatch is available once the workflow is on the default branch.

On both runs, record the run URL, candidate SHA, version and all five job conclusions. Release mode rejects planned doc-map entries and compares the candidate version with the Claude manifest and changelog. The host matrix runs the existing hook tests, including version pins, and builds, tests and verifies the packages on Linux, Windows and macOS. The Linux package step compares the built Claude and Codex versions with the candidate, rejects unmatched package includes, lists every locked file and previews the Codex marketplace and Antigravity and generic file installs in an empty runner directory.

Use the [release gates](../skills/operations/release.md#release) to record the remaining evidence.

| Gate | Evidence to record |
| --- | --- |
| 1. Release commit | Verify the release checkout is clean and matches the remote branch selected for release. |
| 2. Exact-SHA CI | Collect the five successful job conclusions from a release-mode run for the intended tag SHA. Re-run on the new SHA if the release commit changes. |
| 3. Version, notes and tag | Use the metadata and version-pin results. Confirm the planned tag and final changelog before publishing. The PR accepts the `(unreleased)` heading during preparation. |
| 4. Publication dry run | Use the verified lock inventories and preview logs for package contents. Compare the inventories and the chosen release output against the owner's expected file list. Publication rehearsal stays unverified until the release target, intended files and any target-specific dry-run evidence are recorded. |
| 5. Authorization | Record the owner's authorization or the applicable release autonomy before publishing. |
| 6. Released install | Install the published version in a clean environment using the applicable [host instructions](../README.md#setup) and record the smoke check. The hosted package checks exercise generated files and fixtures. Live Claude and Codex checks need their native tools and separate evidence. Antigravity remains offline. |
| 7. Rollback | Record the pre-train commit, how to withdraw or supersede the chosen release, and which distributed copies cannot be recalled. |
