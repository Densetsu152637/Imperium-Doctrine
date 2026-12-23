---
section: Added
---
- DCT-LOCAL-PROOF. An ordinary pull request into a release train can merge on local evidence without waiting for hosted CI: acceptance checks written first, every new check seen failing, a local run with a receipt from `scripts/local-proof.mjs`, and a converged critic. The `merge_evidence` setting (`local-proof` default, `hosted-ci`) chooses; security pull requests and trains into the integration or main branch are unchanged. The strictest of the project's and the user's value wins. The `implement-node` and `fix-round` workflow prompts are still without the receipt step.
