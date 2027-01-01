# CI merge gates and OS-native CI

Role: shared. Lane: core. Load when: deciding which CI checks must be green to merge or release, or where the slow jobs run, in a project with an integration branch or CI that builds, tests or packages an application once per operating system.

Slow jobs can delay every PR. By default, only the standardised tests gate a merge into the integration branch, and every other job runs on the pull request into the release branch, normally the release train PR. A new repository may instead adopt the exact-candidate `experimental` → `main` promotion described below.

For [Imperium only](SKILL.md#ci-first-checks), exclude paused macOS and phone tests from the gates below.

<a id="no-tests-after-merge"></a>**No tests after a merge.** Normal tests never run on a push to `main`, an integration branch or a prerelease branch. They run on pull requests and on pushes to temporary `train/**` branches. After a merge only release jobs run. A project's stricter branch protection or an explicit user instruction wins, and a project may set other merge gates in its own instructions, but never tests after a merge. The new-repository promotion model below runs full tests on the `experimental` → `main` PR before merge; it does not run tests after that merge.

## Terms

- **Standardised tests:** the unit and integration test suites (for example a Rust or web unit-test run) plus lint and format checks, on one OS, normally a hosted Linux runner. Where a project names its required checks, those are the standardised tests.
- **Release PR jobs:** every other job: bundles and release builds, end-to-end browser runs, resource-limit jobs, and the legs on the other operating systems.
- **Release jobs:** tagging, packaging, publishing and the check of the exact release commit.
- **Integration branch:** the branch feature PRs merge into before a release (for example `experimental` or `develop`). A project without one treats its default branch as the integration branch for PRs and as the release branch for releases.
- **Release branch:** the branch releases are cut and tagged from (for example `main`).

## Required checks per merge kind

### Experimental promotion for new repositories

For a new repository that adopts the experimental promotion model, keep `main` as the default and create `experimental` from the verified current `main` tip. After fetching the canonical tip, the branch setup is `git switch --create experimental origin/main`; publish it with `git push --set-upstream origin experimental` while leaving the hosting default as `main`. Feature PRs target `experimental`; keep their required checks fast and useful, and leave platform release builds available there when those builds are part of experimental packaging. After an eligible same-repository PR merges into `experimental`, automation creates or reuses one PR from `experimental` into `main`. Run the full main suite, including every active OS leg and the checks moved off fast experimental CI, on that PR's exact current candidate tree. Merge only through normal repository protections after that exact evidence succeeds.

The promotion must identify the same repository, non-draft PR, base, head and resulting tree throughout dispatch, CI and merge. A successful run for an earlier head, another PR, the source head instead of the candidate tree, or an unrelated workflow is not evidence. Pending, cancelled, skipped, incomplete, failed, superseded or ambiguous required checks hold the PR. Recheck live PR and check identity immediately before the protected merge, and require the repository's normal reviews and protections. Use an explicit supported dispatch when a token-created PR needs approval; dispatch alone grants no merge authority. Keep the writer isolated from untrusted PR code, use least-privilege permissions, and prevent promotion PRs from starting another promotion. Automation may merge only this verified promotion PR through normal protections. Security-boundary changes keep the hand-merge rule. A no-change branch is a successful no-op. Dependency PRs and other heads are never auto-merged by this path.

This is a recommendation for new repositories, not a migration instruction. Owners must separately choose any migration; until then, existing repositories keep their current default branch, experimental history, CI placement and opt-out. Do not change Doctrine or Models to this layout as part of applying this guidance.

| Merge kind | Must be green on the exact head being merged |
| ---------- | -------------------------------------------- |
| PR into the integration branch | The standardised tests (one OS) |
| Node PR into a release train branch, security-boundary PRs included | No hosted CI ([merge evidence](../../guides/git-publication.md#merge-evidence) names the `hosted-ci` exception). The train PR takes the row for its own target. |
| PR that changes a security boundary, straight into the integration branch or `main`, or a release train PR carrying one | The standardised tests on both Windows and Linux, and a hand-merge (root merges it, never a merge train or host auto-merge) |
| Integration branch or release train into the release branch, and every release tag | The full matrix: every leg of every job, macOS included; for a tag, in a release job started by hand or by the tag |
| Experimental promotion PR into `main` in a repository using the new-repository model | The full main suite on the exact current promotion candidate tree, including every active OS leg |

- A security-boundary node PR into a release train runs no hosted CI. It still gets an attack-first review by a strong critic and a hand-merge once that review has converged; its two-OS tests run on the train PR, which is hand-merged too, as the release trains rule in git publication sets out.
- Release PR jobs never block a merge into the integration branch, whether red, unavailable or not yet run; they block the merge into the release branch.
- Under the experimental promotion model above, full-suite jobs are required on the promotion PR itself and do block that merge. This does not replace the separate exact-commit full-matrix release gate.
- Leg outcomes: a leg is **red** when its job ran and finished failing; it is **unavailable** when it was cancelled, timed out waiting for a runner, found no runner, or was skipped by configuration. Unavailable is not red. For release merges and tags a red leg blocks and an unavailable one needs a rerun.
- Merge trains and gate jobs: a train or aggregate gate that waits for every check run on its head would wait for any release PR jobs there too. Configure it to count only the required checks for integration merges; where its script cannot yet do that, the full wait stands.
- A job that a PR into the integration branch skipped is not waived: a defect it finds later is fixed before the merge into the release branch.
- Security boundaries include authentication and authorization, permission and approval checks, sandboxing, guards and deny rules, secret handling, update and signing paths, and input validation at trust boundaries. When in doubt, treat the change as one.
- Security fallback: when one OS's runners cannot run the tests for a recorded cause outside the revision (outage, queue timeout, quota), the PR may merge with the other OS green plus a local run of the unavailable OS's tests on the exact revision. Record the revision, the unavailable OS, the cause and each local result in the PR, and report the leg as unverified on hosted CI. The full-matrix gate before a release still needs that OS green.
- Mobile releases require [device evidence](../user-journeys/SKILL.md#observe-native-accessibility-and-release-coverage). Hold the release while required device evidence is missing or failing.
- Release gates (CI green on the exact SHA that is tagged) are in [release](../operations/release.md).

## Target package qualification

Use the [target package qualification guide](target-package-qualification.md) for hosted consumer checks, mobile evidence and worked examples.

## Post-merge catch

<a id="post-merge-catch"></a>Only for projects that already have jobs after a merge. Never add one: propose moving them to the PR ([no tests after a merge](#no-tests-after-merge)). Until then, unless the project turns the catch off, root reads the result of every run for a merged change on the integration and release branches. Root reads the result of release jobs in every project.

On a failure caused by a merged change, in the same turn root:

1. Opens a fix-forward task for it (a CI fix round (`doctrine:review-gates`)), or reverts the change when the failure blocks other work or a fix cannot land soon.
2. Records the failure: the run, the culprit change, the cause and the fix or revert task.
3. Merges no further PR that touches the failing area until the integration branch is green there again.

A failure with no clear culprit (a flake, infrastructure, an unavailable runner) is recorded and rerun, not fixed forward. When a project has such jobs and root cannot read their results, the standardised-tests-only rule does not apply: gate merges on the full matrix until it can.
