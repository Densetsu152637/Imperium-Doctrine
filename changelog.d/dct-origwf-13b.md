---
section: Added
---
- DCT-ORIGWF/13b, `digest-links` workflow. It takes shared links and digests each one from its fetched transcript: a link without a transcript is reported as unverified-from-title and is never judged from its title. Each digest is fitted against the roadmap and any prior decisions, a link that matches a rejected record returns `priorRejection`, and research runs as a child only for a transcript that shows a real technique and fits. Tier 1 digests the first link and lists the rest as unverified. The script writes nothing and returns `pushed: false`; root records the verdicts. The research skill names the workflow, [workflow scripts](guides/workflow-scripts.md) lists its arguments and return, and the swarm library and manifest register it.
