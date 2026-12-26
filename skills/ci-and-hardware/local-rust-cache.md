# Local Rust cache

Role: shared. Lane: core. Load when: running the local Rust CI cache gate, building a nested route plan, or verifying a Rust receipt.

Use the installed pack's local-rust-cache.mjs run command. Pass -- followed by the exact original argv for direct Cargo build, check, test or rustc, or a direct rustc source compilation. The gate observes wrapped Cargo invocations and accepts zero only when Cargo reports fresh artifacts. Commands such as Rust doctest compilation and custom Cargo subcommands can lack observable coverage. Treat those jobs as unverified.

For an outer package or shell launcher, supply --plan <file> with a JSON array of objects containing directory (relative to the job worktree) and command (the exact Cargo or rustc argv). The launcher must call Node with DOCTRINE_RUST_CACHE_GATE as the script, then child -- and the planned argv for every nested Rust route. The outer process must wait for its children. Plan entries are consumed once and checked at the actual working directory. This interface assumes cooperative scripts and cannot observe unplanned processes that bypass it entirely.

For the validation queue, provide a fresh runId, the exact resolved head, and rustCommands entries with one-based index and argv. The holder uses the gate's --job, --run, --head and --command options to return structured evidence for the exact queue position and command. The workflow leaves missing or mismatched evidence unverified.

For local-proof verification, use --expect rust when the reviewed plan compiles Rust, or --expect non-rust for proven non-Rust work. Legacy receipts remain usable with explicit non-Rust verification. Schema local-proof/2 records the verification result and compiler counts, without raw output, environment or absolute paths.
