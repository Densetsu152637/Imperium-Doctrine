---
section: Changed
---
DCT-RULE/no-local-ci, agents rely on PR and train CI rather than local builds or tests. [CI-first checks](skills/ci-and-hardware/SKILL.md#ci-first-checks) says agents do not run builds, test suites or linters on the owner's machine for routine validation: they push the node branch and CI judges it, with the cheap checks on the node PR and the full suite on the train PR. The two exceptions are reproducing a CI failure whose log cannot explain it, and a recorded hosted-CI outage, where the local act fallback applies. Leaves report CI as their validation and name the PR run. The [feature PR lifecycle](skills/git-publication/SKILL.md#feature-pr-lifecycle), the implementer and validator profiles and the implement-node workflow brief now match this rule.
