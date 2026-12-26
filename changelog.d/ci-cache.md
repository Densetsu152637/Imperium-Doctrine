---
section: Changed
---
- DCT-RULE/ci-cache. Authorized local Rust CI uses installed sccache with job-scoped settings, including when scripts launch Cargo. Validation reports cache evidence and leaves jobs unverified when the cache preflight is blocked.
