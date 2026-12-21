---
section: Fixed
---
- The context expiry sweep no longer skips the scopes it has already claimed when the claim is slow. Work per capture stays bounded by the count of claimed scopes, not by elapsed time (fixes #131).
