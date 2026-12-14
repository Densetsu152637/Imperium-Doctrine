# Failure catalog: CI and build environments

Topical part of the [failure catalog](failure-catalog.md); IDs are stable and the index lives there. Entry structure: [entry template](../templates/failure-entry.md).

### FAIL-005: Shared cargo target dir reuses stale artifacts

```text
ID: FAIL-005; short title: shared cargo target dir reuses stale artifacts; status: candidate
Applies to: Rust workspaces built from several git worktrees that point CARGO_TARGET_DIR (or
  build.target-dir) at one shared directory, to save disk and rebuild time. Symptom: the first
  build in a new worktree finishes quickly and tests run old code, or a fix appears not to take
  effect, although the sources changed.
Does not apply to / invalidation conditions: each worktree keeps its own target directory
  (the default); a build tool that fingerprints file content instead of mtime.
Observed symptom and impact: the build tool decides freshness from source file mtimes against
  the stored fingerprints. A new worktree's files were written (checkout time) before the
  shared artifacts' recorded build time, so they were judged fresh and artifacts built from
  another worktree's different sources were reused.
Evidence: Imperium parallel-PR work, 2026-12-14.
Cause: confirmed for the mtime mechanism; the exact trigger (checkout older than the last
  build in the shared directory) was observed, not exhaustively reproduced.
Failed approaches and why they did not help: building again (still considered fresh); reading
  the test output for the old behaviour as a code bug.
Smallest successful correction: touch the crate sources (every Cargo.toml and src file) before
  the first build in each worktree that shares a target directory, so their mtimes are newer
  than the shared artifacts; or give each worktree its own target directory under the
  build-output rule.
Verification procedure and actual result/revision: not yet verified by a controlled repeat;
  promote after one confirmed run where touching changed the outcome.
Recurrence/evidence links; last verified date; maintainer/owner: as Evidence; 2026-12-14;
  workflow maintainer.
Supersedes / superseded by: none.
```

### FAIL-006: Self-hosted runner mutates the owner's toolchain profile

```text
ID: FAIL-006; short title: self-hosted runner mutates the owner's toolchain profile; status: verified
Applies to: a GitHub Actions self-hosted runner on a machine the owner also develops on, where
  the runner process inherits the owner's CARGO_HOME, RUSTUP_HOME, UV_CACHE_DIR and
  UV_PYTHON_INSTALL_DIR (or their default locations under the user profile). Symptom: the
  owner's installed binaries disappear, or the default Rust toolchain changes, after CI runs on
  the runner; on Windows, steps using bash run under WSL.
Does not apply to / invalidation conditions: hosted runners; a runner under its own user account
  or with its own toolchain homes set in its .env; runners for a repository that never runs
  Rust or uv jobs.
Observed symptom and impact: Swatinem/rust-cache's post-job cleanup deleted binaries in the
  owner's bin directory, and dtolnay/rust-toolchain ran rustup default, switching the owner's
  default toolchain. Both hit tools the owner used outside CI.
Evidence: Imperium CI-speed work on a self-hosted runner, 2026-12-14.
Cause: confirmed. The actions assume an ephemeral runner home and act on whatever CARGO_HOME
  and RUSTUP_HOME point to.
Failed approaches and why they did not help: restoring the deleted binaries by reinstalling
  (the next job deleted them again).
Smallest successful correction: in the runner's .env set CARGO_HOME, RUSTUP_HOME, UV_CACHE_DIR
  and UV_PYTHON_INSTALL_DIR to directories under the runner folder, restart the runner, and
  put Git Bash before WSL on PATH; route only owner-authored same-repository pull requests to
  the runner (Dependabot is same-repository), and never auto-approve fork workflow runs.
Verification procedure and actual result/revision: after the .env change, jobs ran with the
  isolated homes and the owner's bin directory and default toolchain stayed unchanged across
  runs.
Recurrence/evidence links; last verified date; maintainer/owner: as Evidence; 2026-12-14;
  workflow maintainer.
Supersedes / superseded by: none.
```
