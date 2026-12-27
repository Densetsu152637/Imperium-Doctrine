---
section: Fixed
---
- A whole `Read` of a large file is no longer refused (above 64 KiB a hint is given), and the result gate asks agents for one format only: the leaf start text and every refusal show the block and line to copy, a wrong pointer line is answered with the corrected one, and agents that answered through a forced output schema are not asked for a result block.
