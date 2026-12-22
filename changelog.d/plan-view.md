---
section: Added
---
- PLAN-VIEW. `plan.mjs view --out <file.html>` writes a plan as one self-contained interactive page: an overview per repository, combinable filters kept in the address, lists sorted by how many open items each item holds up, what a repository waits for in other repositories, item details and a drawing of a readable part of the graph. The page contains the plan's whole text, and `view` refuses to write it where Git would pick it up. `repo alias` joins the spellings of one repository, and `list` and `ready` take `--repo` and `--holds`.
