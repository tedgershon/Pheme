# Keep the live verification recipes current

A recipe can keep passing after the app has moved on. A cited source file may
move into a feature folder (#207), a test folder may stop covering a
sub-feature, or a fixture may stop building the state the recipe describes.
This procedure compares source changes against the [feature map](features/README.md),
drives each affected feature on a disposable stack and records, per file of
this skill, whether its recipe still holds. Paths are from the repository root.

Edit only this skill: [SKILL.md](SKILL.md), the feature map and this record. Record a
product regression and report it; do not fix product code in an upkeep pass
unless the task asks for it.

## When to run it

- **In a change (change-triggered).** CI runs
  `python scripts/skill_upkeep.py check --base origin/main` on every pull
  request. It fails when a path that this skill cites no longer exists, and
  names the rename Git recorded. Before opening a pull request, run
  `python scripts/skill_upkeep.py changes --base origin/main`. For each file
  it lists, follow the steps below. This applies to each #207 wave, whose
  moves must update the citations in the same pull request.
- **Catch-up (manual, no schedule).** `python scripts/skill_upkeep.py changes`
  lists what changed since each row's recorded revision. A **full pass**
  covers every row whatever changed: run one before relying on the map after
  many merges, and after a #207 wave that merged without upkeep.

Each row ends a pass with one status:

| Status | Meaning |
| --- | --- |
| `in-sync` | The recipe needed no change, and its checks pass on the live stack. |
| `updated` | The recipe was stale and was corrected from the source. Its checks now pass. |
| `bug` | The recipe matches the source and the intended behavior, and the app breaks that behavior. This is a product regression. |
| `blocked` | A check could not run, or a workflow could not be reached. The row names the prerequisite and the command that resumes it. |

## Steps

1. **List the changes.** Run `python scripts/skill_upkeep.py check`, then
   `changes` (catch-up) or `changes --base origin/main` (in a change). For
   this skill, `changes` prints:
   - for each file of the skill, the changed paths it cites, with renames
     shown as `old -> new` and marked when the cited path itself moved.
     Citations are read from the file as it is now and as it was at the
     revision. A change covered only by a citation removed since then is
     marked, and the removed citations are listed under `No longer cites`;
   - the commits in the range that touch them;
   - source files added or changed in the range that no feature cites:
     pages, feature folders, components, `frontend/src/lib/` modules, routers, services
     and browser folders. Each one is either a missing citation or shared
     code.
   A full pass takes every row, listed or not.
2. **Bring each listed file in line with the source.**
   - **Moves.** Replace each moved path with its new path in every file that
     cites it. Fast checks and browser specs often move with their source.
     For each added file, add it to the feature that owns it, as named by the
     #207 destination (for example, the daily-claim feature folder belongs to
     [wallet-rewards.md](features/wallet-rewards.md)). Add a feature file
     only for a new area, and list it in the [index](features/README.md) and
     the sync record.
   - **Changed source.** Read the diff and the commits. Check every section
     of the feature file against the code: sub-features, user steps, source,
     fixtures, fast checks, browser folders and the observable result.
   - **Uncited source.** Cite each module that implements the area in the
     feature's **Source** bullet. If it is shared, for example `frontend/src/lib/api.ts`,
     rerun the features that use it.
   - **Removed citations.** Removing a citation never removes its feature from
     the pass that follows. Keep driving that feature until the citation's
     code is gone or cited elsewhere.
   - `python scripts/skill_upkeep.py check` must pass afterwards.
3. **Drive each listed row on a disposable stack.** Follow SKILL.md sections
   4 and 5 (doctor and launch), then `pnpm e2e e2e/smoke/`. Then run the
   row's fast checks and its browser command, exactly as the file gives them.
   - For `SKILL.md`, the launch, a usable fixture session and the teardown in
     section 9 are the check.
   - Use `pnpm e2e:prod` when the change affects rendering or `e2e/hygiene/`.
   - On a full pass, use one `pnpm e2e:prod` run of the whole suite from
     `frontend/`; it covers every row's browser folders and the cross-cutting
     ones. Add every row's fast checks. Attribute each failing test to the
     rows whose browser command includes its folder.
4. **Triage every failure.** Rerun once first: SKILL.md section 8 lists
   slow-first-run and environment failures. Then decide which kind it is:
   - **Environment.** Docker is unavailable, a project or port is busy, a
     prerequisite is missing (for example the inbox's SMTP port for
     `contact/`), or the workflow needs real Google OAuth or the hosted
     project. Record `blocked` with the reason and the resume command. When
     an earlier test timed out in its teardown, the market it left behind
     fails later list and state tests in the same run. Replace the project
     (SKILL.md section 8) and rerun the failing files. If they pass, the row
     keeps the status its checks earned.
   - **Stale recipe.** The recipe or a test no longer matches code that
     changed on purpose. Examples: a cited path moved, or a route, accessible
     name, fixture or step changed in a commit whose issue or pull request
     describes the change. Correct the recipe. Change a test only to follow
     that documented change, and cite it. Rerun, then record `updated`.
   - **Product regression.** The recipe matches the code and the documented
     behavior, and the app does something else. Confirm it two ways. The
     same command passes at the row's recorded revision: use a disposable
     worktree of that revision, as SKILL.md section 7 describes. And no issue
     or document in the range changes that behavior. Keep the test as it is
     and record `bug`. File an issue with the command, the failing assertion
     and the first failing commit if you bisected.
   Never make a failure pass by deleting or loosening an assertion unless a
   documented change of intent requires it.
5. **Record** each row in the sync record below:
   - its status, revision and one line of evidence: the mode, the commands
     and the summary line Playwright printed;
   - for the revision, the full commit ID of the `main` commit the verified
     checkout started from, as `git merge-base origin/main HEAD` prints it.
     `check` refuses anything else: a branch, tag, `HEAD` or `HEAD~1` would
     move on to later commits, an abbreviated ID can become ambiguous, and a
     squash merge removes branch commits;
   - for a `blocked` row, its revision unchanged;
   - for a `bug`, link its issue.
   Keep credentials, storage state and real account identifiers out of the
   record (SKILL.md section 7).
6. **Tear down** as SKILL.md section 9 describes, and report.

## Report

```text
Live upkeep (<full pass | catch-up since <revision> | change against origin/main>, project <name>, <cwd>):
- check: <result>. changes: <rows listed>.
- <row>: <status>. <what changed in the recipe and why>; <command>: <summary line>.
- Product regressions: <row>: <failing assertion>; passes at <revision>; issue <link>.
Not verified:
- <row or check>: <reason>. Resume with <command>.
```

## Sync record

| File | Status | Revision | Evidence |
| --- | --- | --- | --- |
| [SKILL.md](SKILL.md) | updated | `e70a86731116300d3c73d58436fbc01556221858` | #260, 2026-12-26. Sections 1, 3 and 5 to 9 now lead with the root `npm run` commands. Short Windows worktree after `npm run setup`: `npm run test:smoke` launched, checked and deleted a disposable project (5 passed, 1.1m). `npm run test:e2e:prod -- e2e/hygiene/` built for production (26 passed, 2.5m, none skipped). `--keep`, reuse and the section 9 teardown also checked. Review fixes, 2026-12-27: sections 5, 8 and 9 now say the run holds the project's claim through teardown, prints `stop --run-id` and fails a selection that only skipped. PowerShell: `npm run test:smoke -- --keep` (5 passed, 1.5m); on that project a `-g` regular expression joining two smoke titles with alternation (2 passed) and `e2e/hygiene/ -g 'no session token'` (6 skipped, exit 1, `No test ran`); the printed `stop --run-id` removed it. A fresh `npm run test:smoke` deleted its project (5 passed, 1.3m) while a second run was refused as busy. `npm run test:e2e:prod -- e2e/hygiene/`: 26 passed, none skipped (2.8m). Containers, volumes and networks matched the starting inventory after each run. |
| [features/session-roles.md](features/session-roles.md) | updated | `66d7e5acdb810f65b46e480ac15c678472856565` | #207 wave 6, 2026-12-24. Cites `frontend/src/features/admin/user-directory/`, whose unit test the fast check now runs; the recipe's steps did not change. On a `verify_stack.py` project, `pnpm e2e:prod` of the whole suite: 501 passed (21.0m). Fast checks: pytest 1926 passed, 1 skipped; the recipe's Vitest command: 175 passed. |
| [features/markets-bets.md](features/markets-bets.md) | updated | `56f73f89238727aa398982924b9e896468f17be5` | #209, 2026-12-25. Cites the recent-bets ordering test, the window test and the chart window browser check. Short Windows worktree, `pheme-migrations` harness stack: `pnpm e2e:prod` of the whole suite: 504 passed (21.7m). The recipe's pytest command: 366 passed; its Vitest command: 343 passed. |
| [features/governance.md](features/governance.md) | in-sync | `e70a86731116300d3c73d58436fbc01556221858` | #260, 2026-12-26. Only the harness's opt-in `--cleanup` changed; the recipe did not. Short Windows worktree: its browser list through `npm run test:e2e` passed (154 passed, 10.2m). Its pytest list: 113 passed; its Vitest list: 100 passed. `npm run test:db`: 24 of 24 SQL files. Review fixes, 2026-12-27: the harness now detaches its claim from the project network before deleting and prints its delete command only after a reset; the recipe did not change. `npm run test:db`: 24 of 24 SQL files, then the project's containers, volumes and network were gone (5.9m). |
| [features/wallet-rewards.md](features/wallet-rewards.md) | in-sync | `f1549b9f97b18b16bf83951470bd7ea09b54ef72` | #207 wave 5, 2026-12-24. Recipe unchanged: a cache-write test changes its import paths. Disposable stack, `pnpm e2e:prod` 501 passed (19.9m). pytest 1926 passed, 1 skipped. `pnpm test` reproduced the base stack-lock failure. `pnpm exec vitest run --maxWorkers=2` 811 passed, 11 skipped. |
| [features/portfolio.md](features/portfolio.md) | updated | `aa83c738fca33be6d3f5881bb364699f94485658` | #207 wave 4, 2026-12-23. Cites the sort orders it now shares with Markets and the sort icon; the recipe's steps did not change. On a `verify_stack.py` project, `pnpm e2e:prod` of the whole suite: 500 passed (41.5m). Fast checks: pytest 1926 passed, 1 skipped (Python 3.12); Vitest 810 passed, 11 skipped, 1 failed in the full run (`stack-lock.test.ts`, rejecting an external dev server), as on the base revision; the file passed alone (33 of 33). The recipe's Vitest command: 31 passed. |
| [features/notifications.md](features/notifications.md) | updated | `1155dbe2d0bc1a150857cc9afd9b49dfa9c407c5` | #207 follow-up. The second proposal did not expand before the fix. The destination test now also covers a submission after the queue loaded. Markets, governance and notifications on a disposable stack: `pnpm e2e:prod` 208 passed (17.4m). Combined `python -m pytest` 900 passed. `pnpm test` 814 passed, 11 skipped (opt-in ownership tests). |
| [features/contact.md](features/contact.md) | in-sync | `e70a86731116300d3c73d58436fbc01556221858` | #260 review fixes, 2026-12-27. Only `frontend/playwright.config.mts` changed, adding a JSON reporter that the root commands read; the recipe did not. Short Windows worktree, PowerShell: its browser command through `npm run test:e2e` passed (36 passed, 1.0m). Its pytest: 31 passed; its Vitest: 12 passed. |
