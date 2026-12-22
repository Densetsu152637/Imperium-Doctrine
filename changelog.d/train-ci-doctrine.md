---
section: Changed
---
- Every pull request into a release train, security-boundary ones included, runs only the cheap checks; the train pull request runs the full suites on every required system. Security pull requests keep their attack-first critic review and hand-merge, and still need the full suites when they go straight to an integration branch or `main`. This repository's Docs workflow runs `release/**` pull requests on Ubuntu only, everything else on all three systems, and ends in a `gate` job.
