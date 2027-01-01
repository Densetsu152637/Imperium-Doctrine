---
name: publish-check
description: Check a reviewed branch, claimed paths, and optional PR body before publication.
disable-model-invocation: true
---

# Publish check

Use the standalone checker when you need a read-only pre-publication check without Doctrine's result-file binding. It needs Node 24 and Git and never pushes, creates a PR, or marks one ready.

Run `node "<plugin-root>/tools/publish-check.mjs" ...`. `<plugin-root>` is the installed `imperium-tools` plugin directory. Claude may supply `CLAUDE_PLUGIN_ROOT`; otherwise resolve the plugin root as the directory two levels above this skill's `SKILL.md`. Do not assume the current directory is the plugin root.

```text
node "<plugin-root>/tools/publish-check.mjs" --repo <checkout> --branch <branch> --reviewed-head <sha> --claimed-path <file> --remote origin --base main
```

The report compares the clean tree and exact reviewed head, claimed paths, optional PR body, and planned push ref. Exit 0 means the supplied checks are ready; exit 1 means a check failed; exit 2 means usage or Git error. Inspect `unchecked`, `comparisonRef`, and `comparisonCommit`: omitted checks are outside the ready verdict. For a first push, `--base` must name the intended PR target and have a fresh, verified tracking ref; if the tracking topic already exists, omit `--base` for the update check. Keep the reviewed head, claimed paths, remote, and target aligned with the later publication.

Doctrine's `scripts/publish-check-doctrine.mjs` is a separate wrapper for Doctrine publication. It adds `--result` binding and verifies the result pointer against that file; use that wrapper when the Doctrine publication workflow requires it. Do not substitute this standalone checker for the wrapper's result binding. A ready result is only a mechanical check, not authority to publish or proof that hosted checks or review passed. See [`tools/publish-check/README.md`](../../tools/publish-check/README.md) and Doctrine's [publication check instructions](../../../../skills/git-publication/SKILL.md).
