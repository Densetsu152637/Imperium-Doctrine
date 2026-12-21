# Changelog 0.17.0

Earlier releases appear in [CHANGELOG-0.16.md](CHANGELOG-0.16.md).

### 0.17.0

Release date: 2026-12-22

#### Added

- DCT-ENVELOPE. Imperium MCP sessions can use an operator-approved, single-use permission reference when the connected host supports it. The local CLI displays the full scope and project path for confirmation before creating a reference. Ordinary permission checks still apply.
- DCT-LANES/S4. Simulated Imperium routing coverage now exercises post-I5 Ratio harness selection and hosted fallback when local prerequisites are unavailable.

#### Fixed

- DCT-OVERRIDES/O5. The Claude writer cap releases a foreground Agent reservation when its exact structured completion result confirms the writer identity. After a stopped native writer is recorded, native sends must name its exact ID. If a fallback-completed writer resumes, its slot remains counted until an owner verifies it has stopped and releases the current reservation. Pause parent-session dispatches and sends through verification and release. Keep the reservation occupied when that pause cannot be maintained.
