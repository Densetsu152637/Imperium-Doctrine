# Build output

Role: shared. Load when: running a build that writes compiler or bundler output.

- Keep build output (any compiler or bundler output, such as a Rust `target/`) inside the worktree being built, or the main checkout when there is no worktree, in a directory its `.gitignore` covers (for example Cargo's default `target/`); check with `git check-ignore` and, if it is not ignored yet, add the rule to `.gitignore` in the task's change. Never redirect it outside that checkout (no `--target-dir` or `CARGO_TARGET_DIR` pointing elsewhere, never the system temporary directory). Each worktree keeps its own build directory, so concurrent builds never share one and retiring the worktree removes it.
