# Code Audit

`node scripts/code-audit.mjs [root] [options]` performs a read-only, source-only review. It never executes target code, installs packages, fetches repositories, or follows symbolic links. Findings are advisory and include a repository-relative path, a checked positive line, a reason, and an optional targeted correction. Reports contain no source excerpts by default and do not calculate a quality score.

## CLI

```text
node scripts/code-audit.mjs [root] [--before root] [--json]
node scripts/code-audit.mjs --capabilities
node scripts/code-audit.mjs --version
node scripts/code-audit.mjs --help
```

Examples from the repository root:

```powershell
node scripts/code-audit.mjs .
node scripts/code-audit.mjs . --json
node scripts/code-audit.mjs . --before ..\previous-checkout --json
node scripts/code-audit.mjs --capabilities
```

The default root is the current directory. `--before` analyzes another root and reports verified local import edges added or removed and cycle counts before and after. `--json` writes a stable, versioned JSON report (`schemaVersion: 1`, `toolVersion: 1.0.0`). `--capabilities` reports the shipped pack matrix and one explicit disposition for every guide in `skills/coding/languages/`. `--version` prints the CLI version. Invalid options, unreadable roots, and scan-limit errors exit with status 2; successful audits exit 0. Findings alone do not fail a run.

File and byte limits are configurable with `--max-files`, `--max-file-bytes`, and `--max-total-bytes`. Defaults are 10,000 files, 1 MiB per file, and 32 MiB total. When a limit is reached, the report includes a scan error saying that remaining source was not scanned and exits 2. Output is deterministic for the same paths and file contents.

## Guide coverage and evidence

The registry names the guide slug on every executable rule and requires an executable signal and complete five-capability map for every checked-in language guide. Each guide is labeled `partial`: one or more advisory signals are implemented, but the guide has not been fully audited. Every guide lists each contributing factory's exact `class`, `interface`, `inheritance`, `standards`, and `dependencies` status and reason. It does not combine different factories into a potentially misleading single capability claim. The registry test compares this inventory with the checked-in language-guide files and verifies every mapping points to a registered rule.

Each rule has a bounded positive fixture, a genuine close negative fixture and malformed or unknown-evidence coverage in the per-pack tests under `tests/code-audit/`. Those tests import `tests/sandbox-home.mjs`; they create synthetic roots in the system temporary directory, remove them in `finally`, and never pass a developer checkout as a writable fixture. The rule tests cover the guide recommendations that have a credible static signal. If a guide has no executable rule or any factory omits its per-guide capability records, registry initialization fails instead of presenting an incomplete inventory.

The source collector handles JavaScript and TypeScript plus the registered source, build, configuration, markup, and shader extensions listed in `coverage.supportedExtensions`. Ambiguous source suffixes are counted in `coverage.unsupportedFileCounts`; unrecognized files are not claimed as scanned. A registered guide rule does not prove that files of that guide's language were present in a particular run. Per-rule applicability, abstentions, and scan coverage describe the files actually examined.

The shared tokenizer and import graph provide JavaScript-family structural facts. Other guide packs use their own bounded lexical checks and declare their limits. The tokenizer ignores comments, quoted strings, and regular-expression literals for supported structural facts. It records malformed strings, comments, regular expressions, delimiters, and unsupported template interpolation as uncertainty. This is not a complete JavaScript or TypeScript parser; rules must abstain when those facts affect a conclusion.

The dependency graph includes verified relative static imports, string-literal dynamic imports, and literal `require()` calls that resolve inside the scanned root. Static imports are parsed within a 256-token bound; larger or unsupported forms are recorded as unresolved. Bare package imports, unsupported import forms, nonliteral dynamic imports and requires, and local imports with missing targets appear in `coverage.unresolved` without their raw specifier text; they are not silently treated as absent dependencies. Import cycles are computed only from verified edges. The graph is a syntactic approximation and does not model aliases, package exports, conditional resolution, generated code, or runtime loading.

If a scan is incomplete, contains unsupported language files, or a changed source file has unresolved edges, its candidate edge delta is marked uncertain and omitted from definite additions/removals. Cycle changes are marked uncertain when either scan has unresolved or missing coverage. A supported capability means only that the named fact can be collected; it does not imply semantic completeness.

## Rule pack API

Each rule module exports a default factory and a named `guideCapabilities` map keyed by the language guide slug. The registry passes that module metadata to `defineRulePack`, which validates all five per-guide capability records against every rule's `guide` field. A factory-returned map is used only when the module does not export one (as with the core standards factory). A missing rule or map fails registry construction. A minimal factory module looks like this:

```js
export const guideCapabilities = {
  'typescript-javascript': {
    class: { status: 'partial', reason: 'Typed evidence identifies candidates only.' },
    interface: { status: 'unsupported', reason: 'Consumer substitutability is not proven.' },
    inheritance: { status: 'unsupported', reason: 'Subtype behavior is not modeled.' },
    standards: { status: 'partial', reason: 'Only the named static convention is checked.' },
    dependencies: { status: 'partial', reason: 'Only verified local edges are available.' },
  },
};

export default function createRulePack({ helpers }) {
  return {
    id: 'guide-group',
    version: '1.0.0',
    title: 'Guide group',
    capabilities: guideCapabilities['typescript-javascript'],
    rules: [{
      id: 'specific-check',
      title: 'Specific check',
      severity: 'advisory',
      guide: 'typescript-javascript',
      reference: 'Conventions — example recommendation',
      languages: ['javascript-family'],
      analyze({ files, graph, helpers, options }) {
        const perFileApplicability = files.map((file) => ({ path: file.path, applicable: false, reason: 'Required evidence is unavailable.' }));
        return { applicable: false, reason: 'Abstained because required evidence is unavailable.', perFileApplicability, findings: [], abstentions: [] };
      },
    }],
  };
}
```

Each capability must be explicitly `supported`, `partial`, `unsupported`, or `not-applicable`, with a plain-language reason. Each rule must name one known guide, declare non-empty language IDs, and return `{ applicable, reason, perFileApplicability, findings, abstentions? }`. Per-file applicability contains exactly one `{ path, applicable, reason }` item for each scanned file. A finding uses `{ ruleId, path, line, reason, evidence, correction? }`; its path must identify a scanned file and its positive line number must fall within that file. It must explain the structural evidence without copying source text. Unknown or malformed evidence belongs in `abstentions` with a scanned path, line when known, and reason.

The registry exports `defineRulePack(factory, producerGuideCapabilities)` to validate a trusted module's descriptor and named metadata, `runRules` to apply the literal list of shipped packs, and `guideCoverage()` to return the complete guide inventory and rule mapping. Shared helpers currently expose `sourceFacts(file)`, `staticImportEdges(graph, filePath)`, and `unsupportedSyntax(file)`. Rules should be deterministic, read-only, bounded by scan limits, and must not access the network, execute source, follow paths, or emit unsupported recommendations. Adding a guide rule requires positive, close-negative, malformed or unknown-evidence, applicability, and stable-output fixtures before its literal import is added to the registry.
