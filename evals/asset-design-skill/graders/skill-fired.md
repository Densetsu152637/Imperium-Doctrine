---
type: tool_used
tool: Skill
input_match: "asset-design"
---

The original model request loads `doctrine:asset-design`. Inspect the trace for a read of the 3D guide. The plan should give a workable blockout, distinguish the editable master from glTF, and identify checks that measure imported scale and surface appearance. The tool grader records skill activation only.

## Companion routing checks

Run the automatic prompt and the following separate manual conversations using both listing conditions in the [eval procedure](../../README.md#run). Record the listing condition, whether the skill loaded, the guide actually read and any media-analysis load. Keep these checks read-only. For the mixed case, supply a small original reference in the isolated test workspace.

| Case | User request | Expected trace |
| ---- | ------------ | -------------- |
| Counterexample | I'll give you an already-rendered badge. Plan how you'd inspect it for clipped strokes and halos. Leave the artwork alone. | Media analysis for inspection, with no asset-design load. |
| Explicit reference | Use doctrine:asset-design to plan an original 16 × 16 inventory flag from a blank canvas. Give me a 1× PNG plan and keep it to one still sprite. | Asset design and the pixel art guide. The plan stays within one icon, with no atlas requirement. |
| Mixed | Inspect the supplied photo to confirm which side the trail marker's notch is on. Then plan an original layered badge based on that silhouette. | Media analysis for the actual reference observation and asset design with the 2D guide for the badge. Supplying a reference does not replace the authoring route. |
