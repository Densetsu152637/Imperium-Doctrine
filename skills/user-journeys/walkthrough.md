# Walking journeys for UX review

Role: shared. Lane: core. Load when: walking written user journeys in the real UI to judge whether the UX needs improving (a navigator, browser verification, a critic or a model reviewing a UI change).

Behavioral mechanics (readiness, evidence, redaction, external effects, cleanup) stay with [browser verification](../browser-verification/SKILL.md); visual inspection of screenshots with [media analysis](../media-analysis/SKILL.md). This file adds the journey-driven review.

## Walk

For a standalone usability, accessibility or localization walkthrough, also load [experience verification](SKILL.md#experience-verification) and apply the relevant cases.

Run `workflow walk-journeys` (script: [walk-journeys](../../workflows/walk-journeys.js)) for this walk; if no runner or not permitted, follow the steps below by hand. The script keeps the steps and heuristics here as its policy.

1. Pick the journeys: those the change touched, plus journeys that share its screens or components; for a full UX review, the whole index.
2. Start each journey from its entry state and preconditions at the stated build and revision. Where the UI is a browser, desktop, mobile or terminal app, use the matching driver; report what could not be driven as unverified.
3. For each step, observe before acting. Perform the action as written, by the real input (click, key, tap, command), not by calling internal APIs.
4. Compare the actual result with the expected result and record the step verdict: `pass`, `friction` (works but a heuristic below is violated), `fail` (the expected result does not occur), `blocked` (a previous step or tool prevented it), or `unverified`.
5. Walk the edge and error branches that apply, the accessibility checks (keyboard only, accessible names and announcements from the accessibility tree, focus, contrast) and each viewport and theme variant listed; report the variants actually covered.
6. When the journey text disagrees with the UI, decide which is wrong: a stale journey is a finding on the journey (update it); a UI that departs from the intended journey is a finding on the UI.

## Record and report

Per step: verdict, one-line observation, evidence locator (screenshot path, accessibility-tree excerpt, console or network line, terminal capture). Per journey: result against the success criteria, variants covered, revision, driver and environment. Do not accept a click or a screenshot alone as the result.

Each finding has an id, the journey and step, the heuristic violated, evidence, a severity and a suggested improvement:

| Severity | Meaning |
| -------- | ------- |
| blocker | The goal cannot be reached, data is lost, or a user group is excluded (accessibility failure) |
| major | The goal is reachable with real difficulty: dead end, misleading label, silent failure, repeated rework |
| minor | Avoidable cost: extra step, slow or missing feedback, inconsistent pattern, unclear copy |
| polish | Taste-level refinement with a clear alternative |

Report ratings with evidence, not taste. Separate functional defects, UX friction, journey-text corrections and environment or tool failures. Route repairs through root; recheck the repaired revision and update the journey's "What changed" and index row.

### Validate a local evidence bundle

1. List the required step, viewport and state combinations from the journey before looking at the bundle. For every combination, find a row with the matching step, viewport and state, a recorded observation and a verdict. Keep the journey's revision, driver and environment with the rows.
2. Check every local observation row, including extra rows for a combination that already has evidence. For each artifact, require an exact relative file path from the bundle directory. Reject parent components before normalizing the path. Follow any links and require the resolved target to stay inside the bundle. Inspect that same resolved file. A pasted URL, absent file, empty file or out-of-scope target leaves the row's evidence incomplete. The target must be a readable, nonempty regular file.
3. Report missing combinations and unusable rows by step, viewport and state. Recover the capture from the matching run or rewalk the affected state when authorized. Recheck the bundle, then [inspect the rendered evidence](../coding/ui-design.md#review-with-real-screenshots) against the expected result. File checks establish that the evidence is available. Rendered correctness comes from what the inspection observes.

In this synthetic search journey, the desktop evidence opens but the manifest points to an absent mobile capture. Report the mobile empty state as incomplete. Replacing the mobile path with a pasted URL or a zero-byte file leaves it incomplete. When both artifacts are present, the bundle is complete, and the reviewer still needs to inspect whether the control fits at the mobile width.

```json
{
  "required": [
    { "step": "apply-filter", "viewport": "desktop-1440", "state": "empty" },
    { "step": "apply-filter", "viewport": "mobile-390", "state": "empty" }
  ],
  "observations": [
    { "step": "apply-filter", "viewport": "desktop-1440", "state": "empty",
      "observed": "Reset filters below the empty message", "verdict": "pass", "artifact": "desktop.txt" },
    { "step": "apply-filter", "viewport": "mobile-390", "state": "empty",
      "observed": "Reset filters below the empty message", "verdict": "pass", "artifact": "mobile.txt" }
  ]
}
```

## UX friction to flag

- Extra steps: more actions than the goal needs, or a step the user must repeat.
- Unclear labels: a control whose name does not predict its result, jargon, internal identifiers.
- Dead ends: no way forward or back, an error with no recovery, a disabled control with no reason.
- Inconsistent patterns: the same job done differently in different places.
- Slow or missing feedback: no visible response to an action, progress without end, success not confirmed.
- Lost state: input, selection, scroll or position lost on error, navigation, reload, resize or theme change.

## Heuristics checklist

Check each step against these; cite the number in a finding.

1. Visibility of system status: the user can tell where they are and what is happening.
2. Match with the real world: words and concepts are the user's.
3. User control and freedom: undo, cancel and a clear exit exist.
4. Consistency and standards: one pattern per job, platform conventions kept.
5. Error prevention: risky actions are confirmed or constrained before they happen.
6. Recognition over recall: options and state are visible, not remembered.
7. Flexibility and efficiency: shortcuts and defaults for experts, without hiding the basics.
8. Minimal design: each view shows what the task needs, one primary action.
9. Error recovery: plain-language errors that name the cause and the fix.
10. Help where needed: guidance at the point of use.
11. Accessibility: keyboard, names, announcements, contrast and focus hold in every theme and variant.
12. Project principles: the project's own UI principles document (for example `docs/ui-design-principles.md`, `docs/22-ui-design-principles.md`) and [UI design](../coding/ui-design.md) where the project has none; a rule the project sets wins.
