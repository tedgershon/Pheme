---
name: re-review
description: Recheck a Pheme PR after an independent review. Verify previous findings, disputes and regressions against the latest head.
---

# Recheck the corrections

Input is `re-review <PR> [issue]` in `tedgershon/Pheme`. Infer an omitted
issue when unambiguous. Use the previous review and correction report from
context, inline or local files. Ask for missing or conflicting inputs.

Read and apply the [review standards](../review-pr/references/review-standards.md).
Derive the starting SHA from the prior review. Compare the two commit trees
directly (`git diff <reviewed-SHA> <current-head-SHA>`), including changes
outside the claimed fixes. If the comparison is unreliable, explain why,
reconstruct what you can from history and reports and identify material gaps.

Independently reassess every original ID, including disputed findings.
Check root causes, related paths, failure cases, regression coverage and
every original criterion. Accept effective alternative fixes. Expand the
review when a correction affects shared behavior or a concrete risk warrants
it. Respect prior resolutions, accepted decisions and deferrals unless
material evidence changes them.

Classify new blockers as INTRODUCED BY CORRECTION or PREVIOUSLY PRESENT.
Explain why previously missed PR defects surfaced now. Limit new optional
suggestions to worthwhile improvements affected by the corrections.

Return the full review privately. Do not post to GitHub.
