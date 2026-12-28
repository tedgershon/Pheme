---
name: review-pr
description: Independently review the entire Pheme pull request against main and assess merge readiness. For a follow-up on prior findings use re-review.
---

# Review the entire pull request

Input is `review-pr <PR> [issue]` in `tedgershon/Pheme`. The first number is
the PR. Infer an omitted issue from the PR when unambiguous. Ask for any
missing or conflicting inputs.

Read and apply the [review standards](references/review-standards.md).
Inspect the complete diff from the merge base of project main and the
reviewed head. Assess every acceptance criterion independently. Look for
incorrect assumptions, incomplete work, regressions and complexity with
concrete consequences. Challenge the implementation and its verification
claims across all affected paths.

Return the full review privately. Do not post to GitHub.
