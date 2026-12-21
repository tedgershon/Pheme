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
| [SKILL.md](SKILL.md) | in-sync | `040016531860dea24ee830ac0f6c115c2354008e` | #229, 2026-12-20: `verify_stack.py start` and `smoke/` (inside the run below); `pnpm e2e:prod` with the governance and session-roles browser commands (smoke, controls, resolutions, admin-dashboard, error-toasts, page-gating, admin-users, profile): 374 passed, 4 failed (30.0m). Two failures were load timeouts that passed alone. The other two, in `e2e/profile/editor.spec.ts` and `e2e/controls/admin-pages.spec.ts`, failed again straight after the long run and passed in a separate run of those two files (34 passed), as they did on origin/main. `verify_stack.py stop` removed the project. |
| [features/session-roles.md](features/session-roles.md) | updated | `ea3371a06de2efd39e8465db149071d1259c9384` | #228, 2026-12-20. Source cites `frontend/src/lib/profile-photo.ts`; fast checks add the overlap, photo and storage tests; the observable result adds a refused photo save. On the migration harness stack `pheme-migrations` (45321 was held by another run), `pnpm e2e:prod` of the whole suite: 499 passed, 1 failed (a `page.goto` timeout in `e2e/trending/fallback.spec.ts`; `e2e/trending/` then passed 4 of 4). The rows' Vitest fast checks: 502 passed; their pytest files: 1362 passed. Review fixes: fast checks add `test_profile_photo_save.py`; the observable result adds the replaced photo a `PATCH` names and a photo file that a later Save Changes deletes. After the review fixes, 2026-12-21, on `pheme-migrations`: `pnpm e2e:prod` of the whole suite, 499 passed, 2 failed (`page.goto` load timeouts in `e2e/controls/market-detail.spec.ts` and `e2e/hygiene/andrew-ids.spec.ts`; both files then passed, 106 of 106). The rows' Vitest fast checks: 512 passed; the whole backend pytest suite: 1939 passed, 1 skipped. The second review regressions cover owner-bound upload dispatch, avatar revision conflicts, legacy cleanup and independent retry jobs. The production editor and profile response tests passed. On the disposable project, the focused production run passed 19 of 19. Full Vitest passed 799 (11 skipped) and pytest passed 1944 (1 skipped). |
| [features/markets-bets.md](features/markets-bets.md) | updated | `ea3371a06de2efd39e8465db149071d1259c9384` | #228, 2026-12-20. Source cites `frontend/src/lib/query/optimistic.ts`; fast checks add `overlapping-writes.test.ts`; the observable result adds a backroll of the admin's own bet. On the migration harness stack `pheme-migrations` (45321 was held by another run), `pnpm e2e:prod` of the whole suite: 499 passed, 1 failed (a `page.goto` timeout in `e2e/trending/fallback.spec.ts`; `e2e/trending/` then passed 4 of 4). The rows' Vitest fast checks: 502 passed; their pytest files: 1362 passed. After the review fixes, 2026-12-21, on `pheme-migrations`: `pnpm e2e:prod` of the whole suite, 499 passed, 2 failed (`page.goto` load timeouts in `e2e/controls/market-detail.spec.ts` and `e2e/hygiene/andrew-ids.spec.ts`; both files then passed, 106 of 106). The rows' Vitest fast checks: 512 passed; the whole backend pytest suite: 1939 passed, 1 skipped. The second review adds a deferred bet/backroll regression. The production own-bet backroll test passed. On the disposable project, the focused production run passed 19 of 19. Full Vitest passed 799 (11 skipped) and pytest passed 1944 (1 skipped). |
| [features/governance.md](features/governance.md) | updated | `ea3371a06de2efd39e8465db149071d1259c9384` | #228, 2026-12-20. Source cites `frontend/src/lib/query/invalidators.ts`; fast checks add `backroll-refresh.test.ts`; the browser command adds `e2e/betting/backroll.spec.ts`. On the migration harness stack `pheme-migrations` (45321 was held by another run), `pnpm e2e:prod` of the whole suite: 499 passed, 1 failed (a `page.goto` timeout in `e2e/trending/fallback.spec.ts`; `e2e/trending/` then passed 4 of 4). The rows' Vitest fast checks: 502 passed; their pytest files: 1362 passed. After the review fixes, 2026-12-21, on `pheme-migrations`: `pnpm e2e:prod` of the whole suite, 499 passed, 2 failed (`page.goto` load timeouts in `e2e/controls/market-detail.spec.ts` and `e2e/hygiene/andrew-ids.spec.ts`; both files then passed, 106 of 106). The rows' Vitest fast checks: 512 passed; the whole backend pytest suite: 1939 passed, 1 skipped. The second review puts backroll requests in the wallet queue with bets and claims. The production backroll test and deferred refresh tests passed. On the disposable project, the focused production run passed 19 of 19. Full Vitest passed 799 (11 skipped) and pytest passed 1944 (1 skipped). |
| [features/wallet-rewards.md](features/wallet-rewards.md) | updated | `ea3371a06de2efd39e8465db149071d1259c9384` | #228, 2026-12-20. Fast checks add `overlapping-writes.test.ts` (claims and profile saves that overlap). The production run that #220 could not start is covered: `e2e/daily-claim/`, `e2e/rewards/` (including the rejected badge swap from #265), `e2e/leaderboard/` and `e2e/filter-paths/leaderboard.spec.ts` passed in the whole-suite run. On the migration harness stack `pheme-migrations` (45321 was held by another run), `pnpm e2e:prod` of the whole suite: 499 passed, 1 failed (a `page.goto` timeout in `e2e/trending/fallback.spec.ts`; `e2e/trending/` then passed 4 of 4). The rows' Vitest fast checks: 502 passed; their pytest files: 1362 passed. After the review fixes, 2026-12-21, on `pheme-migrations`: `pnpm e2e:prod` of the whole suite, 499 passed, 2 failed (`page.goto` load timeouts in `e2e/controls/market-detail.spec.ts` and `e2e/hygiene/andrew-ids.spec.ts`; both files then passed, 106 of 106). The rows' Vitest fast checks: 512 passed; the whole backend pytest suite: 1939 passed, 1 skipped. The second review adds a badge edit guard shared by Profile and Rewards. The wallet/refetch regression and production Rewards and daily-claim profile tests passed. On the disposable project, the focused production run passed 19 of 19. Full Vitest passed 799 (11 skipped) and pytest passed 1944 (1 skipped). |
| [features/portfolio.md](features/portfolio.md) | in-sync | `6b7121be77c1bd188027a2b87b4a5e0ab2f1fc18` | #225, 2026-12-19: `pnpm e2e:prod`, whole suite on a `verify_stack.py` project: 493 passed, 1 failed (a page-load timeout in `e2e/admin-dashboard/`, which then passed 18 of 18 with `--repeat-each=3`). pytest 1799 passed; Vitest 740 passed, 1 failed under load (`stack-lock.test.ts`) and passed alone. |
| [features/notifications.md](features/notifications.md) | blocked | `999fd2a2496f5cb466afccd90e96979164a21207` | #220, 2026-12-20. Production startup timed out on the disposable stack. The focused Webpack development run passed the delayed-count and retry case with write counts and persisted read state. The touch and market destinations passed on retry. The click-and-Enter case confirmed the stored read before timing out on navigation. Resume with `pnpm e2e:prod e2e/notifications/ e2e/error-toasts/notifications.spec.ts`. |
| [features/contact.md](features/contact.md) | in-sync | `75c649514e351eb544a173f7e4ed15bbb5caade8` | #224, 2026-12-19, after merging #254: `pnpm e2e:prod`, whole suite on a `verify_stack.py` project: 494 passed. pytest 1790 passed, Vitest 741 passed. Mail was delivered to the project's test inbox. |
