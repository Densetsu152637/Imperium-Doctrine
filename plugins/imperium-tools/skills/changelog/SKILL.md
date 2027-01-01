---
name: changelog
description: Assemble a project's changelog fragments for a release.
disable-model-invocation: true
---

# Changelog assembler

Use this when a release task calls for combining the project's `changelog.d` fragments. Run with Node 24 or later. Resolve `<plugin-root>` to `CLAUDE_PLUGIN_ROOT` when the host sets it; otherwise it is two folders above this installed skill's folder. From the project directory:

```sh
node "<plugin-root>/tools/changelog-assemble.mjs" --version <x.y.z> --dry-run
```

The dry run previews the assembled version section and validates every fragment without writing or deleting anything. Review the proposed section and fix all reported malformed fragments first; exit 1 means nothing was written. Only when assembly is part of the requested work, rerun the same command without `--dry-run`: it writes `CHANGELOG-<x.y>.md` and removes the consumed fragments. Exit 2 indicates a usage or I/O error. No fragments is a no-op.

Read `<plugin-root>/tools/changelog-assemble/README.md` for the one-bullet front matter format and allowed sections.
