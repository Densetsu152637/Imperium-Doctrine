---
section: Added
---
- DCT-ORIGWF/9b, `inbox --findings --details`. A new `--details` flag on `scripts/inbox.mjs --findings` prints the text of the result block's optional `details` file under the findings. The file is opened only when the flag is passed, so a rollup or a plain findings lookup never reads it. A block with no `details` field prints that it names none, and a named file that cannot be read exits 1. `--details` without `--findings` is a usage error. [Report inbox hook](hooks/report-inbox.md) and [scripts README](scripts/README.md) describe the flag. Tests: `tests/hooks/inbox-findings.test.mjs`.
