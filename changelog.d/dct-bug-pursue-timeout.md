---
section: Fixed
---

- Fix goal checks that could time out while their processes kept running. Windows checks use a private Job Object. Pursue reports unconfirmed cleanup and skips later checks in that run.
