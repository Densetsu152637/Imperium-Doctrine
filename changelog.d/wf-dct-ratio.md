---
section: Docs
---
- WF-DCT/RATIO, first part. CI makes Ratio v0.9.0 from its pinned commit and runs `ratio check` and `ratio test` over every `[ratio.packages]` entry. Trace parity between the Ratio adapters and their scripts is not yet met, so the node stays open.
- The `implement-node`, `review-changes` and `triage-ci` Ratio adapters match commit ids again: their revision patterns are raw strings, so `{40}` is no longer interpolated.
