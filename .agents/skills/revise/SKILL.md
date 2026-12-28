---
name: revise
description: Retrieve the latest independent review of a Pheme PR, correct valid blockers on its existing branch and report dispositions for re-review.
---

# Revise an existing pull request

Input is `revise <PR> [issue] [--private]`. Read and follow the
[PR handoffs](../review-pr/references/handoffs.md). Retrieve the latest
review before editing. If none exists, suggest `review-pr`. If a complete
response already covers this head and review, link it and suggest
`re-review`. If the latest review approved the current head, leave it
alone. Do not repeat work or silently act on an obsolete review.

## Establish the starting point

Read AGENTS.md, CONTRIBUTING.md, the issue, relevant parent requirements,
contracts and PR. Identify the open PR's actual head repository, branch and
full SHA. Work on that existing branch only. Confirm local HEAD matches
the intended remote head and preserve unrelated changes. If the review
predates the starting SHA, inspect intervening changes for existing fixes
and conflicts. Never overwrite another contributor's work.

## Assess and correct

1. Preserve every original finding ID, title and severity. Respect closed
   findings and human decisions unless material evidence changes. Independently
   reproduce or trace each trigger through callers, constraints, tests and
   safeguards. Reject incorrect claims with evidence. For a valid defect
   with a poor proposed fix, explain and use the better correction.
2. Fix every confirmed in-scope blocker, including equivalent affected paths.
   Consider retries, partial failures, concurrency, authorization, data
   isolation, downstream behavior and existing data. Preserve dual-track
   resolution, transactional balance changes and virtual currency rules.
   Avoid unrelated refactors and speculative defenses. Defer optional work
   unless directly related, small and negligible risk. Escalate genuine
   product, architecture or permission decisions with options and a
   recommendation. Continue independent work.
3. Protect observable outcomes with focused regression coverage. Exercise
   failure paths and confirm the original failure before fixing where
   practical. Explain alternative verification when tests are impractical.
   Never weaken tests, validation or controls to pass.
4. Follow [verify-pheme](../verify-pheme/SKILL.md) and, when applicable,
   [verify-settlement](../verify-settlement/SKILL.md). Run relevant checks
   within the limits below. Diagnose failures against the starting revision
   and environment. Review the complete correction diff, all blockers,
   acceptance criteria, documentation and skill upkeep. Repair regressions.
5. Commit only the corrections in focused commits per CONTRIBUTING.md
   section 7. Recheck the remote head and review for intervening work.
   Stop before pushing if either changed. Otherwise push normally
   to the same PR branch when authorized and confirm the resulting PR SHA.
   If nothing needs changing, explain why and leave history untouched.

No new branch or PR, amending, rewriting, force pushing, destructive database
operations or hosted operations. Never approve the PR. If blocked, complete
independent steps and distinguish local changes from the published PR head.

## Revision report

Publish one revision using the handoff rules, linked to the review you
addressed. With `--private`, return it only in chat. The flag controls
report visibility. It does not disable the requested code push.

1. **Summary.** PR, issue, branch, reviewed SHA, starting and final SHAs,
   counts resolved, disputed, deferred and still blocking.
2. **Every finding**, including optional ones. Give original ID, title,
   severity, disposition, independent assessment, root cause, correction,
   exact file and lines, evidence, regression coverage, limits and commit
   SHA where applicable. Choose RESOLVED, PARTIALLY RESOLVED, DISPUTED
   (give contrary evidence), DEFERRED (optional only), REQUIRES DECISION
   or UNRESOLVED. Explain remaining blockers.
3. **Additional corrections.** Identify related defects and justify scope.
4. **Verification table.** Command or method, result, behavior and limits.
   Separate observed fail-then-pass tests from tests only run after the fix.
   Include suites, failures, skipped checks, retry instructions and blind spots.
5. **Criteria.** Reassess every original criterion and cite evidence for
   changes in coverage.
6. **Commits and push.** List new SHAs and subjects, push status, confirmed
   PR head and any relevant uncommitted or unpushed changes.
7. **Final status.** Choose READY FOR RE-REVIEW when confirmed blockers are
   addressed and the reviewable head is available, PARTIALLY COMPLETE when
   valid blockers remain, or BLOCKED when a material dependency or decision
   prevents completion. End with remaining, disputed and deferred IDs,
   manual decisions and areas the reviewer should check.
