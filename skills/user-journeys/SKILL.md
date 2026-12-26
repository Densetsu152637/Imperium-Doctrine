---
name: user-journeys
description: "Use when implementing or tweaking any user interface (web, desktop, mobile, TUI): update the affected journeys, then walk them."
---

# User journeys

Role: shared. Lane: core. Load when: implementing, changing or reviewing any user interface in any project (web, desktop, mobile, terminal UI), or walking usability, accessibility or localization journeys.

A user journey is a written, step-by-step path a persona takes through the interface to reach a goal. Journeys are the project's memory of how the UI is meant to feel to use: they let a model or navigator agent walk the real UI step by step and judge whether the UX needs improving. They complement [UI design](../coding/ui-design.md) (how it should look and behave) and [browser verification](../browser-verification/SKILL.md) (running journeys against a build). For focused reviews, use [experience verification](#experience-verification). Walk and review procedure: [walk-through](walkthrough.md). Template: [user journey](../../templates/user-journey.md).

## When a journey is required

- Any UI implementation or tweak: a new view, flow, control, label, state, layout, theme or navigation change. The implementer writes or updates the affected journeys in the same change, so the diff shows UI code and journeys together.
- A pure restyle or copy tweak still updates the journeys it touches: a "What changed" note, and the expected results that moved.
- No UI impact (logic behind an unchanged interface) needs none; say so in the report.
- A UI change without updated journeys is a review finding for the critic and for review gates.

## Create an original playable game

For a request to make an original playable graphical game, including when no build exists yet, follow [Create and playtest an original game](walkthrough.md#create-and-playtest-an-original-game) before the first playable build. The assigned implementer authors the game and its journeys, then hands the staged export to the navigator for a separate playtest.

A request to verify an existing build starts with the ordinary [journey walk](walkthrough.md#walk).

An isolated scene or engine code review follows [coding standards](../coding/SKILL.md) when no player-facing change or playtest is requested.

## Where journeys live

- In the project, in `docs/journeys/<area>/<journey>.md`, one journey per file, with an index at `docs/journeys/README.md`: one row per journey (id, persona, goal, area, status, last walked revision). A project that already has a journeys or user-flows location keeps it.
- Ids are stable (`<area>-<nn>-<slug>`); a renamed or split journey keeps its old id in a "Replaces" line. Never delete a journey whose flow still exists.
- Keep each file under the size limits (one journey, about 100 lines); split a long flow into linked journeys, not longer files.

## Writing a journey

Follow the [template](../../templates/user-journey.md). The rules that keep a journey walkable:

- One persona, one goal, one entry state with named preconditions (account, data, permissions, device), so the walker can reproduce the start.
- Numbered steps, each with the user's intent, the action (click, key, gesture, command) and the expected visible result in words a walker can check against the screen or accessibility tree. No step says "works" or "as expected".
- Success criteria are observable end states, including state after reload or reopening.
- Edge and error branches by step: empty, loading, failure, permission denied, offline, invalid input, cancel and retry.
- Accessibility per step: keyboard only, screen-reader announcement, contrast, focus position.
- Viewport and theme variants named (narrowest and widest width, light and dark, text scale; for TUI the terminal sizes and colour support; for mobile orientation and device class).
- UI tweaks add a dated "What changed" entry: what moved, which steps changed and why; do not rewrite history in the steps.

## Implementer duties

1. Before coding, find the journeys the change touches through the index; if none exist for the flow, write them from the current behaviour first.
2. Change the journeys in the same commit as the UI code. Steps, expected results and branches match the final UI, not the plan.
3. Where a tool can run them (browser, emulator, terminal harness), walk the changed journeys once and record the revision in the index. Otherwise report the walk as not done.
4. Report journey paths changed, or the no-UI-impact reason.

## Experience verification

Use these cases for a focused usability, accessibility or localization walkthrough. Follow the existing browser [scope and inputs](../browser-verification/SKILL.md#scope-and-inputs), [UX review](../browser-verification/SKILL.md#ux-review), [journey walk](walkthrough.md#walk) and [rendered UI review](../coding/ui-design.md#review-with-real-screenshots) where applicable. Complete their required states, modes, viewport and text-scale variants, and scans. A pass at two widths with a missing supported forced-colours state or required accessibility scan is incomplete. For a static catalog or Unicode fixture, use the localization checks below and leave rendered results unverified.

### Review a build and its visual brief

1. Use an authorized prototype surface where the user already has edit and preview access. When the user approves an export, record its revision alongside the implementation and journey inputs. A review-only share, missing access or missing approval leaves the handoff pending. Sharing and visibility changes require separate authorization. Renew approval after material edits.
2. Before the finish review, record the approved source and revision of the copy or assets the brief relies on. If the confirmation image has no source or its revision is unapproved, leave that criterion pending for the user's decision. Record which recurring action the brief prioritizes and turn it into an observable journey criterion. For repeat booking, check that the action remains visible and operable with the sticky footer present at the narrowest supported width. If the footer hides it, use the observed ability to continue or recover to score the criterion under the existing [UX review rubric](../browser-verification/SKILL.md#ux-review).
3. During the [rendered finish review](../coding/ui-design.md#review-with-real-screenshots), compare the visible edge of an icon with its adjacent label and look for a bright image halo in dark mode. Correct an optical offset through an existing component or spacing token, or correct a halo by adjusting the crop against the actual background. Recheck the affected states and variants.
4. If the project already authorizes a diagnostic for changed UI code, use its findings to select what to inspect in the rendered walk. For example, if it flags a removed outline, tab into the control and check the actual focus indicator. A compliant replacement clears the finding. A missing indicator needs a fix and another walk. The diagnostic is advisory. Record the journey verdict from observed behavior and use the existing review directly when no diagnostic is available.

### Walk responsive and release variants

1. Add a touch case where coarse-pointer behavior matters on the supported browser and device matrix. In a narrow dialog at the supported enlarged text setting, open the virtual keyboard and try the recovery action. If desktop keyboard input reaches Retry but tapping cannot, fail that touch variant and replay the same case after repair.
2. For opt-in release QA, pin the build, fixture data, browser version, viewport, fonts, theme, locale and motion settings. Wait for stable content and capture the same named states at baseline and candidate revisions. Report mismatched settings as incomparable and recapture. Use the project's performance metric, scenario, budget and sampling conditions. A cold-start budget remains failed when only the warm run passes. Match the specified conditions and identify the slow step or resource before rechecking.

### Trace a late state change

In an authorized test fixture, choose search result A, change the query to B while A is pending, then let B finish first and A finish last. Record the actual input, handler, store update and request completion order with a shared request identifier or timestamps when those are available. Confirm the selection, result list, loading state and error feedback still belong to B after both finish. If B initially appears and later reverts to A, report the first stale write and its visible consequence. Route the fix to the assigned editor, then replay the same order against the repaired build and the ordinary in-order case. Keep the cause unverified if you can see the reversion but lack the trace.

### Verify focus and announcements

1. Apply the [existing keyboard and screen-reader checks](../coding/ui-design.md#keyboard-and-screen-readers). In a modal with a roving-tabindex listbox, exercise the documented keys by tabbing into the list once and moving the active option with the arrow keys. Submit an invalid value and check that the field association makes its error available when revisiting the field. Check for a duplicate announcement on submit. Where the journey removes the opener, the logical successor should receive focus when the modal closes.
2. Walk the equivalent task on supported iOS and Android builds with VoiceOver and TalkBack. Use swipe and activate gestures to submit, correct and close. Compare native name, role, value and state with the reader's speech. A tree label without speech during the walk leaves that announcement unverified or failed according to the observed behavior. Repair the field or modal semantics and replay with the same reader and input sequence.

### Verify localization and text handling

1. Start with the source catalog, changed call sites and approved glossary. Compare translated terms in context against the approved forms. For an es action to save an address, accept `Guardar dirección` when `guardar` is approved for the action. Reject `Grabar dirección` while `grabar` is pending. Restore the approved wording or obtain approval before retrying. Compare locale key coverage, named placeholders and applicable plural forms. A translated `{nombre}` fails a call site that supplies `{name}` even if key counts agree. Restore the placeholder and recheck affected views, including fallback, under the existing [localization formatting rules](../coding/conventions.md#user-facing-text).
2. In a Bengali edit-and-search fixture include ক্ষ and কি. Move the caret, insert and undo, and reload to check that the conjunct and vowel sign survive editing. Check that the canonical-equivalent pair ড় and ড় normalizes and matches under the documented search policy. With locale `bn` and word segmentation, expect the word tokens ক্ষ, কি, book from `ক্ষ, কি! book।`. With `bn` sort collation, variant sensitivity and numeric sorting disabled, expect ড, ড়, ঢ from the input ঢ, ড়, ড. Default code-unit sorting gives ড, ঢ, ড় and fails this fixture. Convert ১২ to 12 only where the numeric field contract calls for it. Correct the affected segmentation or collation and repeat the edit, query and sort.
3. In a Yoruba fixture compare ọ́ with `o` followed by U+0323 and U+0301, then compare both with plain `o`. Verify canonical equivalents match where specified and that display, saved text and editing preserve both marks. Check a localized view for language metadata, expected fallback, narrow wrapping and speech on the declared reader and voice where supported. A successful accent-insensitive search can coexist with corrupted displayed text. Compare stored code points and rendered text, repair the lossy step and repeat with both fixtures. Report missing voice or font support with the affected verdict.

## Integration

Critic review, review gates and root's UI acceptance check that the diff updates journeys; missing or stale journeys are a finding, and a walk-through verdict ([walk-through](walkthrough.md#record-and-report)) is evidence for acceptance of UI work.
