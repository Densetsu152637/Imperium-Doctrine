---
name: debugging
description: "Use when investigating incorrect behavior, regressions, exceptions, intermittent failures or incidents, including build, toolchain, test, container and stale artifact failures: reproduction, hypotheses, cause, repair, incident records."
---

# Agent Instructions: Debugging and Incident Investigation Workflow

Role: shared. Lane: core. Load when: the task concerns incorrect behavior, regressions or incidents.

## Scope and inputs

Use this workflow for incorrect behavior, regressions, exceptions, intermittent failures, or incidents, including diagnosis plans for application, test, build, and container failures. It owns causal investigation; tool-specific guides supply command and environment procedures. [Coding standards](../coding/SKILL.md) own implementation and the [validation guide](../../guides/validation.md) owns shared evidence requirements.

Assigned investigators use the [debugger profile](../../profiles/AGENTS.debugger.md).

- Establish expected and observed behavior, impact, affected versions/environments, reproduction inputs, and the first known failing and last known working states. Separate supplied reports from reproduced observations.
- Record the runtime/configuration and source revision; handle sensitive evidence under [environment configuration](../environment-configuration/SKILL.md#configuration-output).
- For an active incident, distinguish immediate containment from root-cause repair; record temporary mitigation, its limits, and the follow-up owner. Scope live-system actions through root; investigation does not grant production mutation authority.
- For compiler, dependency, analyzer, packaging or stale artifact failures, continue with [Build failure triage](#build-failure-triage) after this intake.

## Investigation

Script-first: the [debug-failure workflow](../../workflows/debug-failure.js) runs this section and the next as locate, investigate (one debugger per hypothesis family, each with a ledger), refute, prove on the old and repaired revision, and incident record stages, and returns a repair proposal with `pushed: false`; mitigation of a live system, the decision to repair and declaring the symptom resolved stay with root. Without a workflow runtime, follow the steps below.

1. Reproduce with the smallest representative case. If reproduction is unavailable, preserve evidence and label conclusions provisional.
2. Maintain a compact hypothesis ledger: candidate cause, supporting/contradicting evidence, discriminating check, and result.
3. Change one relevant factor at a time where practical. Preserve the failing evidence before changes and isolate mutable test resources under [Git usage](../worktrees/SKILL.md#parallel-work-and-worktrees).
4. For timing or concurrency failures, measure frequencies and timing; a single successful rerun does not establish an intermittent fix.
5. Use a bounded checkpoint under [shared execution defaults](../../AGENTS.md#execution-defaults), or root scheduling (skill `doctrine:dispatch`) when dispatching leaves. Stop when the causal chain is supported, remaining hypotheses cannot change the repair, or access/budget prevents further discrimination. Use [recovery](../recovery/stalls.md#stalls-and-recovery) for failed milestones; ordinary hypothesis experiments are not recovery retries.

### Build failure triage

Use [Scope and inputs](#scope-and-inputs) first. For a hosted failure, read the failing job log under [CI-first checks](../ci-and-hardware/SKILL.md#ci-first-checks). Record the job and source revision, target or module, OS and architecture, working directory, toolchain, lockfile, resolved configuration and artifact path. Use the job step plus checked-in manifests, wrappers and target definitions to identify the tool and task. If they disagree, resolve the invocation first.

1. Follow the failed target’s prerequisites. Separate configuration, dependency resolution, source generation, compilation or analysis, linking, packaging and runtime. In parallel logs, group diagnostics by task and prefer the first reliable error in a failed prerequisite. A missing generated header after a generator failed and the final nonzero exit are consequences. Keep independent root errors separate. If the job stopped at runner setup, report the setup failure and leave compilation unverified.
2. Choose one check below that can distinguish the leading causes. Preserve the failing inputs, vary one factor and use the narrowest authorized job or check with the same target and configuration. Stop with the missing evidence if the relevant job logs, toolchain or target are unavailable. Route changes to tool choice through [architecture](../architecture/SKILL.md) and activation changes through [environment configuration](../environment-configuration/SKILL.md) when the task is a design or setup request.
3. Verify the repaired task on the same configuration before running downstream checks. Record the artifact identity or digest, producer revision and the path the consumer actually loaded. If newly produced bytes pass but the consumer still reads older bytes, trace the output directory, cache key and deployment selection before changing source. If a fresh, correctly selected artifact still fails, continue the investigation at the failing boundary.

If evidence identifies a missing or corrupt tool or dependency, an already authorized repair can include installing or reinstalling the required version. Use the project's pinned package configuration and permitted sources, then recheck the failed prerequisite. If installation or its source is outside the current permission, stop and report the missing authority before changing the environment.

The cases below are diagnostic examples. Run only the project’s existing authorized checks for the identified target.

#### TypeScript and JavaScript

- Locate the failing package script and its effective `tsconfig`, including inherited options and project references. For a missing import, compare the compiler resolution trace with the package exports, path aliases and actual resolver mode. If resolution succeeds and the compiler reports a type mismatch, inspect that declaration and its caller. Repeat the affected package’s typecheck. A successful transpile or bundled output does not prove typechecking passed.
- Identify Bun from the failing command, `packageManager`, and `bun.lock` or `bun.lockb`. Check the declared runtime and lockfile separately, then isolate install resolution, package scripts, bundle or test behavior. An import that resolves yet fails on a Node API or native extension calls for the same fixture on the declared runtime and supported baseline. A frozen lockfile mismatch calls for reconciling the manifest and lockfile under the pinned manager. Keep runtime or lockfile migration in its own design decision.

#### React and Next.js

- Determine the actual bundler from the package script, framework version, flags and build log. Use the package’s independent typecheck before treating a bundler module error as a type error. For hydration, compare initial server and browser output for the same request, including locale and time. For a server-component error, follow the import chain from the client boundary to the server-only module. Use a focused render or build to confirm the boundary after repair. A clean client build alone leaves hydration unverified.
- For Turbopack, compare the installed Next.js version, enabled mode and required plugins, loaders or webpack options. A required option unsupported by that version blocks a switch. Under an approved comparison, keep the source and fixture fixed, exercise production build and middleware behavior, and measure cold build, warm rebuild and hot reload separately. Faster hot reload leaves correctness and production parity unverified until those checks pass.

#### CMake and C++

- Match the configure preset and build directory to the generator, compiler, architecture and build configuration. If package discovery fails, inspect the package config and toolchain paths before compiling. For a template failure, trace the first failing instantiation to its source and confirm the target’s language standard and defines. For a linker failure, inspect the actual link inputs and unresolved symbol, comparing its declaration and definition, ABI, symbol visibility and library architecture. If the object was never built, trace compilation first.
- Narrow the check to the configured target and failing translation unit or link step. For analyzer findings, use the matching compilation database and analyzer rule. A clean compile leaves an analyzer finding open, and a different preset cannot confirm the reported linkage result.

#### Flutter and Dart

- Identify the Flutter and Dart versions, `pubspec.yaml`, lockfile and platform target. Start at the failing prerequisite. For Pub, compare the SDK and package constraint chain. For missing generated files, inspect the generator’s inputs and its earliest error. For an analyzer diagnostic on a present source file, check that file with the package’s configured analyzer.
- If analysis passes and packaging fails, read the platform log. Check Android variant, Gradle and SDK for Android, or Xcode scheme, SDK and signing for iOS. Verify the same target and stage. A passing Dart analysis leaves the platform build unverified.

#### Django

- Find the failing management command, settings module, app and database alias. For migrations, compare the checked-in graph, applied migration records and actual schema using read-only evidence. A recorded migration with a missing column is schema drift. Stop before applying, faking or reversing migrations and use the [migration workflow](../operations/migrations.md).
- For `collectstatic`, inspect settings, storage backend, finder output and the first unavailable input or unwritable destination. Test the affected command in an authorized disposable environment with the same settings. Successful imports leave migration and static collection results unverified.

#### Go

- Use `go.mod`, `go.sum` and any active `go.work` to identify the package graph and effective toolchain. If resolution fails, inspect the selected module or workspace replacement. If files are excluded, compare build constraints, `GOOS`, `GOARCH` and `CGO_ENABLED`. For a cgo error after selection, inspect the C compiler, target sysroot and native link inputs.
- Separate compiler diagnostics from vet or linter findings, preserving the failing package, tags and analyzer rule. Verify the affected package with the same settings and stage. A successful build with cgo disabled leaves the enabled target unverified.

#### Gradle, Kotlin and Java

- Identify the Gradle wrapper, JDK, failing task path, plugin versions and module configuration. Android tasks select a variant, Kotlin Multiplatform tasks select a platform and source set, and generic Gradle tasks follow their configured project or plugin. Read configuration failures before resolution, and resolution before compilation when the later task depends on it. Compare wrapper, JDK, Kotlin and Android plugin compatibility before changing source for a configuration error.
- Locate the first failing module, configuration or source. A dependency rejection needs the selected graph and constraints. A Kotlin compiler error needs the affected compile task and source. detekt and ktlint failures need their own rules and tasks. A passing Kotlin compile leaves these checks unverified.
- For Maven, identify the wrapper, effective POM, active profiles, toolchain and failing reactor module or plugin goal. For Gradle, use the corresponding module task and selected dependencies. Read plugin metadata to distinguish Spring Boot packaging from Quarkus augmentation or native packaging. Verify the same goal and profile. A successful Java compile leaves repackaging or augmentation unverified.

#### Rust

- Confirm the workspace root and member, target, toolchain, declared `rust-version`, lockfile and selected features. Check a resolution failure against the selected graph before changing code. For an unsupported version, identify the dependency or language feature that requires a newer compiler and check the project’s minimum-supported-version job.
- For compiler diagnostics, start with the earliest relevant ownership or trait error and follow its borrow or obligation chain. For a linker error, inspect the target linker and native library or symbol after compilation succeeds. Rerun the affected package and feature combination, including the declared minimum toolchain when affected. A default-feature check leaves a failing alternate feature combination unverified. Follow [CI-first checks](../ci-and-hardware/SKILL.md#ci-first-checks) for the rerun. Every authorized local Rust rerun must use the installed `sccache` without pinning cores. If it is unavailable, leave the local rerun unverified.

#### Swift and Xcode

- Distinguish a SwiftPM package from an Xcode workspace or project using the invoked job and manifests. For package resolution, inspect `Package.swift`, `Package.resolved`, the selected package revision and the Swift tools version. For Xcode, match scheme, configuration, destination and SDK before reading the first compile, link or archive error.
- If the archive fails at signing, compare the bundle identifier, entitlements, team and provisioning profile using redacted metadata. Verify a repair on the same authorized archive target. A simulator build without signing leaves device signing unverified.

#### Native extension build

- Read the supplied failing job log and redacted build metadata. Identify the extension target, framework and accelerator versions, compiler ABI and architecture. Investigate a compiler mismatch separately from dependency and link failures. For example, compare the ABI setting in the recorded compiler invocation with the metadata of the linked framework library. For build-only diagnosis, stop when the evidence runs out or verification would require model execution.

#### Flox environments

- For a failed activation, compare the environment manifest and lock, target system and noninteractive shell with the checked-in configuration. Separate package resolution from activation hooks and service readiness. A resolved lock with a hanging CI step calls for checking hooks for interactive input and checking service health separately from process startup. Verify activation in the same authorized shell and platform, then confirm any required service readiness. If the lock does not support the platform, stop before attributing the failure to application code.

#### Local artifact compatibility

- If a package or export is rejected after a successful build, correlate the producer’s revision and format version with the actual consumer and input digest. Use a read-only, isolated copy of the authorized local artifact. Inspect a bounded header or metadata excerpt with the documented reader or format spec and a known-good sample. Record observed offsets and values separately from inferred fields. If the version, layout or accessible evidence is insufficient, stop with the unknown field and request a compatible export or specification. Verify with the authorized consumer against the same concrete input. A matching signature alone does not prove compatibility.

## Hard bugs

Some defects resist the steps above. For these, add the following discipline.

- Split a hard problem into subproblems, such as "the test compiles", "the failing test is identified", and "the first failure is fixed". Give each its own ledger. Start a subinvestigation only when its answer changes the main repair; otherwise drop it or hand it to a separate agent.
- Before debugging, confirm that the logs or traces you rely on actually fire. If they never fire, fix or replace the instrumentation first, or record that the path is unknown.
- When the failure reproduces for one party but not another, diff the runtime, configuration, and source revision before any code change.
- Keep a hypothesis ledger in the task checkpoint when the work spans sessions, so the next agent starts from the same evidence.
- If a stuck trigger fires, stop and follow [stuck triggers](../recovery/stalls.md#stuck-triggers). Escalate or replan; do not run another variant of the same check.

## Repair and validation

- Return the causal explanation, evidence locators, rejected alternatives, and the smallest repair to the assigned implementer through root. Distinguish a workaround from a root-cause fix.
- Record the defect's outcome as a GitHub issue in the affected repository, not as a roadmap or plan node. The issue text states what was observed (the build or commit, and the steps), what was expected, and boolean acceptance checks, with the `bug` label. A security defect gets no public issue (see Issue visibility); its private record uses the `security` label. Root files the issue under skill `doctrine:git-publication`; a leaf proposes the issue text in its result, and the debug-failure workflow returns it as `issue` (title, body, labels). The fix PR links the issue with `Fixes #N`.
- Issue visibility: an issue in a public repository is world-readable and indexed, so check the issue text before filing for local paths, usernames, machine specifics, private project names, session ids, tokens or keys, and content from private repositories or session transcripts, and redact or generalise it. A leaf's proposed issue text is already redacted, so root re-checks it before filing rather than assuming it is clean. A security defect is normally fixed inside its PR's review round with no public issue; one found after merge is recorded privately and fixed in a PR whose public text holds no exploit detail.
- Where feasible, demonstrate the failure on the old revision and success on the repaired revision with the same regression check, and validate adjacent failure paths under [shared validation](../../guides/validation.md#shared-validation-rules).
- For incidents, verify recovery against the affected service behavior over the relevant observation window, including any residual mitigation. Report symptom resolution separately from certainty about the cause.
- Deliver reproduction steps, tested revisions/environment, experiment outcomes, root-cause confidence, repair/mitigation, and remaining uncertainty. Submit genuinely reusable lessons through catalog maintenance.

## Incident record

For an active incident, mitigation comes first, under user authority through root (see [Scope and inputs](#scope-and-inputs)); the record is written alongside and completed after recovery.

- Timeline: detection, each decision and action with its time and actor, mitigation, recovery and the end of the observation window, with evidence locators.
- Impact: affected users, services, data and duration, measured where possible and marked estimated otherwise.
- Causal chain: trigger, root cause and the contributing factors that let it reach users, each marked confirmed or hypothesis.
- Action items: each with an owner, a due point and a verification check; reusable lessons from them go to root as lesson candidates.
