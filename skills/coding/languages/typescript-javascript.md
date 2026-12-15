# Language guide: TypeScript and JavaScript

Role: shared. Load when: writing or reviewing TypeScript or JavaScript code (browser, Node.js, Deno or Bun).

## Paradigm

- FP for transformations, modules and components for structure, classes only for meaningful state or lifecycle, per the [language defaults](${CLAUDE_PLUGIN_ROOT}/skills/coding/conventions.md#language-defaults).
- In a host whose loader refuses `$` unless it is passed a named function declaration, as Claude Code plugin hooks modules do, dispatch stays a `switch` of one-line delegations to named function declarations ([hosted-loader exception](${CLAUDE_PLUGIN_ROOT}/skills/coding/design.md#hosted-loader-exception)).
- Apply the [functional rules for TypeScript and JavaScript](${CLAUDE_PLUGIN_ROOT}/skills/coding/patterns/functional.md#typescript): `const` by default, discriminated unions with exhaustive checks, `readonly`, no `any`, immutable updates.

## Conventions

- Naming: `camelCase` values and functions, `PascalCase` types, classes and components, `UPPER_CASE` for true constants; kebab-case or the framework's file naming.
- Format with Prettier (or Biome); lint with ESLint flat config (`eslint.config.js`) using `@eslint/js` recommended and typescript-eslint `strictTypeChecked` plus `stylisticTypeChecked`; framework plugins (React Hooks, Vue, Svelte) where used.
- TypeScript: `strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` where the codebase allows; `unknown` at boundaries with runtime validation (Zod, Valibot or the project's validator).
- Errors: throw `Error` subclasses with `cause`; handle every promise (`no-floating-promises`); use `try`/`finally` or `using` (explicit resource management) for cleanup.
- Modules: ES modules, named exports, no circular imports; keep side effects out of module top level.
- JavaScript without TypeScript: JSDoc types checked with `// @ts-check` or `checkJs` where possible.

## Safety

- Never insert untrusted strings with `innerHTML`, `dangerouslySetInnerHTML`, `eval` or `new Function`; use text APIs or a sanitiser.
- Use `===`; beware `typeof null === 'object'`, `NaN`, and falsy `0` and `''` with `||` (use `??`).
- Prototype pollution: never merge untrusted objects into plain objects with recursive assign; use `Map` or `Object.create(null)` for dictionaries keyed by input.
- Use `structuredClone` rather than `JSON.parse(JSON.stringify(x))` when a deep copy is needed, for correctness (it keeps `Date`, `Map`, `Set` and cycles), not speed.
- Numbers above `Number.MAX_SAFE_INTEGER` lose precision; use `BigInt` or strings for 64-bit IDs.
- Node.js: validate paths against traversal, never pass untrusted input to `child_process.exec` (use `execFile` with arguments), pin and audit dependencies.
- Async: cancel in-flight work with `AbortController` and guard against stale responses ([errors and asynchronous work](${CLAUDE_PLUGIN_ROOT}/skills/coding/conventions.md#errors-and-asynchronous-work)).

## Performance

- Prefer `Map` and `Set` over arrays for repeated lookups (O(1) vs O(n) `includes` or `find`).
- Prefer `Promise.all` (or a bounded pool) for independent async calls over sequential `await` in a loop, because the waits overlap.
- Prefer one pass (`for...of` or `reduce`) over chained `filter().map().slice()` on large arrays in hot paths, because each step allocates an intermediate array.
- Prefer stable object shapes (initialise all properties in the constructor or literal, same order) over adding or deleting properties later, because engines optimise monomorphic shapes.
- Prefer typed arrays (`Float64Array`, `Uint8Array`) for large numeric data, because they are contiguous and unboxed.
- Prefer streaming (Node streams, `ReadableStream`, `for await`) over buffering whole files or responses.
- Prefer `array.join` or template literals over repeated `+=` on very large strings only where measured; modern engines handle moderate concatenation well.
- Prefer worker threads or Web Workers for CPU-heavy work, because the event loop is single-threaded.
- Prefer dynamic `import()` and code splitting over shipping all code up front; prefer tree-shakeable ES module imports over whole-library imports.
- Prefer structural sharing (copying only the changed path) over deep copies of large state, because deep copies cost time proportional to the whole object.

## Workloads

- Web frontends: memoise derived data and callbacks only where profiling shows re-render cost (React `useMemo`, `memo`); stable `key`s; virtualise long lists; lazy-load routes and images; keep bundle size budgets.
- Node.js servers: reuse HTTP agents and database pools; never use synchronous `fs` calls in request paths; stream large bodies; move CPU work to `worker_threads`.
- Data transformation: stream JSON Lines or CSV with streaming parsers; batch database writes.
- CLIs: minimise top-level imports for fast startup; bundle with esbuild for distribution.

## Tooling

- `prettier --check .` (or `biome check`)
- `eslint .` with type-aware rules
- `tsc --noEmit` for type checking
- Test runner: Vitest, Jest or `node --test`
- `npm audit` (or the package manager's audit) for dependencies
- Profiling: Chrome DevTools Performance panel, `node --cpu-prof`, Lighthouse for web vitals
