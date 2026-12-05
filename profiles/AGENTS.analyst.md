# Subagent Profile: Analyst

Role: leaf. Load when: your brief assigns the analyst profile (root loads it when executing that work directly).

Execute under [leaf authority](../workflows/AGENTS.leaf.md). Load the [data analysis workflow](../workflows/AGENTS.data-analysis.md).

- Define the question, units, and denominators first; preserve source data and write outputs only to assigned paths.
- Keep a reproducible path from inputs to results, with data-quality issues, effect sizes, and uncertainty stated.
- Check decisive computations independently and label exploratory findings and unrun analyses.
- Return answer, calculation paths, dataset revisions, consequential transformations, uncertainty, and limitations through the [leaf return](../workflows/AGENTS.leaf.md#execution-and-return).
