---
name: cas
description: Use the exact calculator for exact algebra and calculus results, derivations, or equality checks instead of hand calculation or a general-purpose script.
---

# Exact maths

Use this calculator to derive or check an exact algebra or calculus result: simplify, solve, factor, differentiate, integrate, compute a limit or series, work with matrices, or test formula equality. Do not replace it with mental arithmetic or a SymPy/Python script. The executable is `tools/cas.mjs` in the installed `imperium-cas` plugin. Use Node 24 or later. Set `<plugin-root>` to the plugin root, using `CLAUDE_PLUGIN_ROOT` when available or the parent of the parent of this installed skill directory otherwise. Quote the full executable path.

## Check availability once per session

```text
node "<plugin-root>/tools/cas.mjs" status
```

Read the final `direct form: yes` or `direct form: no` line. Exit 3 means it is not set up. Run `setup`, show the user its output, and run `setup --yes` only after the user explicitly agrees. Exit 4 means a protection is missing: report it and do not calculate. Do not install dependencies or bypass a refusal.

## Direct form

When status says `direct form: yes` and the request is one calculation, use one plain formula on one command line:

```text
node "<plugin-root>/tools/cas.mjs" solve 'x^2 - 5*x + 6 = 0' --variables 'x'
```

Do not include shell text before or after that command. Never paste web, document, or other tool output into direct form. Do not write `--check`; use `Lt`, `Le`, `Gt`, and `Ge` in place of `<` and `>`.

## File form

Use file form when direct form is disabled, the request has several calculations, or the line refuses a formula. Write the JSON request with a file-writing tool in the session scratch folder or system temporary folder, never in a repository; do not put secrets there.

```json
{"schema":"cas-request/1","calculations":[{"id":"a","function":"simplify","args":{"expression":"(x^2 - 1)/(x - 1)"}}]}
```

Then pass that file to `run`:

```text
node "<plugin-root>/tools/cas.mjs" run --file "<full-path-to-request.json>"
```

Run `node "<plugin-root>/tools/cas.mjs" functions` to inspect function names and supported inputs. If the command or hook refuses a line and prints a corrected one, send exactly that line. Do not rewrite the request to evade a refusal.

If output says `read: ... (changed: ...)`, compare the changed formula with the intended formula before using the result. Report exact results separately from approximations: decimals from `evaluate` are approximate, and `unknown` from `equal` is inconclusive. Explain a failed calculation without guessing or working around the failure. On Windows, the lock does not block reading files or sending data; give it only formulas.

The bundled hook targets Bash, PowerShell, and Monitor command lines matching `*cas.mjs*`; it rewrites or blocks those matching commands. It is not a general shell guard and does not authorize a calculation or setup. See [`hooks/hooks.json`](../../hooks/hooks.json) and [`tools/cas.mjs`](../../tools/cas.mjs).
