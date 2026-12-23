---
section: Changed
---
- CI. Tests no longer run on pushes to `main`; they run on pull requests, above all the release-train pull request, and after a merge only release jobs run. Merge-train branches (`train/**`) still run on push.
