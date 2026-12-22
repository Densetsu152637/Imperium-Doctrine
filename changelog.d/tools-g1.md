---
section: Changed
---
- TOOLS/G1. The plan tool, the usage report and the changelog assembler are moving to Imperium-Tools, so their files, tests and journeys are frozen: a temporary CI job compares their Git object IDs with the import commit, and the gate requires it. Make changes in Imperium-Tools; an urgent fix changes the file and its recorded ID in one pull request.
