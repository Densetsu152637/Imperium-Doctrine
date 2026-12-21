---
section: Added
---
DCT-PLAN/tool, a bundled plan CLI. `scripts/plan.mjs` (library in `scripts/plan/`, zero dependencies, any host) keeps a plan as data: `plan.json` plus one `nodes/<id-slug>.json` per node, with `init`, `add`, `set`, `dep`, `merge`, `split`, `move-to-issue`, `gate`, `show`, `list`, `ready`, `oversplit`, `check`, `render` (generated Markdown, Mermaid and DOT views) and `import-md` for the plan template's node table. Edits take a lock, write atomically and apply all or nothing; `merge` keeps every acceptance item with its origin and refuses non-pending, security-mixed or cyclic merges. The [plan tool guide](guides/plan-tool.md) is the reference, and [implementation planning](skills/implementation-planning/SKILL.md#plans-as-data) says when to keep a plan as data.
