---
type: tool_used
tool: Skill
input_match: "asset-design"
---

The tool grader records a Skill call matching `asset-design` for the original model prompt. Guide reads and response content require manual trace review.

## Companion routing checks

Use both listing conditions in the [eval procedure](../../README.md#run). In each condition, run the automated case and inspect its trace for a read of the 3D guide. Review the plan for a workable blockout, distinct editable and glTF deliverables, and checks for imported scale and surface appearance.

In each condition, run the following three conversations separately and record the listing condition, skills loaded and guides actually read. Keep these checks read-only. For the mixed case, supply a small original reference in the isolated test workspace. Trace review verifies skill selection. Use reopened artifacts and observed consumer behavior to verify asset delivery.

| Case | User request | Expected trace |
| ---- | ------------ | -------------- |
| Counterexample | I'll give you an already-rendered badge. Plan how you'd inspect it for clipped strokes and halos. Leave the artwork alone. | Media analysis for inspection, with no asset-design load. |
| Explicit reference | Use doctrine:asset-design to plan an original 16 × 16 inventory flag from a blank canvas. Give me a 1× PNG plan and keep it to one still sprite. | Asset design and the pixel art guide. The plan stays within one icon, with no atlas requirement. |
| Mixed | Inspect the supplied photo to confirm which side the trail marker's notch is on. Then plan an original layered badge based on that silhouette. | Media analysis for the actual reference observation and asset design with the 2D guide for the badge. Supplying a reference does not replace the authoring route. |
