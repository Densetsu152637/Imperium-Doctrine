# Language guide: Blood

Checked against [anomalyco/blood v0.0.27](https://github.com/anomalyco/blood/releases/tag/v0.0.27), 2026-12-30. See [the language guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/language.md), [testing guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/testing.md), and [security notes](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/.github/SECURITY.md).

## Paradigm

- Value-oriented systems programming with compile-time ownership and explicit capability effects. Keep transformations local and pure; declare services in `needs` and failures in `fails`, then provide capabilities at the outer boundary.
- This guide is for early pre-alpha v0.0.27. Compatibility before 1.0 is not promised, and the ownership checker has known gaps. Cryptography and TLS are unaudited and unsuitable for production. Windows support is experimental.

## Conventions

- Pin `toolchain: "0.0.27"` in `workspace.blood` or `package.blood`. Review upstream release notes and migration guidance before upgrades; recheck this guide and examples for breaking releases and at 1.0.
- Use `namespace a.b`, `pub` for an intentional exported API, and `priv` for implementation details. Use dot paths for qualification and omit semicolons. Follow the project's formatter and compiler diagnostics.
- Prefer explicit `Result` handling with `?` and typed `fails` errors. Keep capability declarations visible at function boundaries; use `provide` near the application edge or in a focused test.
- Prefer value semantics and `@derive(Copy)` for small copyable values. Mark consuming single-use values `linear`; make ownership transfers explicit with `move` where required.

## Safety

- Treat compiler ownership checks as one safeguard, not proof of memory safety; known checker gaps are documented upstream.
- Keep secrets out of diagnostics and logs. Avoid the unaudited crypto and TLS libraries in production paths.
- Make I/O and task capabilities explicit. Bound input and concurrent work at service boundaries, and propagate typed failures instead of converting errors into success-shaped defaults.

## Performance

- Prefer `view T` for borrowed read access and avoid unnecessary `.clone()` because copies and allocations add work.
- Prefer `Vec` capacity-aware construction when the final size is known because it avoids repeated growth.
- Prefer incremental `blood check` and `blood test` during development because the compiler reuses unaffected results; use profiling before changing algorithms.

## Workloads

- For a small package, put its source in a `.blood` file, declare only its package name in `package.blood`, and add behavior checks as `test "name" { ... }` blocks.
- For filesystem or clock behavior, use the declared capability interface and provide `std.sys.MemFs` or a test clock so cases do not depend on the host environment.
- For larger workloads, use structured tasks with bounded ownership and cancellation; keep the scope responsible for joining its child tasks.

## Tooling

- Pin the compiler through the project toolchain field and review upgrades before changing it.
- Run `blood check` and `blood test` from the package directory; CI also checks the examples embedded in this guide.
- Linux x86-64 is the documented hosted target for the guide examples. The workflow verifies the v0.0.27 archive SHA-256 before extraction and checks the reported compiler version.

## Checked example

This example is extracted and both checked and tested by Docs CI.

```blood
namespace greeting
pub fn greet(name: str) -> str { "hello, ${name}" }
test "greets" { assert greet("blood") == "hello, blood" }
```
