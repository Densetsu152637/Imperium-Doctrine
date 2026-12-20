# CI for OS-native applications

Role: shared. Lane: core. Load when: deciding which CI legs must be green to merge or release in a project whose CI builds, tests or packages an OS-native application once per operating system.

Native builds multiply CI cost by the number of operating systems, and one slow or unavailable runner (often macOS) can hold every PR. These rules say which legs each merge kind needs, so integration stays fast and nothing reaches a release untested on every OS. A project's own branch protection or explicit user instruction wins where it is stricter.

## Terms

- **OS-specific job family:** the jobs that run the same check once per operating system (for example build, test, package or installer on Windows, Linux and macOS). Each OS run is a leg.
- **OS-independent checks:** checks whose result does not depend on the OS they run on (formatting, lint, docs, schema or link checks, pure unit tests run once).
- **Integration branch:** the branch feature PRs merge into before a release (for example `experimental` or `develop`). A project without one treats its default branch as the integration branch for PRs and as the release branch for releases.
- **Release branch:** the branch releases are cut and tagged from (for example `main`).

## Required legs per merge kind

| Merge kind | Must be green on the exact head being merged |
| ---------- | -------------------------------------------- |
| PR into the integration branch | Every OS-independent check, plus at least one leg of each OS-specific job family |
| PR that changes a security boundary (any target branch) | Every OS-independent check and every native OS leg, or the recorded fallback below |
| Integration branch into the release branch, and every release tag | The full matrix: every leg of every job |

- A leg that finished red blocks the merge like any failure, even when another OS leg of its family is green. Only a leg still running or not started may be left out under the one-leg rule; record which legs counted.
- A leg left out at PR time is not waived: a defect it finds later is fixed before the integration branch merges into the release branch.
- Security boundaries include authentication and authorization, permission and approval checks, sandboxing, guards and deny rules, secret handling, update and signing paths, and input validation at trust boundaries. When in doubt, treat the change as one.
- Security fallback: when one OS's runners cannot run the job for a recorded cause outside the revision (outage, queue timeout, quota), the PR may merge with every other native OS leg green plus a local run of that job family's checks on the exact revision. Record the revision, the unavailable OS, the cause and each local result in the PR, and report that the leg is unverified on hosted CI. The full-matrix gate before a release still needs that OS green.
- Release gates (CI green on the exact SHA that is tagged) are in [release](../operations/release.md).
