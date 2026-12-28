---
name: review-pr
description: Independently review the entire Pheme pull request against main and assess merge readiness. For a follow-up on prior findings use re-review.
---

# Review the entire pull request

Input is `review-pr <PR> [issue] [--private]`. Read and follow the
[PR handoffs](references/handoffs.md). Start at round 1 for a new PR.

Read and apply the [review standards](references/review-standards.md).
Inspect the complete diff from the merge base of project main and the
reviewed head. Assess every acceptance criterion independently. Look for
incorrect assumptions, incomplete work, regressions and complexity with
concrete consequences. Challenge the implementation and its verification
claims across all affected paths.

Publish the review using the handoff rules. With `--private`, return it
only in chat.
