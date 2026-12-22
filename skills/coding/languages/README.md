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
