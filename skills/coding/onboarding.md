# Onboarding to a repository

Role: shared. Lane: core. Load when: doing first work in an unfamiliar repository, handling a package manager identification request, auditing inherited conventions, or identifying which installed copy the active host loads.

## Baseline

Follow this baseline for first work in an unfamiliar repository and for a standalone package manager identification request.

- Establish the repository, checkout and workspace in scope. If the repository or workspace cannot be identified, request its path before inspecting package-manager evidence. Collect this evidence on demand for the task.
- Read the project instructions (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING`), the README, the package or build manifests and the CI workflow files before changing anything. Identify the languages, frameworks and relevant guides from those files.
- Resolve the workspace and verify the package manager using [package-manager evidence](#package-manager-evidence) before selecting or running any check that depends on it. While the choice remains unresolved, leave manager-dependent checks unrun and continue any permitted independent checks.
- Run the baseline checks (build, lint, tests) on the unchanged revision, or the subset CI runs, subject to [CI-first checks](../ci-and-hardware/SKILL.md#ci-first-checks) and standing permissions. Use existing hosted results for that revision when available. Record preexisting failures with their output and mark checks that lack evidence as unverified.
- Report a short command map (install, build, test, lint, run) with the evidence for each. If commands depend on unresolved evidence or cannot run under current permissions, record which were unrun and why. Propose adding the command map to project guidance when doing so would extend the task.

## Package-manager evidence

For the workspace in scope, record separate entries for the explicit user request, the manifest's `packageManager` name and version if applicable, each committed lockfile path, and the CI command and its working directory. Mark missing or malformed entries. A lone lockfile is a clue. Verify that it belongs to this workspace and corroborate it with project guidance, a manifest or CI. A command for a sibling workspace is evidence about that workspace only.

When evidence agrees, report the project's manager and cite the supporting paths. When signals conflict, show each source and what it says. Look for an explanation in the workspace configuration, CI working directory or a documented migration. If the choice is still unresolved, report it as unresolved and leave affected commands unrun. Obtain a decision if the task needs a command that depends on the choice. Use read-only inspection for identification.

For example, the user asks for npm in `web/`, `web/package.json` declares `pnpm@9.15.0`, `web/package-lock.json` is committed, and CI runs pnpm from `web/`. Report all four facts and check for migration guidance. Until the conflict is resolved, leave manager-dependent baseline commands unrun and defer install and lockfile changes. If the same npm lockfile and command belong to a separate workspace, they do not conflict with the verified pnpm choice in `web/`.

## Project guidance

Use a few representative files to infer ordinary conventions for layout, naming, error handling and test style under [coding standards](SKILL.md#apply-these-rules). If a consequential ambiguity remains, cite the conflicting evidence and ask for a decision while continuing independent work. For a convention audit, compare the supplied diff or files with the approved rules and representative files in the affected area and report deviations with paths.

Treat the project's approved guidance as its single authoritative style-rules file. When it already exists, adapt that file in place for approved conventions. If the project uses host entry files, point them at that authority where needed. Make routine edits within authorized scope directly. If establishing authority or changing an approved convention requires a project decision, surface that decision before changing the rules.

## Active host copy

Identify the active host and use its [host adapter](../../hosts/README.md) to follow the active loader or registration to the pack path. When several copies exist, report the resolved path and recorded version if available. If the loader or registration does not distinguish the copies, report the evidence needed to resolve it. This inspection can answer which copy loads without a setup preview.

For an authorized host setup preview, verify the active host and actual target path before previewing, then compare its existing guidance and permissions with the proposed changes. If the loaded copy or target remains unclear, report the missing evidence and defer the preview.

## First-entry trace

For an architecture orientation or a first change whose implementation is unfamiliar, map the relevant entry points and follow one representative input from a real command, route or handler into the code that owns the behavior. Start from a manifest, CI invocation or runtime registration, check each call or registration, and name the existing test or observable result. If a link in the trace cannot be verified, identify the missing edge and bound the map to the verified portion.

For a link-validation change here, `.github/workflows/docs.yml` invokes `scripts/check-docs.mjs`, whose check calls `checkMarkdownFile` in `scripts/check-docs/file-rules.mjs` and reaches `checkLinks`. The broken-link case in `tests/check-docs/cases.mjs` exercises that CLI with a missing target and checks for exit 1 and the file-and-line diagnostic. A similarly named fixture without a production caller cannot establish the entry path.
