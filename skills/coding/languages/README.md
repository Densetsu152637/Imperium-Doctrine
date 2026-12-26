# Language guides

Role: shared. Lane: core. Load when: writing or reviewing code in a language; load only that language's guide. A React file (`.jsx` or `.tsx`, or a React component or hook in `.js` or `.ts`) loads both react.md and typescript-javascript.md; plain `.js` or `.ts` loads only typescript-javascript.md.

Load under the [coding standards loading rule](../SKILL.md#apply-these-rules). Each guide applies a language's mainstream community conventions. Project configuration (formatter settings, lint rule sets, style guides, toolchain versions) wins over a guide; a surrounding file's style is not a project convention. The [language defaults](../conventions.md#language-defaults) table stays the paradigm summary, and each guide's Paradigm section agrees with it.

## Template

Every guide has the same six sections, kept short and checkable (a guide may add subsections, such as SQL dialect notes):

1. **Paradigm**: the default paradigm and how to apply it in that language.
2. **Conventions**: naming, layout, formatter and linter with recommended rule sets, error handling, modules and packages, typing.
3. **Safety**: pitfalls that cause defects or vulnerabilities.
4. **Performance**: optimisations a reviewer looks for, each as "prefer X over Y because Z".
5. **Workloads**: recipes for common workloads with their typical wins.
6. **Tooling**: commands to enforce the guide in CI.

## Using a guide

- Writing: follow Paradigm and Conventions for new code, check Safety before finishing, and use Performance and Workloads where the code is on a hot path or handles large inputs.
- Reviewing: check new or changed code against Paradigm, Conventions and Safety, and look for missed Performance and Workloads items. Rank and route performance findings with the [performance review guide](../performance.md#review-findings). Safety violations and paradigm deviations in new code are defects; style already enforced by the project's formatter or linter is not reported; other convention points are improvements.
- Tooling: run the project's configured tools; where a project has none, the Tooling section names the usual set. Flags and rule names are given only where they are stable; check the tool's documentation for the installed version.
- Mixed code (for example SQL inside Python, or shaders inside a C++ engine) uses each language's guide for its part.

### Choose the review check

1. Identify the changed boundary and its callers: public type, acquired resource, shared state, expected failure or package tool. Confirm the supported version and checks in the manifest and CI workflow. An explicit language or package-tooling check uses the matching guide's Tooling section even when no source changes. A React hook uses both the React and TypeScript guides. A Composer formatter check uses the PHP guide and Composer scripts.
2. Use the [Index](#index) to select the matching case. For each resource, name who acquires it, whether callers borrow or own it, and who closes it on success, error and cancellation. For state changes, list legal transitions and who may write them. For failures, identify the caller-visible type, recovery action and cleanup evidence.
3. Run a working case and a near-miss that changes only the decision under review. Expect the working case to pass and the near-miss to produce the named diagnostic or failure. Record the tool/version, fixture, result and remaining limits under [coding validation](../SKILL.md#validation-and-completion). If the near-miss passes, first check that the target and flags are active. Add a behavior check for undetected failures or mark the claim unverified.

### Check public and generated contracts

Run these fixtures with the owning project's baseline compiler and package tools.

- **[TypeScript](typescript-javascript.md#conventions).** Give an exported function an explicit return contract and infer locals. Use a type alias for a closed discriminated result. Use an interface when consumers are intentionally allowed to extend or augment it. Compile a consumer that handles every result variant, then return an undocumented variant from the implementation. The compiler should reject the variant at the exported boundary. Restore the declared shape or revise the contract with its callers.
- **[Dart](dart.md#conventions).** Use explicit return types on public APIs, especially `Future<Result<T>>` or another fallible result that callers branch on. Follow checked-in generator inputs, tool pins and generated-file markers such as `// GENERATED CODE`. Change an annotated source and run the repository's generator. A second run must leave the generated diff unchanged. A stale generated binding should fail analyzer or generation-diff checks. Regenerate from the tracked input and test the consumer.
- **[F#](fsharp.md#conventions).** Use a focused qualified module such as `Invoice.load` and pass the lookup function explicitly. Bundle lookup and save into a dependency record once they represent one storage boundary. Substitute a fake lookup that returns a missing invoice and assert that saving is skipped. A test that still uses real storage reveals a hidden dependency. Pass it at the boundary and rerun.
- **[Perl](perl.md#conventions).** Check the declared minimum Perl and CI matrix. Use native signatures on projects whose baseline permits them, for example stable signatures with `use v5.36` and a default in `sub quote ($name, $unit = 'item')`. Test the required argument, default and extra-argument rejection. In a Moo module, use reviewed `@EXPORT_OK` entries and checked read-only attributes (`is => 'ro'` with an `isa` validator) for value objects. A consumer can import the public function and construct a valid value, while importing a private helper, supplying an invalid value or trying to change an attribute fails. If the minimum version lacks the chosen signature support, keep the existing calling convention until the project changes its baseline.
- **[PHP](php.md#tooling).** In a project already using Pint, read `composer.json`, the lock file and the configured PSR conventions. Use checked-in Composer scripts for Pint in check mode and the configured static analyzer. Run both on conforming code, a formatting drift fixture and a separate type mismatch. Expect only the corresponding tool to flag each near-miss. If neither fails, confirm that the scripts invoke the locked tools and include the target source. Fix the source and rerun both.

### Check resource and state ownership

- **[C++](cpp.md#safety).** Use RAII for an owned handle. A view such as `std::span` borrows and must stay within the backing buffer's lifetime. Make template requirements explicit, for example with a concept that rejects types without the required operation. Compile a valid client and an invalid instantiation. Exercise a moved-from owner, early failure, and stop-and-join of a worker before destroying its shared data. Expect one release, a compiler diagnostic for the bad instantiation and a sanitizer or lifetime check to expose a dangling view or racy teardown. Repair the ownership boundary and rerun the relevant checks.
- **[Rust](rust.md#conventions).** Have a text transformation accept a borrowed fallback and return `Cow<'a, str>` when valid input can pass through unchanged. Assert that the fallback is `Borrowed` and the changed text is `Owned`. Model constrained state changes with an enum and expose transitions through the owner's API. If only the owning crate may implement a trait, require a sealing trait in a private module. Compile a legal caller and separate compile-fail cases for an illegal transition encoded in the API and a downstream implementation of the sealed trait. If mutation still escapes the owner, narrow the public API.
- **[Kotlin](kotlin.md#conventions).** Choose by receiver and returned value: `apply` has `this` and returns the receiver, `also` has `it` and returns the receiver, `let` maps `it` to a result, `run` maps `this` to a result and `with` maps an explicit receiver to a result through `this`. Keep extensions, including computed extension properties, with the receiver's owning module. For an adapter that adds one behavior to a store, use `Store by delegate` and override that behavior explicitly. Test a call through `Store` and a nullable mapping. A receiver returned in place of the mapped result, or a delegated method that drops the override, must fail the type check or behavior assertion. Simplify the scope function or make dispatch explicit.
- **[Swift](swift.md#conventions).** Inject a loader protocol and use a fake to drive an actor-owned mutable cache with `Sendable` inputs and outputs. Run strict concurrency checks supported by the target. Pass a deliberately non-Sendable value into the actor and reuse it outside. Expect an isolation diagnostic. For targets with Swift 6.2 caller isolation enabled, audit async methods doing CPU-heavy work. Mark deliberate offloading with `@concurrent` where the target supports it. Hold the fake worker at a controlled suspension and verify the cache still accepts a second request and rejects a late result after cancellation or invalidation. Measure responsiveness under representative CPU load. If either fails, fix the crossing type, the execution boundary or the stale-result guard.

### Check failure behavior

- **[Go](go.md#conventions).** Start with a typed constructor such as `NewReader(source Source)`. Add functional options only for genuinely optional settings, such as a buffer size with a documented default. Validate option values once at construction. If a type promises a useful zero value, test it as declared, for example a counter whose zero starts at 0 and whose mutex needs no initialization. Wrap errors with `%w` and let callers test `errors.Is` or `errors.As`. A working test reads with defaults, and missing input preserves its cause. Add an invalid option and an error wrapper using `%v`. The first must be rejected at construction and the second must fail the cause assertion. Repair validation or wrap the original cause.
- **[Python](python.md#conventions).** Give a file reader a typed boundary and acquire the file with `with`. Translate `FileNotFoundError` to the expected missing-file result only around the fallible call. Drive the boundary with a valid file, a missing path and a failing decoder. Verify the file closes if decoding fails and that the decoder's failure remains observable. If a broad catch emits the missing-file result for the decoder case, narrow the handler and rerun both cases.
- **[Solidity and its client](solidity.md#safety).** For token amount display, confirm the chain and contract, read supported `decimals()` metadata at runtime and cache validated metadata by chain ID and token address. Convert smallest-unit values with integer arithmetic or decimal strings. Try the same address on two fixture chains with different decimals, and round-trip a value above the client's safe integer range. A shared cache key or a floating-point conversion should fail those assertions. If metadata is missing or invalid, surface a conversion error and keep the raw integer amount. Avoid assuming a default precision or building a transaction from a guessed amount.
- **Service retries.** Load [interface design](../design.md#decoupling-and-interfaces) for service-wide failure contracts, and the [debugging workflow](../../debugging/SKILL.md) if a retry incident is already occurring. Define typed retryable and permanent failures, attempt and elapsed-time limits, bounded backoff with jitter and cancellation. Specify when a breaker opens, the sparse probes allowed while half-open and the conditions for closing. Surface safe user feedback for permanent failure, exhausted retries and the open breaker. Use a fake clock and seeded randomness to drive a transient recovery, a permanent failure and an exhausted budget. Assert attempt times, cancellation, call count and returned feedback. A retry on permanent failure or a request sent through an open breaker without a probe slot fails the test. Correct the policy at the shared boundary.

### Check refactor and removal evidence

- For a behavior-preserving refactor, use [coding validation](../SKILL.md#validation-and-completion) and the [characterization precedent](../../operations/migrations.md). Identify observable behavior at affected callers and add missing examples before restructuring. For a parser change, establish green on representative output and malformed input, then run the same cases after the refactor. A changed error or result stops the refactor. Restore the behavior or raise an intentional contract change with its owner.
- For dead code, use [change hygiene](../maintainability.md#change-hygiene). Rank candidates by risk, starting with private functions. Check code references, published exports and downstream contracts, dynamic imports and runtime registries, packaging, build scripts and dependency manifests. A clean reference search can still miss a plugin loaded through a registered string name. Keep a candidate if any supported path still uses it or evidence is missing. In a small rollback unit, remove only candidates with sufficient evidence, rebuild the package and exercise supported entry points, optional paths and representative consumers. A failed import or startup smoke test means restore that unit and investigate the missed path.

## Index

| Language | Guide |
| -------- | ----- |
| Python | [python.md](python.md) |
| TypeScript, JavaScript | [typescript-javascript.md](typescript-javascript.md) |
| React (JSX, TSX) | [react.md](react.md), loaded with typescript-javascript.md |
| Rust | [rust.md](rust.md) |
| Go | [go.md](go.md) |
| C | [c.md](c.md) |
| C++ | [cpp.md](cpp.md) |
| C# | [csharp.md](csharp.md) |
| Java | [java.md](java.md) |
| Kotlin | [kotlin.md](kotlin.md) |
| Swift | [swift.md](swift.md) |
| Objective-C | [objective-c.md](objective-c.md) |
| Dart, Flutter | [dart.md](dart.md) |
| SQL (all dialects) | [sql.md](sql.md) |
| Ruby, Rails | [ruby.md](ruby.md) |
| PHP | [php.md](php.md) |
| Perl | [perl.md](perl.md) |
| Lua, LuaJIT | [lua.md](lua.md) |
| R | [r.md](r.md) |
| Julia | [julia.md](julia.md) |
| MATLAB, Octave | [matlab-octave.md](matlab-octave.md) |
| Scala | [scala.md](scala.md) |
| Haskell | [haskell.md](haskell.md) |
| OCaml, ReasonML | [ocaml.md](ocaml.md) |
| F# | [fsharp.md](fsharp.md) |
| Elixir, Erlang, Gleam | [beam.md](beam.md) |
| Clojure, ClojureScript | [clojure.md](clojure.md) |
| Common Lisp, Scheme, Racket | [lisp-family.md](lisp-family.md) |
| Zig | [zig.md](zig.md) |
| Nim | [nim.md](nim.md) |
| D | [d.md](d.md) |
| Fortran | [fortran.md](fortran.md) |
| COBOL | [cobol.md](cobol.md) |
| Ada, SPARK | [ada.md](ada.md) |
| Visual Basic .NET | [vbnet.md](vbnet.md) |
| Groovy, Gradle Groovy DSL, Jenkins pipelines | [groovy.md](groovy.md) |
| Elm | [elm.md](elm.md) |
| Crystal | [crystal.md](crystal.md) |
| Solidity | [solidity.md](solidity.md) |
| Bash, POSIX sh, zsh | [shell.md](shell.md) |
| PowerShell | [powershell.md](powershell.md) |
| HTML | [html.md](html.md) |
| CSS, SCSS, Sass | [css.md](css.md) |
| WebAssembly | [webassembly.md](webassembly.md) |
| GLSL, HLSL, WGSL, Metal Shading Language | [shaders.md](shaders.md) |
| CUDA, HIP, OpenCL | [gpu-compute.md](gpu-compute.md) |
| Verilog, SystemVerilog, VHDL | [hdl.md](hdl.md) |
| Assembly (x86-64, ARM64) | [assembly.md](assembly.md) |
| Prolog | [prolog.md](prolog.md) |
| Terraform, OpenTofu (HCL) | [terraform.md](terraform.md) |
| Nix | [nix.md](nix.md) |
| Make, CMake | [build-systems.md](build-systems.md) |
| YAML, JSON, TOML | [config-formats.md](config-formats.md) |

For a language with no guide, apply the Template using its official style guide, formatter and linter, and keep its paradigm consistent with the closest row of the [language defaults](../conventions.md#language-defaults).
