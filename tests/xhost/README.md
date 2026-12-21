# Cross-host checks

Run `node --test tests/xhost` from the repository root for offline checks. The suite includes generated hook commands and the portable guard CLI. The xhost workflow also runs the Claude hook suite, package lint, offline workflow replay and lock verification on Ubuntu, Windows and macOS.

Native validation is separate. To test a trusted integrated checkout with the local Codex CLI, set `DOCTRINE_VALIDATE_CODEX=1` for `node --test tests/xhost/codex/validator.test.mjs`. This opt-in check uses a temporary profile and marketplace, verifies the installed plugin against the source lock and removes the profile. It grants no hook trust. It requires the marketplace preparation script and remains unverified until run against the integrated checkout.

Missing CLI support and offline-only checks must be distinguished from a successful installation. The Antigravity row always reports unverified and never starts the application.
