---
section: Added
---
- `implement-node` takes `chains`: several ordered runs of nodes in one call, each node written, reviewed and fixed until it converges, with its own base, worktree, models and critic or auditor. A third review round in one defect class returns `decision needed` for that chain while the others continue. Critic findings now carry a required `class` field.
