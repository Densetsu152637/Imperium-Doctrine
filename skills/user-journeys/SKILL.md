---
name: user-journeys
description: "Use when implementing, changing or reviewing a UI, or walking usability, accessibility or localization journeys."
---

# User journeys

Role: shared. Lane: core. Load when: implementing, changing or reviewing any user interface in any project (web, desktop, mobile, terminal UI), or walking usability, accessibility or localization journeys.

A user journey is a written, step-by-step path a persona takes through the interface to reach a goal. Journeys are the project's memory of how the UI is meant to feel to use: they let a model or navigator agent walk the real UI step by step and judge whether the UX needs improving. They complement [UI design](../coding/ui-design.md) (how it should look and behave) and [browser verification](../browser-verification/SKILL.md) (running journeys against a build). For focused reviews, use [experience verification](#experience-verification). Walk and review procedure: [walk-through](walkthrough.md). Template: [user journey](../../templates/user-journey.md).

## When a journey is required

- Any UI implementation or tweak: a new view, flow, control, label, state, layout, theme or navigation change. The implementer writes or updates the affected journeys in the same change, so the diff shows UI code and journeys together.
- A pure restyle or copy tweak still updates the journeys it touches: a "What changed" note, and the expected results that moved.
- No UI impact (logic behind an unchanged interface) needs none; say so in the report.
- A UI change without updated journeys is a review finding for the critic and for review gates.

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

Use this section for standalone usability, accessibility or localization walkthroughs as well as UI changes. Read the project brief and [walk-through](walkthrough.md#walk). Record the build, fixture, supported platform and expected recovery before walking. Use the existing [browser verification workflow](../browser-verification/SKILL.md) for browser setup, evidence and cleanup. For a static catalog or Unicode fixture review, use the localization checks below and leave rendered results unverified.

### Review a build and its visual brief

1. Before implementation, record the approved content sources, priority of repeat actions, narrow and wide layout constraints, and intended hierarchy and type roles. For an editable prototype use an authorized surface, give the user access to edit and preview the key states at those widths, and record the approved export revision beside the implementation and journey. If preview access or revision approval is missing, record the pending handoff. Refresh approval after material edits.
2. Walk the live build against observable criteria from the brief. Record a verdict and evidence for each. For example, a frequent booking action should stay prominent in the narrow confirmation view. If it slips below a sticky footer, mark task completion or recovery according to the user's actual ability to continue, even if the wide view matches the design. Prioritize findings by the journeys and users affected under the [walk-through rubric](walkthrough.md#record-and-report).
3. For a [rendered finish review](../coding/ui-design.md#review-with-real-screenshots), compare hierarchy, type, optical alignment and image edges together. In a card, compare the visible glyph edge with adjacent labels and look for a bright halo around the image in dark mode. If equal numeric padding leaves the icon visually shifted or the edge remains bright, adjust the optical inset or crop against the actual background. Recheck at both widths and text scales.
4. For the existing [changed-UI review](../coding/ui-design.md#review-with-real-screenshots), use an approved lint diagnostic where available. If it flags a removed outline, tab into the control. A visible replacement that meets the project criteria clears the flag. A missing indicator needs a fix and another walk before closing the finding.

### Walk responsive and release variants

1. Select representative supported browser engines and viewport widths from the project matrix. Start from the same fixture and walk the primary action, error and retry with keyboard and touch where supported. On a narrow dialog, enlarge text and open the virtual keyboard. Verify the retry control stays reachable by tab and tap. If a desktop click passes but touch leaves retry behind the keyboard, fail that variant and repeat after the layout repair on the same device class.
2. For opt-in release QA, pin the build, fixture data, browser version, viewport, fonts, theme, locale and motion settings. Wait for stable content and capture the same named states at baseline and candidate revisions. Report mismatched settings as incomparable and recapture. Use the project-approved performance metric, budget and measurement conditions with the same journey step and agreed sampling. Report the observation and threshold. A warm run under budget does not clear a failing cold-start budget. Rerun under the specified conditions and identify the slow step or resource before rechecking.

### Trace a late state change

In an authorized test fixture, choose search result A, change the query to B while A is pending, then let B finish first and A finish last. Record the actual input, handler, store update and request completion order with a shared request identifier or timestamps when those are available. Confirm the selection, result list, loading state and error feedback still belong to B after both finish. If B initially appears and later reverts to A, report the first stale write and its visible consequence. Route the fix to the assigned editor, then replay the same order against the repaired build and the ordinary in-order case. Keep the cause unverified if you can see the reversion but lack the trace.

### Verify focus and announcements

1. Apply the existing [keyboard and screen-reader rules](../coding/ui-design.md#keyboard-and-screen-readers) to a web modal with invalid input. Walk the documented composite keys. For example, Tab enters a roving-tabindex listbox once and arrows move the active option. Submit an invalid value and verify the error is associated with the field and announced once. Fix the value, then close the modal and exercise focus return. If the opener was removed, check that focus lands on the logical successor.
2. Repeat the equivalent task on supported iOS and Android builds with VoiceOver and TalkBack. Check that native name, role, value and state match what each reader says, and that swipe navigation stays in the active modal. Activate, correct and close through the reader. A red outline alone or a label present in the tree without speech during the walkthrough leaves the announcement unverified or failed according to the observed behavior. Repair the field or modal semantics and replay with the same reader and input sequence.

### Verify localization and text handling

1. Use supported locales, a source catalog, approved and pending glossary terms, and representative fixtures. Map changed keys to call sites and compare locale coverage, named placeholders and plural branches. Render representative counts, dates and numbers through the project's locale formatter, including a fallback. If a translated key changes `{name}` to `{nombre}` without a matching call-site change, fail even when key counts match. Restore the placeholder, seek approval for pending terms and rerun catalog checks and affected views.
2. In a Bengali edit-and-search fixture include ক্ষ and কি. Move the caret, insert and undo, and reload to check that the conjunct and vowel sign survive editing. Check that the canonical-equivalent pair ড় and ড় normalizes and matches under the documented search policy. Tokenize Bengali text beside punctuation and Latin text using locale-aware boundaries, compare nearby records under the supported Bengali collation, and convert ১২ to 12 only where the numeric field's contract calls for it. If distinct cluster characters are dropped, or byte sorting disagrees with the expected fixture order, repair segmentation or collation and repeat the edit, query and sort.
3. In a Yoruba fixture compare ọ́ with `o` followed by U+0323 and U+0301, then compare both with plain `o`. Verify canonical equivalents match where specified and that display, saved text and editing preserve both marks. Check a full localized view for language metadata, expected fallback, wrapping at narrow widths and speech on the declared reader and voice where supported. A successful accent-insensitive search can coexist with corrupted displayed text. Compare stored code points and rendered text, repair the lossy step and repeat with both fixtures. Report missing voice or font support with the affected verdict.

## Integration

Critic review, review gates and root's UI acceptance check that the diff updates journeys; missing or stale journeys are a finding, and a walk-through verdict ([walk-through](walkthrough.md#record-and-report)) is evidence for acceptance of UI work.
