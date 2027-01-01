# Dependency updates

[Dependabot](dependabot.yml) checks GitHub Actions weekly. The test directories use package manifests for Node module formats and declare no npm dependencies.

The [Imperium dependency workflow](workflows/dependency-updates.yml) runs daily at 05:23 UTC. To check sooner, run **Imperium dependency updates** on `main`. The two Ubuntu jobs run independently. Each checks the upstream repository's latest published stable release and proposes a higher numeric version only if the tagged commit advances the current pin and belongs to upstream `main`.

- For [Imperium-Tools](../scripts/tools-sync/README.md), the job verifies the existing copied scripts against their lock before proposing an update. Preparation refreshes the copied scripts and lock, runs `tools-sync.mjs --verify` and checks the resolved commit again. Review added or removed host package paths against the [release inventory](release-validation.md); the namespaced Tools and CAS plugin payloads have their own exact path inventory via `release-inventory.mjs --plugins <repo-root>`.
- For Ratio, the job updates [the version and SHA](ratio-pin.json). The existing Docs workflow builds the exact SHA and runs the package and parity checks.

Each proposal includes one versioned changelog fragment. Preparation rejects unrelated staged paths and preserves existing fragments. The workflow uses branches named `ci/update-<dependency>-v<version>` and opens a PR against `main`. It waits while a proposal for that dependency remains open and skips a version previously closed against `main`. A retry after a successful push can reuse the existing branch only if its tree and parent match the prepared update. If the base changed or a branch differs, inspect the branch before retrying. Normal review and CI gates apply. The workflow cannot request a merge through its update commands.

The Tools updater still owns the separate `scripts/` mirror and stays active while that mirror passes its lock check. It does not rewrite either namespaced plugin tree or trigger itself from a release it proposes; plugin payload changes remain reviewed as Doctrine package changes.

## Credentials

Prefer the Actions secret `IMPERIUM_UPDATE_TOKEN` with Contents and Pull requests write access limited to this repository. The workflow exposes that secret only during publication. The preparation step runs without API credentials and never runs copied tools. A configured token that fails authorization stops publication.

Without that secret the workflow uses the repository's `GITHUB_TOKEN`. This requires permission for GitHub Actions to create PRs. If repository policy prevents creation, the run fails and a pushed branch may remain. For a PR created with the built-in token, a maintainer with write access must [approve the workflow runs](https://docs.github.com/en/actions/concepts/security/github_token#when-github_token-triggers-workflow-runs). Confirm that required checks ran on the proposed commit before merging.
