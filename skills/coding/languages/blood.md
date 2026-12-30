# Language guide: Blood

Checked against [anomalyco/blood v0.0.27](https://github.com/anomalyco/blood/releases/tag/v0.0.27), 2026-12-30.

## Paradigm

- Blood uses value semantics, compile-time ownership and explicit capability effects. Declare required services with `needs`, typed failure variants with `fails`, and supply capabilities with `provide`. See upstream's pinned [language](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/language.md), [effects](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/effects.md), and [ownership](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/ownership.md) cards.
- This guide covers early pre-alpha v0.0.27. Compatibility before 1.0 is not promised, and the ownership checker has known gaps. Cryptography and TLS are unaudited and unsuitable for production. Windows support is experimental. See upstream's [README](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/README.md), [security notes](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/.github/SECURITY.md), and [Windows guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/windows-bootstrap.md).

## Conventions

- Pin `toolchain: "0.0.27"` in `workspace.blood`; upstream's [packages guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/packages.md) describes manifests. Review release notes and [upgrade guidance](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/upgrading.md) before upgrades, then recheck this guide and examples for breaking releases and at 1.0.
- Use `namespace a.b`, `pub` for an intentional exported API, and `priv` for implementation details. Use dot paths for qualification and omit semicolons. Follow upstream's [language](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/language.md) and [style](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/style.md) cards.
- Prefer typed errors via `fails` and `?`. Keep capability requirements visible at function boundaries; use `provide` where the application or test supplies services. See upstream's [effects guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/effects.md).
- Use `@derive(Copy)` for values suitable for copying. Use `linear` for values that must be consumed once and `move` at ownership-transfer call sites where required. See the upstream [ownership guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/ownership.md).

## Safety

- Treat compiler ownership checks as one safeguard, not proof of memory safety; known checker gaps are documented in upstream's [security notes](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/.github/SECURITY.md).
- Avoid upstream's unaudited crypto and TLS libraries in production paths; see its [security notes](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/.github/SECURITY.md).
- Keep I/O and task capability requirements explicit and propagate declared failures. See upstream's [effects](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/effects.md) and [concurrency](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/concurrency.md) cards.

## Performance

- Prefer `view T` for borrowed read access and avoid unnecessary `.clone()` because copies and allocations add work; see upstream's [ownership guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/ownership.md).
- Use upstream's [profiling and performance tools](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/perf.md) to measure allocations, copies and runtime before tuning hot code.
- Prefer incremental `blood check` and `blood test` during development because the compiler reuses unaffected results; see upstream's [README](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/README.md) and [testing guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/testing.md).

## Workloads

- For a small package, put source in a `.blood` file, declare its name in `package.blood`, and add behavior checks as `test "name" { ... }` blocks; see upstream's [packages](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/packages.md) and [testing](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/testing.md) guides.
- For filesystem or clock behavior, use the declared capability interface and provide `std.sys.MemFs` or a test clock so cases do not depend on the host environment; see upstream's [testing guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/testing.md).
- For task workloads, use structured scopes and joins so child-task lifetimes are owned; see upstream's [concurrency guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/concurrency.md).

## Tooling

- Pin the compiler through the workspace toolchain field; upstream's [packages guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/packages.md) and [upgrade guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/upgrading.md) cover selection and upgrades.
- Run `blood check` and `blood test` from the package directory; upstream documents these in its [testing guide](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/docs/guide/testing.md). Docs CI checks the examples embedded in this guide and reads the `listed`, `picked`, `executed` and `passed` fields from the pinned CLI's [test receipt](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/compiler/drive/test_run/receipt.blood).
- Linux x86-64 is a documented target in upstream's [README](https://github.com/anomalyco/blood/blob/635fdfc3b31d20361847ba01d5da6d3fd8193937/README.md). This workflow verifies the v0.0.27 archive SHA-256 before extraction and checks the exact reported compiler version.

## Checked examples

Docs CI extracts exactly two examples and runs both `blood check` and `blood test` for each.

```blood
namespace greeting
pub fn greet(name: str) -> str { "hello, ${name}" }
test "greets" { assert greet("blood") == "hello, blood" }
```

```blood
namespace counter
@derive(Copy, Eq)
pub struct Counter { value: u64 }
pub fn Counter.next(c: Counter) -> Counter { Counter { value: c.value + 1 } }
test "increments" { assert Counter.next(Counter { value: 4 }) == Counter { value: 5 } }
```
