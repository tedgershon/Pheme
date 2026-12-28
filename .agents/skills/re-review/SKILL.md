---
name: re-review
description: Recheck a Pheme PR after an independent review. Verify previous findings, disputes and regressions against the latest head.
---

# Recheck the corrections

Input is `re-review <PR> [issue] [--private]`. Read and follow the
[PR handoffs](../review-pr/references/handoffs.md). Retrieve the latest
review and its matching revision. If no prior review exists, suggest
`review-pr`. If nothing changed, return the existing verdict and link.
If commits changed without a reply, note the missing response and inspect
them anyway. Any later commit makes an earlier approval stale.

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

Publish the next review using the handoff rules. With `--private`, return
it only in chat.
