# Code Audit

`node scripts/code-audit.mjs [root] [options]` performs a read-only, source-only review. It never executes target code, installs packages, fetches repositories, or follows symbolic links. Findings are advisory and include a path, line, evidence reason, and an optional targeted correction. Reports contain no source excerpts by default and do not calculate a quality score.

## CLI

```text
node scripts/code-audit.mjs [root] [--before root] [--json]
node scripts/code-audit.mjs --capabilities
node scripts/code-audit.mjs --version
```

The default root is the current directory. `--before` analyzes another root and reports verified local import edges added or removed and cycle counts before and after. `--json` writes a stable, versioned JSON report (`schemaVersion: 1`, `toolVersion: 1.0.0`). `--capabilities` reports the shipped pack matrix without scanning source. Invalid options, unreadable roots, and scan-limit errors exit with status 2; successful audits exit 0. Findings alone do not fail a run.

File and byte limits are explicit and configurable with `--max-files`, `--max-file-bytes`, and `--max-total-bytes`. Defaults are 10,000 files, 1 MiB per file, and 32 MiB total. When a limit is reached, the report includes a scan error saying that remaining source was not scanned and exits 2. Output is deterministic for the same paths and file contents.

## Scope and evidence

The scanner currently reads JavaScript-family files with `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, and `.cts` extensions. It counts files with common unsupported language extensions in `coverage.unsupportedFileCounts`; it does not claim support for those languages. The tokenizer ignores comments, quoted strings, and regular expression literals for structural facts. It records malformed strings, comments, regular expressions, delimiters, and unsupported template interpolation as uncertainty. This is not a complete JavaScript or TypeScript parser; rules must abstain when those facts affect a conclusion.

The dependency graph includes verified relative static imports, string-literal dynamic imports, and literal `require()` calls that resolve inside the scanned root. Static imports are parsed within a 256-token bound; larger or unsupported forms are recorded as unresolved. Bare package imports, unsupported import forms, nonliteral dynamic imports and requires, and local imports with missing targets appear in `coverage.unresolved` without their raw specifier text; they are not silently treated as absent dependencies. Import cycles are computed only from verified edges. The graph is a syntactic approximation and does not model aliases, package exports, conditional resolution, generated code, or runtime loading.

The report has no aggregate quality score. `coverage`, per-rule applicability, abstentions, unresolved edges, and scan errors describe what the tool could and could not inspect. Before/after reports preserve both sides' coverage evidence. If a scan is incomplete, contains unsupported language files, or a changed source file has unresolved edges, its candidate edge delta is marked uncertain and omitted from definite additions/removals. Cycle changes are marked uncertain when either scan has unresolved or missing coverage. A supported capability means only that the named fact can be collected; it does not imply semantic completeness.

## Rule pack API

Guide-specific rule modules use a default factory:

```js
export default function createRulePack({ helpers }) {
  return {
    id: 'guide-group',
    version: '1.0.0',
    title: 'Guide group',
    capabilities: {
      class: { status: 'not-applicable', reason: 'This guide does not prescribe class structure.' },
      interface: { status: 'partial', reason: 'Static consumer seams are available.' },
      inheritance: { status: 'unsupported', reason: 'Subtype behavior is not modeled.' },
      standards: { status: 'supported', reason: 'Applicable checks use shared token facts.' },
      dependencies: { status: 'partial', reason: 'Only verified local static edges are available.' },
    },
    rules: [{
      id: 'specific-check',
      title: 'Specific check',
      severity: 'advisory',
      languages: ['javascript-family'],
      analyze({ files, graph, helpers, options }) {
        const perFileApplicability = files.map((file) => ({ path: file.path, applicable: false, reason: 'Required evidence is unavailable.' }));
        return { applicable: false, reason: 'Abstained because required evidence is unavailable.', perFileApplicability, findings: [], abstentions: [] };
      },
    }],
  };
}
```

Each capability must be explicitly `supported`, `partial`, `unsupported`, or `not-applicable`, with a plain-language reason. Distinguish semantic concepts: syntactically seeing `class`, `interface`, or `extends` is not evidence of cohesion, a real consumer seam, or substitutability. Every rule declares non-empty language IDs and returns `{ applicable, reason, perFileApplicability, findings, abstentions? }`; per-file applicability contains exactly one `{ path, applicable, reason }` item for each scanned file. A finding uses `{ ruleId, path, line, reason, evidence, correction? }`; its path must identify a scanned file and its positive line number must fall within that file. It must explain the structural evidence without copying source text. Unknown or malformed evidence belongs in `abstentions` with a scanned path, line when known, and reason. The registry exports `defineRulePack(factory)` to validate a trusted module's descriptor and `runRules` to apply the registered packs.

Shared helpers currently expose `sourceFacts(file)`, `staticImportEdges(graph, filePath)`, and `unsupportedSyntax(file)`. The rule context includes all bounded `files`, the verified `graph`, shared `helpers`, and `options`. Rules should be deterministic, read-only, bounded by the scan limits, and must not access the network, execute source, follow paths, or emit unsupported recommendations. Pack loading is a literal import list in `core/registry.mjs`: only reviewed, shipped modules are trusted. Adding a module requires an explicit registry change and tests for positive, close negative, malformed/unknown evidence, applicability, and stable output.

The shipped example is `standards/no-console-debug`. The registry intentionally loads only this reviewed core pack. Guide authors can add meaningful packs when the required evidence exists; each future guide group needs its own applicable executable check and positive, close negative, and malformed/unknown fixtures before its literal import is added to the registry.
